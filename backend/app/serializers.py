"""ORM -> wire-format dicts.

Hand-written so the JSON keys are exactly the camelCase shapes the front-end
already expects (see ``frontend/src/mock.ts``). Pydantic validates input; this
module keeps output cheap and explicit.
"""

from __future__ import annotations

from datetime import date, datetime, timezone

from .models import APIKey, Model, Provider, RequestLog, SmartRoute, Workspace


def mask_key(key: str | None) -> str:
    if not key:
        return "••••••••"
    if len(key) <= 8:
        return "•" * len(key)
    return f"{key[:4]}••••••••{key[-4:]}"


def mask_api_key(secret: str) -> str:
    """``apk_1a2b…9z8y``: enough to tell two keys apart, not enough to use."""
    if len(secret) <= 12:
        return "•" * len(secret)
    return f"{secret[:8]}…{secret[-4:]}"


def _iso(value: date | datetime | None) -> str | None:
    if value is None:
        return None
    # Timestamps are stored as naive UTC; make that explicit on the wire so
    # browsers do not parse them as local time.
    if isinstance(value, datetime) and value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def provider_json(provider: Provider) -> dict:
    return {
        "id": provider.id,
        "name": provider.name,
        "baseUrl": provider.base_url,
        "keyMasked": provider.key_masked or mask_key(provider.api_key),
        "health": provider.health,
        "latencyMs": provider.latency_ms,
        "requests24h": provider.requests_24h,
        "color": provider.color,
    }


def model_json(model: Model) -> dict:
    return {
        "id": model.id,
        "name": model.name,
        "providerId": model.provider_id,
        "context": model.context,
        "inputPrice": model.input_price,
        "outputPrice": model.output_price,
        "cachedPrice": model.cached_price,
        "capabilities": list(model.capabilities or []),
        "requests24h": model.requests_24h,
        # Of the total above, the ones served as a smart-route target.
        "routedRequests24h": model.routed_requests_24h,
    }


def workspace_json(workspace: Workspace) -> dict:
    return {
        "id": workspace.id,
        "name": workspace.name,
        "slug": workspace.slug,
        "isDefault": workspace.is_default,
        "enabled": workspace.enabled,
        "requests24h": workspace.requests_24h,
        "spendMonth": round(workspace.spend_month, 6),
        "budget": workspace.budget,
        "createdAt": _iso(workspace.created_at),
        "enabledProviders": [provider.id for provider in workspace.providers],
        "enabledModels": [model.id for model in workspace.models],
    }


def api_key_json(key: APIKey) -> dict:
    return {
        "id": key.id,
        "workspaceId": key.workspace_id,
        "name": key.name,
        "keyMasked": key.key_masked,
        "requests24h": key.requests_24h,
        "createdAt": _iso(key.created_at),
        "lastUsedAt": _iso(key.last_used_at),
    }


def route_json(route: SmartRoute) -> dict:
    rules = route.rules or {}
    return {
        "id": route.id,
        "name": route.name,
        "workspaceId": route.workspace_id,
        "enabled": route.enabled,
        "strategy": route.strategy,
        "targets": list(route.targets or []),
        "rules": {
            "requireCapabilities": list(rules.get("require_capabilities") or []),
            "minContext": int(rules.get("min_context") or 0),
        },
        "cooldownSeconds": route.cooldown_seconds,
        "requests24h": route.requests_24h,
    }


def request_json(request: RequestLog) -> dict:
    return {
        "id": request.id,
        "time": _iso(request.created_at),
        "model": request.model,
        "providerId": request.provider_id,
        "status": request.status,
        "latencyMs": request.latency_ms,
        "firstTokenMs": request.first_token_ms,
        "tokens": request.tokens,
        "tokensPerSec": round(request.tokens_per_sec, 2),
        "workspaceId": request.workspace_id,
    }
