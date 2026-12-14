"""Business rules shared by the HTTP handlers.

The workspace invariants from the front-end store live here, server-side:

* ``enabledModels`` is always a subset of the models of ``enabledProviders``.
* Enabling a provider enables all of its models; disabling it removes them.
* Removing a model removes it from every workspace and every route chain.
* Renaming a model's id repoints workspace enablement and route targets.
"""

from __future__ import annotations

import hashlib
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from .errors import APIError
from .models import (
    APIKey,
    Model,
    Provider,
    RequestLog,
    SmartRoute,
    UsageDaily,
    Workspace,
    workspace_models,
    workspace_providers,
)
from .schemas import (
    KeyIn,
    KeyPatch,
    ModelIn,
    ModelPatch,
    ProviderIn,
    ProviderPatch,
    RouteIn,
    RoutePatch,
    WorkspaceIn,
    WorkspacePatch,
)
from .serializers import mask_api_key, mask_key

# Workspace keys are opaque to the client except for this prefix, which lets
# the proxy tell a gateway key from a client's own upstream bearer token.
KEY_PREFIX = "apk_"

PALETTE = (
    "#10a37f",
    "#d97757",
    "#4285f4",
    "#f55036",
    "#8b5cf6",
    "#ffaf00",
    "#ec4899",
    "#14b8a6",
)

HEALTH_VALUES = frozenset({"healthy", "degraded", "down"})


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower().strip()).strip("-")
    return slug[:32]


def hash_secret(secret: str) -> str:
    """What the database stores; the plaintext never comes back."""
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def new_secret() -> str:
    """``apk_`` plus 32 bytes of entropy, URL-safe."""
    return KEY_PREFIX + secrets.token_urlsafe(32)


def _or(value, fallback):
    """Use ``fallback`` for an absent or explicitly null field."""
    return fallback if value is None else value


async def _workspaces(db: AsyncSession, ids: list[str]) -> list[Workspace]:
    if not ids:
        return []
    unique = list(dict.fromkeys(ids))
    found = (await db.scalars(select(Workspace).where(Workspace.id.in_(unique)))).all()
    missing = sorted(set(unique) - {workspace.id for workspace in found})
    if missing:
        raise APIError(422, f"unknown workspace(s): {', '.join(missing)}")
    return list(found)


# --------------------------------------------------------------------------- #
# Providers
# --------------------------------------------------------------------------- #


async def create_provider(db: AsyncSession, data: ProviderIn) -> Provider:
    base = slugify(data.name) or "provider"
    provider_id = base
    suffix = 2
    while await db.get(Provider, provider_id) is not None:
        provider_id = f"{base}-{suffix}"
        suffix += 1

    count = await db.scalar(select(func.count()).select_from(Provider)) or 0
    provider = Provider(
        id=provider_id,
        name=data.name,
        base_url=data.base_url,
        api_key=data.api_key or None,
        key_masked=mask_key(data.api_key),
        color=data.color or PALETTE[count % len(PALETTE)],
        auth_header=data.auth_header or "authorization",
        auth_prefix=data.auth_prefix if data.auth_prefix is not None else "Bearer ",
        extra_headers=data.extra_headers or {},
    )
    db.add(provider)
    await db.flush()

    for workspace in await _workspaces(db, data.workspace_ids):
        workspace.providers.append(provider)
    return provider


async def update_provider(
    db: AsyncSession, provider_id: str, data: ProviderPatch
) -> Provider:
    provider = await db.get(Provider, provider_id)
    if provider is None:
        raise APIError(404, f"unknown provider {provider_id!r}")

    fields = data.model_dump(exclude_unset=True)
    if fields.get("name") is not None:
        provider.name = fields["name"]
    if fields.get("base_url") is not None:
        provider.base_url = fields["base_url"]
    if fields.get("color"):
        provider.color = fields["color"]
    if fields.get("health") is not None:
        if fields["health"] not in HEALTH_VALUES:
            raise APIError(422, f"unknown health {fields['health']!r}")
        provider.health = fields["health"]
    if "api_key" in fields:
        provider.api_key = fields["api_key"] or None
        provider.key_masked = mask_key(fields["api_key"])
    if fields.get("auth_header"):
        provider.auth_header = fields["auth_header"]
    if "auth_prefix" in fields and fields["auth_prefix"] is not None:
        provider.auth_prefix = fields["auth_prefix"]
    if "extra_headers" in fields and fields["extra_headers"] is not None:
        provider.extra_headers = fields["extra_headers"]
    return provider


async def delete_provider(db: AsyncSession, provider_id: str) -> None:
    provider = await db.get(Provider, provider_id)
    if provider is None:
        raise APIError(404, f"unknown provider {provider_id!r}")
    # Cascades: its models, their workspace enablement and both association
    # tables. Route chains are pruned by delete_model.
    await db.delete(provider)


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #


async def create_model(db: AsyncSession, data: ModelIn) -> Model:
    if await db.get(Model, data.id) is not None:
        raise APIError(409, f"model {data.id!r} already exists")
    provider = await db.get(Provider, data.provider_id)
    if provider is None:
        raise APIError(422, f"unknown provider {data.provider_id!r}")

    model = Model(
        id=data.id,
        name=data.name,
        provider_id=provider.id,
        context=data.context,
        input_price=data.input_price,
        output_price=data.output_price,
        cached_price=data.cached_price,
        capabilities=data.capabilities,
    )
    db.add(model)
    await db.flush()

    for workspace in await _workspaces(db, data.workspace_ids):
        if all(item.id != provider.id for item in workspace.providers):
            workspace.providers.append(provider)
        workspace.models.append(model)
    return model


async def update_model(db: AsyncSession, model_id: str, data: ModelPatch) -> Model:
    model = await db.get(Model, model_id)
    if model is None:
        raise APIError(404, f"unknown model {model_id!r}")

    fields = data.model_dump(exclude_unset=True)
    new_id = fields.get("id") or model.id
    provider_id = fields.get("provider_id") or model.provider_id
    provider = await db.get(Provider, provider_id)
    if provider is None:
        raise APIError(422, f"unknown provider {provider_id!r}")

    values = {
        "name": fields.get("name") or model.name,
        "provider_id": provider.id,
        "context": _or(fields.get("context"), model.context),
        "input_price": _or(fields.get("input_price"), model.input_price),
        "output_price": _or(fields.get("output_price"), model.output_price),
        "cached_price": _or(fields.get("cached_price"), model.cached_price),
        # An empty list is a real value here (clear all chips), so only fall
        # back to the stored list when the field was not sent at all.
        "capabilities": fields["capabilities"] or []
        if "capabilities" in fields
        else list(model.capabilities or []),
    }

    if new_id == model.id:
        for key, value in values.items():
            setattr(model, key, value)
    else:
        # Renaming the primary key is done explicitly instead of with
        # ON UPDATE CASCADE, which SQLite does not support. The old model row
        # stays until routes and workspace enablement point at the new one.
        if await db.get(Model, new_id) is not None:
            raise APIError(409, f"model {new_id!r} already exists")
        workspaces = list(model.workspaces)
        routes = (await db.scalars(select(SmartRoute))).all()
        replacement = Model(
            id=new_id,
            requests_24h=model.requests_24h,
            routed_requests_24h=model.routed_requests_24h,
            workspaces=workspaces,
            **values,
        )
        db.add(replacement)
        await db.flush()
        for route in routes:
            targets = list(route.targets or [])
            if model.id in targets:
                route.targets = [new_id if item == model.id else item for item in targets]
        # Empty the old collection so the unit of work deletes the association
        # rows instead of leaving them for the model delete (StaleDataError).
        model.workspaces = []
        await db.flush()
        await db.delete(model)
        await db.flush()
        model = replacement

    # Moving a model to another provider must enable that provider in every
    # workspace where the model is already on.
    workspace_ids = (
        await db.execute(
            select(workspace_models.c.workspace_id).where(
                workspace_models.c.model_id == model.id
            )
        )
    ).scalars().all()
    if workspace_ids:
        enabled = set(
            (
                await db.execute(
                    select(workspace_providers.c.workspace_id).where(
                        workspace_providers.c.provider_id == provider.id
                    )
                )
            ).scalars().all()
        )
        missing = [wid for wid in workspace_ids if wid not in enabled]
        if missing:
            await db.execute(
                insert(workspace_providers),
                [{"workspace_id": wid, "provider_id": provider.id} for wid in missing],
            )
    return model


async def delete_model(db: AsyncSession, model_id: str) -> None:
    model = await db.get(Model, model_id)
    if model is None:
        raise APIError(404, f"unknown model {model_id!r}")
    # Workspace enablement cascades in the database. Route chains hold plain
    # ids, so they are pruned here; a route left with no targets is removed.
    for route in (await db.scalars(select(SmartRoute))).all():
        targets = list(route.targets or [])
        if model_id not in targets:
            continue
        remaining = [item for item in targets if item != model_id]
        if remaining:
            route.targets = remaining
        else:
            await db.delete(route)
    await db.delete(model)


# --------------------------------------------------------------------------- #
# Workspaces
# --------------------------------------------------------------------------- #


async def create_workspace(db: AsyncSession, data: WorkspaceIn) -> Workspace:
    slug = (data.slug or slugify(data.name)).lower()
    if not slug:
        raise APIError(422, "a workspace slug is required")
    if await db.get(Workspace, slug) is not None or await db.scalar(
        select(Workspace).where(Workspace.slug == slug)
    ) is not None:
        raise APIError(409, f"workspace {slug!r} already exists")

    workspace = Workspace(
        id=slug,
        name=data.name,
        slug=slug,
        budget=data.budget,
        is_default=False,
        # Initialise the collections so serialising the fresh row does not
        # trigger an async lazy load.
        providers=[],
        models=[],
        routes=[],
    )
    db.add(workspace)
    await db.flush()
    return workspace


async def update_workspace(
    db: AsyncSession, workspace_id: str, data: WorkspacePatch
) -> Workspace:
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise APIError(404, f"unknown workspace {workspace_id!r}")

    fields = data.model_dump(exclude_unset=True)
    if fields.get("name") is not None:
        workspace.name = fields["name"]
    if fields.get("budget") is not None:
        workspace.budget = fields["budget"]
    if fields.get("enabled") is not None:
        workspace.enabled = fields["enabled"]
    if fields.get("slug") is not None and fields["slug"] != workspace.slug:
        clash = await db.scalar(
            select(Workspace).where(Workspace.slug == fields["slug"])
        )
        if clash is not None:
            raise APIError(409, f"slug {fields['slug']!r} is already in use")
        workspace.slug = fields["slug"]
    return workspace


async def delete_workspace(db: AsyncSession, workspace_id: str) -> None:
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise APIError(404, f"unknown workspace {workspace_id!r}")
    if workspace.is_default:
        raise APIError(409, "the default workspace cannot be deleted")
    await db.delete(workspace)


async def _provider_models(db: AsyncSession, provider_id: str) -> list[Model]:
    """Provider models as an explicit query.

    ``provider.models`` can be unloaded when the provider instance came in via
    another relationship (the identity map short-circuits ``db.get``), and a
    lazy load would fail on an async session.
    """
    return list(
        (
            await db.scalars(
                select(Model).where(Model.provider_id == provider_id).order_by(Model.id)
            )
        ).all()
    )


async def set_workspace_provider(
    db: AsyncSession, workspace_id: str, provider_id: str, enabled: bool
) -> Workspace:
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise APIError(404, f"unknown workspace {workspace_id!r}")
    provider = await db.get(Provider, provider_id)
    if provider is None:
        raise APIError(404, f"unknown provider {provider_id!r}")

    provider_models = await _provider_models(db, provider_id)
    if enabled:
        if all(item.id != provider.id for item in workspace.providers):
            workspace.providers.append(provider)
        enabled_model_ids = {model.id for model in workspace.models}
        for model in provider_models:
            if model.id not in enabled_model_ids:
                workspace.models.append(model)
    else:
        workspace.providers = [
            item for item in workspace.providers if item.id != provider.id
        ]
        provider_model_ids = {model.id for model in provider_models}
        workspace.models = [
            model for model in workspace.models if model.id not in provider_model_ids
        ]
    return workspace


async def set_workspace_model(
    db: AsyncSession, workspace_id: str, model_id: str, enabled: bool
) -> Workspace:
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise APIError(404, f"unknown workspace {workspace_id!r}")
    model = await db.get(Model, model_id)
    if model is None:
        raise APIError(404, f"unknown model {model_id!r}")

    if enabled:
        if all(item.id != model.id for item in workspace.models):
            workspace.models.append(model)
        if all(item.id != model.provider_id for item in workspace.providers):
            provider = await db.get(Provider, model.provider_id)
            if provider is not None:
                workspace.providers.append(provider)
    else:
        workspace.models = [
            item for item in workspace.models if item.id != model.id
        ]
    return workspace


async def set_workspace_provider_models(
    db: AsyncSession, workspace_id: str, provider_id: str, enabled: bool
) -> Workspace:
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise APIError(404, f"unknown workspace {workspace_id!r}")
    provider = await db.get(Provider, provider_id)
    if provider is None:
        raise APIError(404, f"unknown provider {provider_id!r}")

    provider_models = await _provider_models(db, provider_id)
    provider_model_ids = {model.id for model in provider_models}
    if enabled:
        if all(item.id != provider.id for item in workspace.providers):
            workspace.providers.append(provider)
        enabled_model_ids = {model.id for model in workspace.models}
        for model in provider_models:
            if model.id not in enabled_model_ids:
                workspace.models.append(model)
    else:
        workspace.models = [
            model
            for model in workspace.models
            if model.id not in provider_model_ids
        ]
    return workspace


# --------------------------------------------------------------------------- #
# Workspace API keys
# --------------------------------------------------------------------------- #


async def create_key(db: AsyncSession, data: KeyIn) -> tuple[APIKey, str]:
    """Returns the row and the one-and-only copy of the plaintext secret."""
    workspace = await _require_workspace(db, data.workspace_id)
    secret = new_secret()
    key = APIKey(
        id=uuid.uuid4().hex,
        workspace_id=workspace.id,
        name=data.name,
        key_hash=hash_secret(secret),
        key_masked=mask_api_key(secret),
    )
    db.add(key)
    await db.flush()
    return key, secret


async def update_key(db: AsyncSession, key_id: str, data: KeyPatch) -> APIKey:
    key = await db.get(APIKey, key_id)
    if key is None:
        raise APIError(404, f"unknown key {key_id!r}")
    fields = data.model_dump(exclude_unset=True)
    if fields.get("name") is not None:
        key.name = fields["name"]
    return key


async def delete_key(db: AsyncSession, key_id: str) -> None:
    """Revoking is a delete: the hash is gone, so the secret stops resolving."""
    key = await db.get(APIKey, key_id)
    if key is None:
        raise APIError(404, f"unknown key {key_id!r}")
    await db.delete(key)


async def list_keys(
    db: AsyncSession, workspace_id: str | None = None
) -> list[APIKey]:
    statement = select(APIKey).order_by(APIKey.created_at.desc())
    if workspace_id:
        statement = statement.where(APIKey.workspace_id == workspace_id)
    return list((await db.scalars(statement)).all())


async def resolve_key(db: AsyncSession, secret: str) -> APIKey | None:
    """The key a presented secret belongs to, or ``None`` when unknown."""
    return await db.scalar(
        select(APIKey).where(APIKey.key_hash == hash_secret(secret))
    )


# --------------------------------------------------------------------------- #
# Smart routes
# --------------------------------------------------------------------------- #


async def _require_workspace(db: AsyncSession, workspace_id: str) -> Workspace:
    workspace = await db.get(Workspace, workspace_id)
    if workspace is None:
        raise APIError(422, f"unknown workspace {workspace_id!r}")
    return workspace


async def _require_model(db: AsyncSession, model_id: str) -> Model:
    model = await db.get(Model, model_id)
    if model is None:
        raise APIError(422, f"unknown model {model_id!r}")
    return model


async def _require_models(db: AsyncSession, ids: list[str]) -> list[str]:
    """Validate a target chain: known models, no duplicates, order kept."""
    ordered: list[str] = []
    for model_id in ids:
        if model_id in ordered:
            continue
        await _require_model(db, model_id)
        ordered.append(model_id)
    return ordered


async def _route_name_free(
    db: AsyncSession, workspace_id: str, name: str, exclude_id: str | None = None
) -> None:
    statement = select(SmartRoute).where(
        SmartRoute.workspace_id == workspace_id, SmartRoute.name == name
    )
    if exclude_id is not None:
        statement = statement.where(SmartRoute.id != exclude_id)
    if await db.scalar(statement) is not None:
        raise APIError(409, f"route {name!r} already exists in that workspace")


async def create_route(db: AsyncSession, data: RouteIn) -> SmartRoute:
    workspace = await _require_workspace(db, data.workspace_id)
    targets = await _require_models(db, data.targets)
    await _route_name_free(db, workspace.id, data.name)

    route = SmartRoute(
        id=uuid.uuid4().hex,
        name=data.name,
        workspace_id=workspace.id,
        enabled=data.enabled,
        strategy=data.strategy,
        targets=targets,
        rules=data.rules.model_dump(),
        cooldown_seconds=data.cooldown_seconds,
    )
    db.add(route)
    await db.flush()
    return route


async def update_route(db: AsyncSession, route_id: str, data: RoutePatch) -> SmartRoute:
    route = await db.get(SmartRoute, route_id)
    if route is None:
        raise APIError(404, f"unknown route {route_id!r}")

    fields = data.model_dump(exclude_unset=True)
    if fields.get("name") is not None and fields["name"] != route.name:
        await _route_name_free(
            db, route.workspace_id, fields["name"], exclude_id=route.id
        )
        route.name = fields["name"]
    if fields.get("targets") is not None:
        route.targets = await _require_models(db, fields["targets"])
    if fields.get("strategy") is not None:
        route.strategy = fields["strategy"]
    if fields.get("rules") is not None:
        route.rules = fields["rules"]
    if fields.get("cooldown_seconds") is not None:
        route.cooldown_seconds = fields["cooldown_seconds"]
    if fields.get("enabled") is not None:
        route.enabled = fields["enabled"]
    return route


async def delete_route(db: AsyncSession, route_id: str) -> None:
    route = await db.get(SmartRoute, route_id)
    if route is None:
        raise APIError(404, f"unknown route {route_id!r}")
    await db.delete(route)


# --------------------------------------------------------------------------- #
# Usage
# --------------------------------------------------------------------------- #


async def usage_report(db: AsyncSession, days: int) -> dict:
    days = max(1, min(days, 365))
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=days - 1)

    rows = (
        await db.scalars(
            select(UsageDaily)
            .where(UsageDaily.day >= start)
            .order_by(UsageDaily.day)
        )
    ).all()
    by_day = {row.day: row for row in rows}

    request_series: list[int] = []
    token_series: list[int] = []
    spend_series: list[float] = []
    latency_series: list[int] = []
    first_token_series: list[int] = []
    tokens_per_sec_series: list[float] = []
    calendar: list[dict] = []

    total_requests = 0
    total_tokens = 0
    total_spend = 0.0
    latency_sum = 0
    latency_count = 0
    first_token_sum = 0
    first_token_count = 0
    tokens_per_sec_sum = 0.0
    tokens_per_sec_count = 0

    for offset in range(days):
        day = start + timedelta(days=offset)
        row = by_day.get(day)
        requests = row.requests if row else 0
        tokens = row.tokens if row else 0
        spend = row.spend if row else 0.0
        average_latency = (
            round(row.latency_sum / row.latency_count)
            if row and row.latency_count
            else 0
        )
        average_first_token = (
            round(row.first_token_sum / row.first_token_count)
            if row and row.first_token_count
            else 0
        )
        average_tokens_per_sec = (
            round(row.tokens_per_sec_sum / row.tokens_per_sec_count, 2)
            if row and row.tokens_per_sec_count
            else 0.0
        )

        request_series.append(requests)
        token_series.append(tokens)
        spend_series.append(round(spend, 6))
        latency_series.append(average_latency)
        first_token_series.append(average_first_token)
        tokens_per_sec_series.append(average_tokens_per_sec)
        calendar.append({"date": day.isoformat(), "requests": requests})

        total_requests += requests
        total_tokens += tokens
        total_spend += spend
        if row is not None:
            latency_sum += row.latency_sum
            latency_count += row.latency_count
            first_token_sum += row.first_token_sum
            first_token_count += row.first_token_count
            tokens_per_sec_sum += row.tokens_per_sec_sum
            tokens_per_sec_count += row.tokens_per_sec_count

    top = (
        await db.scalars(
            select(Model).order_by(Model.requests_24h.desc(), Model.id).limit(5)
        )
    ).all()

    return {
        "days": days,
        "summary": {
            "requests": total_requests,
            "tokens": total_tokens,
            "spend": round(total_spend, 6),
            "avgLatencyMs": round(latency_sum / latency_count) if latency_count else 0,
            "avgFirstTokenMs": (
                round(first_token_sum / first_token_count)
                if first_token_count
                else 0
            ),
            "avgTokensPerSec": (
                round(tokens_per_sec_sum / tokens_per_sec_count, 2)
                if tokens_per_sec_count
                else 0.0
            ),
        },
        "series": {
            "requests": request_series,
            "tokens": token_series,
            "spend": spend_series,
            "latency": latency_series,
            "firstToken": first_token_series,
            "tokensPerSec": tokens_per_sec_series,
        },
        "calendar": calendar,
        "topModels": [
            {
                "model": model.id,
                "name": model.name,
                "providerId": model.provider_id,
                "requests24h": model.requests_24h,
                "routedRequests24h": model.routed_requests_24h,
            }
            for model in top
        ],
    }


async def list_requests(
    db: AsyncSession, workspace_id: str | None, limit: int
) -> list[RequestLog]:
    statement = select(RequestLog).order_by(RequestLog.created_at.desc()).limit(limit)
    if workspace_id:
        statement = statement.where(RequestLog.workspace_id == workspace_id)
    return list((await db.scalars(statement)).all())


__all__ = [
    "create_key",
    "create_model",
    "create_provider",
    "create_route",
    "create_workspace",
    "delete_key",
    "delete_model",
    "delete_provider",
    "delete_route",
    "delete_workspace",
    "hash_secret",
    "list_keys",
    "list_requests",
    "new_secret",
    "resolve_key",
    "set_workspace_model",
    "set_workspace_provider",
    "set_workspace_provider_models",
    "slugify",
    "update_key",
    "update_model",
    "update_provider",
    "update_route",
    "update_workspace",
    "usage_report",
]
