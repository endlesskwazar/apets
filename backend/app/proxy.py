"""OpenAI-compatible streaming pass-through.

The default workspace is served at the root of the gateway (``/v1/...``) and
every other workspace under its slug (``/{slug}/v1/...``). There is no provider
in the path: the body's ``model`` picks the target. A catalog model id resolves
to its provider, and a model id that matches a smart route name resolves to the
route's chain. ``GET /v1/models`` lists what the workspace can route.

Every proxied call is logged to ``request_logs`` and rolled into
``usage_daily`` (best effort: logging never breaks the response).

Workspace selection: the path prefix wins when present. A workspace API key
(``Authorization: Bearer apk_...`` or ``x-apets-key``) pins the call to its
workspace, and a key used under another workspace's prefix is a ``403``.
Without a key or prefix, ``x-apets-workspace: <id-or-slug>`` is honoured,
falling back to the workspace flagged ``is_default`` — keys are optional.

Workspace access is enforced here, not just in the UI: a workspace switched
off refuses every proxied call (``403``), and a direct call to a catalog model
must have enabled that model's provider (``workspace_providers``) and the model
itself (``workspace_models``). An unknown model id is a ``404``: without a
provider in the path there is nothing to forward it to. A smart route is a
separate access path: its targets may be any catalog model, enabled in the
workspace or not, because enablement only controls what is exposed directly.
An unknown workspace row (no default bootstrapped yet) skips the checks, since
there is nothing to compare against.

Smart routes
------------
A workspace can name an ordered chain of models. A request body's ``model``
matching a route name selects that route. The chain is narrowed by the route's
rules, cooling targets are skipped, and each target is tried in order until
one answers. Cooldowns and the round-robin cursor live in this process; a
second worker starts with a clean slate, which is fine for what they do (skip
a model that just failed).
"""

from __future__ import annotations

import asyncio
import codecs
import json
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse

from .db import SessionLocal
from .models import (
    APIKey,
    Model,
    Provider,
    RequestLog,
    SmartRoute,
    UsageDaily,
    Workspace,
    utcnow,
)
from .services import KEY_PREFIX, resolve_key

logger = logging.getLogger("apets.proxy")

# Framed by Granian, not by us.
HOP_BY_HOP = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
        "host",
        "content-length",
    }
)

# Headers the upstream needs; everything else (cookies, client auth) is dropped.
FORWARDED_REQUEST_HEADERS = frozenset({"content-type", "accept"})

# A route moves on to the next target for these.
RETRYABLE_STATUS = frozenset({408, 409, 425, 429})

# route id + model id -> monotonic deadline. Per process, on purpose.
_cooldowns: dict[tuple[str, str], float] = {}
_round_robin: dict[str, int] = {}

# Accounting writes that must outlive the request that started them. A client
# that hangs up as soon as it has the last SSE chunk cancels the streaming
# response's task, and every ``await`` in that task's ``finally`` raises
# CancelledError — so the usage row has to be written by a task the request's
# cancellation cannot reach. Keeping a reference stops the loop from
# collecting the task mid-flight.
_pending: set[asyncio.Task] = set()


def _in_background(coro) -> None:
    """Run ``coro`` detached from this request's cancellation."""
    try:
        task = asyncio.create_task(coro)
    except RuntimeError:  # loop already shutting down: nothing to do
        coro.close()
        return
    _pending.add(task)
    task.add_done_callback(_finished)


def _finished(task: asyncio.Task) -> None:
    _pending.discard(task)
    if not task.cancelled():
        # Retrieved so a closing upstream cannot spam the log at shutdown.
        task.exception()


@dataclass(frozen=True)
class Attempt:
    model_id: str
    provider: Provider
    input_price: float
    output_price: float
    # USD per 1M cached input tokens; 0 when the provider publishes no rate.
    cached_price: float = 0.0


def _forward_headers(response: httpx.Response) -> dict[str, str]:
    return {k: v for k, v in response.headers.items() if k.lower() not in HOP_BY_HOP}


def _upstream_headers(request: Request, provider: Provider) -> dict[str, str]:
    headers = {
        key: value
        for key, value in request.headers.items()
        if key.lower() in FORWARDED_REQUEST_HEADERS
    }
    headers.update(provider.extra_headers or {})
    if provider.api_key:
        headers[provider.auth_header] = f"{provider.auth_prefix}{provider.api_key}"
    return headers


def _body_model(body: bytes) -> str | None:
    if not body:
        return None
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    if isinstance(payload, dict):
        model = payload.get("model")
        if isinstance(model, str):
            return model
    return None


def _with_model(body: bytes, model_id: str) -> bytes:
    """Rewrite the body so the upstream sees the target model, not the route."""
    if not body:
        return body
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return body
    if not isinstance(payload, dict):
        return body
    payload["model"] = model_id
    return json.dumps(payload).encode()


def _estimate_prompt_tokens(body: bytes) -> int:
    """Rough prompt size for streamed calls whose upstream omits ``usage``.

    DeepInfra and many other OpenAI-compatible upstreams only return usage in
    the final SSE chunk when asked, and some do not return it at all. Four
    characters per token is the usual rule of thumb; without it those calls
    would be logged as costing nothing.
    """
    if not body:
        return 0
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return max(1, len(body) // 4)
    if not isinstance(payload, dict):
        return max(1, len(body) // 4)

    parts: list[str] = []

    def collect(value: object) -> None:
        if isinstance(value, str):
            parts.append(value)
        elif isinstance(value, dict):
            for item in value.values():
                collect(item)
        elif isinstance(value, list):
            for item in value:
                collect(item)

    collect(payload.get("messages"))
    collect(payload.get("prompt"))
    collect(payload.get("tools"))
    text = "\n".join(parts)
    return max(1, len(text) // 4) if text else 0


def _with_stream_usage(body: bytes) -> bytes:
    """Ask the upstream for token usage in its final SSE chunk.

    This is an OpenAI-compatible option; upstreams that ignore it still work.
    The body is only touched for streaming requests that did not set it.
    """
    if not body:
        return body
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return body
    if not isinstance(payload, dict) or payload.get("stream") is not True:
        return body
    if "stream_options" in payload:
        return body
    payload["stream_options"] = {"include_usage": True}
    return json.dumps(payload).encode()


class _StreamUsage:
    """Pass-through SSE parser for first-token timing and output tokens.

    The bytes still go to the client untouched. This only watches the decoded
    ``data:`` lines to find the first generated token and to read the final
    ``usage`` block when the upstream sends one.
    """

    def __init__(self, started: float) -> None:
        self.started = started
        self.decoder = codecs.getincrementaldecoder("utf-8")("ignore")
        self.buffer = ""
        self.first_token_at: float | None = None
        self.prompt_tokens = 0
        self.completion_tokens = 0
        self.cached_tokens = 0
        self.chunk_tokens = 0

    def feed(self, chunk: bytes) -> None:
        self.buffer += self.decoder.decode(chunk)
        while "\n" in self.buffer:
            line, self.buffer = self.buffer.split("\n", 1)
            self._line(line.rstrip("\r"))

    def _line(self, line: str) -> None:
        if not line.startswith("data:"):
            return
        data = line[5:].strip()
        if not data or data == "[DONE]":
            return
        try:
            payload = json.loads(data)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return
        if not isinstance(payload, dict):
            return

        usage = payload.get("usage")
        if isinstance(usage, dict):
            prompt, completion, cached = _usage_tokens(usage)
            self.prompt_tokens = prompt or self.prompt_tokens
            self.completion_tokens = completion or self.completion_tokens
            self.cached_tokens = cached or self.cached_tokens

        choices = payload.get("choices")
        if not isinstance(choices, list):
            return
        for choice in choices:
            if not isinstance(choice, dict):
                continue
            delta = choice.get("delta")
            if not isinstance(delta, dict):
                delta = {}
            generated = (
                delta.get("content")
                or delta.get("reasoning_content")
                or delta.get("reasoning")
                or delta.get("tool_calls")
                or delta.get("function_call")
                or choice.get("text")
            )
            if not generated:
                continue
            if self.first_token_at is None:
                self.first_token_at = time.perf_counter()
            self.chunk_tokens += 1

    def tokens(self) -> int:
        return self.completion_tokens or self.chunk_tokens

    def first_token_ms(self) -> int:
        if self.first_token_at is None:
            return 0
        return max(0, int((self.first_token_at - self.started) * 1000))

    def tokens_per_sec(self, latency_ms: int) -> float:
        tokens = self.tokens()
        generation_ms = latency_ms - self.first_token_ms()
        if generation_ms <= 0:
            generation_ms = latency_ms
        if tokens <= 0 or generation_ms <= 0:
            return 0.0
        return tokens * 1000 / generation_ms


def _as_int(value: object) -> int:
    try:
        return int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0


def _usage_tokens(usage: dict) -> tuple[int, int, int]:
    """``(prompt, completion, cached)`` from an OpenAI-style ``usage`` block.

    Providers disagree on where cached prompt tokens live: OpenAI and most
    compatible upstreams use ``prompt_tokens_details.cached_tokens``, DeepSeek
    reports ``prompt_cache_hit_tokens`` at the top level, and a few gateways
    pass Anthropic's ``cache_read_input_tokens`` through. Whichever is there is
    the part of the prompt billed at the cached rate; ``cached`` is clamped to
    the prompt so a confused upstream cannot produce a negative input cost.
    """
    prompt = _as_int(usage.get("prompt_tokens") or usage.get("input_tokens"))
    completion = _as_int(
        usage.get("completion_tokens") or usage.get("output_tokens")
    )
    details = usage.get("prompt_tokens_details")
    cached = _as_int(details.get("cached_tokens")) if isinstance(details, dict) else 0
    if not cached:
        cached = _as_int(usage.get("prompt_cache_hit_tokens")) or _as_int(
            usage.get("cache_read_input_tokens")
        )
    return prompt, completion, max(0, min(cached, prompt))


def _token_usage(raw: bytes, content_type: str) -> tuple[int, int, int]:
    """(prompt, completion, cached) tokens from a non-streaming JSON response."""
    if "application/json" not in content_type or not raw:
        return 0, 0, 0
    try:
        payload = json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return 0, 0, 0
    usage = payload.get("usage") if isinstance(payload, dict) else None
    if not isinstance(usage, dict):
        return 0, 0, 0
    return _usage_tokens(usage)


def _retryable(status: int) -> bool:
    return status >= 500 or status in RETRYABLE_STATUS


def _cooling(route_id: str, model_id: str) -> bool:
    until = _cooldowns.get((route_id, model_id))
    if until is None:
        return False
    if until <= time.monotonic():
        _cooldowns.pop((route_id, model_id), None)
        return False
    return True


def _cool_down(route_id: str, model_id: str, seconds: int) -> None:
    if seconds > 0:
        _cooldowns[(route_id, model_id)] = time.monotonic() + seconds


def _clear_cooldown(route_id: str, model_id: str) -> None:
    _cooldowns.pop((route_id, model_id), None)


def _plan(route: SmartRoute, models: dict[str, Model]) -> list[Attempt]:
    """Ordered targets after rules, round-robin and cooldowns.

    Workspace enablement is deliberately not consulted: it only decides which
    models are exposed directly, while a route is its own access path.
    """
    chain = [models[model_id] for model_id in (route.targets or []) if model_id in models]
    rules = route.rules or {}
    required = rules.get("require_capabilities") or []
    min_context = int(rules.get("min_context") or 0)

    if required or min_context:
        chain = [
            model
            for model in chain
            if model.context >= min_context
            and all(cap in (model.capabilities or []) for cap in required)
        ]
    # A target without a key cannot serve anything; leave it out of the plan.
    chain = [
        model
        for model in chain
        if model.provider is not None and model.provider.api_key
    ]
    if not chain:
        return []

    if route.strategy == "round_robin" and len(chain) > 1:
        offset = _round_robin.get(route.id, 0) % len(chain)
        _round_robin[route.id] = offset + 1
        chain = chain[offset:] + chain[:offset]

    fresh = [model for model in chain if not _cooling(route.id, model.id)]
    # Everything cooling means the failures are older than the traffic; try
    # the chain anyway rather than failing the request outright.
    ordered = fresh or chain
    return [
        Attempt(
            model_id=model.id,
            provider=model.provider,
            input_price=model.input_price,
            output_price=model.output_price,
            cached_price=model.cached_price,
        )
        for model in ordered
    ]


async def _resolve_workspace(db: AsyncSession, request: Request) -> Workspace | None:
    key = request.headers.get("x-apets-workspace")
    if key:
        workspace = await db.get(Workspace, key)
        if workspace is None:
            workspace = await db.scalar(select(Workspace).where(Workspace.slug == key))
        if workspace is not None:
            return workspace
    return await db.scalar(select(Workspace).where(Workspace.is_default.is_(True)))


async def _path_workspace(
    db: AsyncSession, request: Request
) -> tuple[Workspace | None, Response | None]:
    """The workspace named by ``/{slug}/v1/...``, or ``None`` at the root."""
    slug = request.path_params.get("slug")
    if not slug:
        return None, None
    workspace = await db.scalar(select(Workspace).where(Workspace.slug == slug))
    if workspace is None:
        return None, JSONResponse(
            {"error": f"unknown workspace {slug!r}"}, status_code=404
        )
    return workspace, None


def _presented_key(request: Request) -> str | None:
    """The gateway key on this request, if the client sent one.

    A bearer token without the ``apk_`` prefix is left alone: it may be a
    client's own upstream credential, which is never forwarded anyway.
    """
    header = (request.headers.get("x-apets-key") or "").strip()
    if header:
        return header
    scheme, _, token = (request.headers.get("authorization") or "").partition(" ")
    token = token.strip()
    if scheme.lower() == "bearer" and token.startswith(KEY_PREFIX):
        return token
    return None


async def _authenticate(
    db: AsyncSession, request: Request
) -> tuple[Workspace | None, APIKey | None, Response | None]:
    """Resolve the workspace for a call.

    Returns ``(workspace, key, None)`` or ``(None, None, error_response)``. The
    path prefix selects the workspace; a presented key must agree with it. An
    unknown key is a 401 rather than a silent fallback to the default
    workspace, and a conflicting prefix or ``x-apets-workspace`` is a 403.
    """
    from_path, denied = await _path_workspace(db, request)
    if denied is not None:
        return None, None, denied

    secret = _presented_key(request)
    if secret is None:
        if from_path is not None:
            return from_path, None, None
        return await _resolve_workspace(db, request), None, None

    key = await resolve_key(db, secret)
    if key is None:
        return (
            None,
            None,
            JSONResponse({"error": "invalid or revoked API key"}, status_code=401),
        )
    workspace = await db.get(Workspace, key.workspace_id)
    if workspace is None:
        return (
            None,
            None,
            JSONResponse(
                {"error": "the API key's workspace no longer exists"},
                status_code=401,
            ),
        )

    if from_path is not None and from_path.id != workspace.id:
        return (
            None,
            None,
            JSONResponse(
                {"error": f"this API key belongs to workspace {workspace.id!r}"},
                status_code=403,
            ),
        )
    claimed = request.headers.get("x-apets-workspace")
    if claimed and claimed not in (workspace.id, workspace.slug):
        return (
            None,
            None,
            JSONResponse(
                {"error": f"this API key belongs to workspace {workspace.id!r}"},
                status_code=403,
            ),
        )
    return workspace, key, None


async def _resolve_route(
    db: AsyncSession, workspace_id: str, model_name: str
) -> SmartRoute | None:
    return await db.scalar(
        select(SmartRoute).where(
            SmartRoute.workspace_id == workspace_id,
            SmartRoute.enabled.is_(True),
            SmartRoute.name == model_name,
        )
    )


def _epoch(value: datetime | None) -> int:
    if value is None:
        return 0
    return int(value.replace(tzinfo=timezone.utc).timestamp())


def _model_object(model_id: str, created: datetime | None, owner: str) -> dict:
    return {
        "id": model_id,
        "object": "model",
        "created": _epoch(created),
        "owned_by": owner,
    }


async def _list_models(db: AsyncSession, workspace: Workspace | None) -> Response:
    """``GET /v1/models``: the catalog plus routes this workspace can use."""
    if workspace is None:
        models = (await db.scalars(select(Model).order_by(Model.id))).all()
    else:
        models = workspace.models
    data = [_model_object(model.id, model.created_at, model.provider_id) for model in models]
    if workspace is not None:
        data.extend(
            _model_object(route.name, route.created_at, "route")
            for route in workspace.routes
            if route.enabled
        )
    return JSONResponse({"object": "list", "data": data})


async def _get_model(
    db: AsyncSession, workspace: Workspace | None, model_id: str
) -> Response:
    """``GET /v1/models/{id}``, limited to what the workspace can route."""
    model = await db.get(Model, model_id)
    if model is not None and (
        workspace is None or model.id in {item.id for item in workspace.models}
    ):
        return JSONResponse(
            _model_object(model.id, model.created_at, model.provider_id)
        )
    if workspace is not None:
        route = await _resolve_route(db, workspace.id, model_id)
        if route is not None:
            return JSONResponse(_model_object(route.name, route.created_at, "route"))
    return JSONResponse({"error": f"unknown model {model_id!r}"}, status_code=404)


async def _record(
    *,
    provider_id: str,
    workspace_id: str,
    model_id: str | None,
    status: int,
    latency_ms: int,
    prompt_tokens: int,
    completion_tokens: int,
    input_price: float,
    output_price: float,
    cached_price: float = 0.0,
    cached_tokens: int = 0,
    route_id: str | None = None,
    key_id: str | None = None,
    first_token_ms: int = 0,
    tokens_per_sec: float = 0.0,
    served: bool = True,
) -> None:
    """Write one call to ``request_logs`` and roll it into ``usage_daily``.

    ``served=False`` is a call the gateway answered itself — a 401, a model
    that is not enabled, a provider with no key. It is logged and counted as a
    request, but no provider or model served it, so their counters stay put and
    there is nothing to bill.
    """
    cached = max(0, min(cached_tokens, prompt_tokens))
    # A cached price of 0 means the provider publishes no rate, not that cache
    # reads are free; charging the input price keeps spend from being understated.
    effective_cached_price = cached_price if cached_price > 0 else input_price
    cost = (
        (prompt_tokens - cached) * input_price
        + cached * effective_cached_price
        + completion_tokens * output_price
    ) / 1_000_000
    tokens = prompt_tokens + completion_tokens
    first_token_ms = max(0, first_token_ms)
    tokens_per_sec = max(0.0, tokens_per_sec)
    day = datetime.now(timezone.utc).date()

    try:
        async with SessionLocal() as db:
            db.add(
                RequestLog(
                    # A rejected call carries whatever the client asked for, so
                    # the id has to be clamped to the column before it is stored.
                    model=(model_id or "")[:128],
                    provider_id=provider_id,
                    workspace_id=workspace_id,
                    status=status,
                    latency_ms=latency_ms,
                    first_token_ms=first_token_ms,
                    tokens=tokens,
                    cached_tokens=cached,
                    tokens_per_sec=tokens_per_sec,
                    cost=cost,
                )
            )

            updated = await db.execute(
                update(UsageDaily)
                .where(UsageDaily.day == day)
                .values(
                    requests=UsageDaily.requests + 1,
                    tokens=UsageDaily.tokens + tokens,
                    spend=UsageDaily.spend + cost,
                    latency_sum=UsageDaily.latency_sum + latency_ms,
                    latency_count=UsageDaily.latency_count + 1,
                    first_token_sum=UsageDaily.first_token_sum + first_token_ms,
                    first_token_count=UsageDaily.first_token_count
                    + (1 if first_token_ms > 0 else 0),
                    tokens_per_sec_sum=UsageDaily.tokens_per_sec_sum + tokens_per_sec,
                    tokens_per_sec_count=UsageDaily.tokens_per_sec_count
                    + (1 if tokens_per_sec > 0 else 0),
                )
            )
            if updated.rowcount == 0:
                db.add(
                    UsageDaily(
                        day=day,
                        requests=1,
                        tokens=tokens,
                        spend=cost,
                        latency_sum=latency_ms,
                        latency_count=1,
                        first_token_sum=first_token_ms,
                        first_token_count=1 if first_token_ms > 0 else 0,
                        tokens_per_sec_sum=tokens_per_sec,
                        tokens_per_sec_count=1 if tokens_per_sec > 0 else 0,
                    )
                )

            if served:
                await db.execute(
                    update(Provider)
                    .where(Provider.id == provider_id)
                    .values(requests_24h=Provider.requests_24h + 1)
                )
                if model_id:
                    # A routed call counts on the model it actually reached, and
                    # the routed share is tracked separately so the UI can say so.
                    values: dict = {"requests_24h": Model.requests_24h + 1}
                    if route_id:
                        values["routed_requests_24h"] = Model.routed_requests_24h + 1
                    await db.execute(
                        update(Model).where(Model.id == model_id).values(**values)
                    )
                if route_id:
                    await db.execute(
                        update(SmartRoute)
                        .where(SmartRoute.id == route_id)
                        .values(requests_24h=SmartRoute.requests_24h + 1)
                    )
                if key_id:
                    await db.execute(
                        update(APIKey)
                        .where(APIKey.id == key_id)
                        .values(
                            requests_24h=APIKey.requests_24h + 1,
                            last_used_at=utcnow(),
                        )
                    )
                await db.execute(
                    update(Workspace)
                    .where(Workspace.id == workspace_id)
                    .values(
                        requests_24h=Workspace.requests_24h + 1,
                        spend_month=Workspace.spend_month + cost,
                    )
                )
            await db.commit()
    except Exception:  # never let accounting break the response
        logger.exception("failed to record proxied request")


def _reject(
    response: Response,
    *,
    started: float,
    workspace_id: str = "",
    model: str | None = None,
    provider_id: str = "",
    key_id: str | None = None,
) -> Response:
    """Answer without reaching an upstream, and still log the call.

    A gateway that only records the calls it served hides exactly the traffic
    an operator is looking for: the 401s from a revoked key, the 403 from a
    toggle somebody forgot, the 404 from a model id that no longer exists.
    """
    _in_background(
        _record(
            provider_id=provider_id,
            workspace_id=workspace_id,
            model_id=model,
            status=response.status_code,
            latency_ms=int((time.perf_counter() - started) * 1000),
            prompt_tokens=0,
            completion_tokens=0,
            input_price=0.0,
            output_price=0.0,
            key_id=key_id,
            served=False,
        )
    )
    return response


async def proxy(request: Request) -> Response:
    path = (request.path_params.get("path") or "").strip("/")
    body = await request.body()
    # Rejections are logged too, so they need a clock that starts at the door.
    received = time.perf_counter()
    requested = _body_model(body)

    async with SessionLocal() as db:
        workspace, key, denied = await _authenticate(db, request)
        if denied is not None:
            return _reject(denied, started=received, model=requested)
        workspace_id = workspace.id if workspace is not None else "default"
        key_id = key.id if key is not None else None
        # The workspace switch comes first: a disabled workspace serves nothing,
        # whatever its keys, routes or enablement say.
        if workspace is not None and not workspace.enabled:
            return _reject(
                JSONResponse(
                    {"error": f"workspace {workspace.id!r} is disabled"},
                    status_code=403,
                ),
                started=received,
                workspace_id=workspace.id,
                model=requested,
                key_id=key_id,
            )

        # OpenAI clients discover models before they send a completion.
        if request.method == "GET":
            if path == "models":
                return await _list_models(db, workspace)
            if path.startswith("models/"):
                return await _get_model(db, workspace, path.split("/", 1)[1])

        # The access dialog's toggles are the boundary the proxy enforces.
        enabled_providers = (
            frozenset(provider.id for provider in workspace.providers)
            if workspace is not None
            else None
        )
        enabled_models = (
            frozenset(model.id for model in workspace.models)
            if workspace is not None
            else None
        )
        route = (
            await _resolve_route(db, workspace_id, requested) if requested else None
        )

        if route is not None:
            model_ids = list(route.targets or [])
            found = (
                (
                    await db.scalars(select(Model).where(Model.id.in_(model_ids)))
                ).all()
                if model_ids
                else []
            )
            attempts = _plan(route, {model.id: model for model in found})
            if not attempts:
                return _reject(
                    JSONResponse(
                        {
                            "error": f"route {route.name!r} has no usable target "
                            "(rules, missing models or missing provider keys)"
                        },
                        status_code=400,
                    ),
                    started=received,
                    workspace_id=workspace_id,
                    model=route.name,
                    key_id=key_id,
                )
            route_id: str | None = route.id
            cooldown_seconds = route.cooldown_seconds
        else:
            if not requested:
                return _reject(
                    JSONResponse(
                        {"error": "request body has no model"}, status_code=400
                    ),
                    started=received,
                    workspace_id=workspace_id,
                    key_id=key_id,
                )
            model = await db.get(Model, requested)
            if model is None:
                return _reject(
                    JSONResponse(
                        {"error": f"unknown model {requested!r}"}, status_code=404
                    ),
                    started=received,
                    workspace_id=workspace_id,
                    model=requested,
                    key_id=key_id,
                )
            provider = model.provider
            if enabled_providers is not None and provider.id not in enabled_providers:
                return _reject(
                    JSONResponse(
                        {
                            "error": f"provider {provider.id!r} is not enabled in "
                            f"workspace {workspace_id!r}"
                        },
                        status_code=403,
                    ),
                    started=received,
                    workspace_id=workspace_id,
                    model=model.id,
                    provider_id=provider.id,
                    key_id=key_id,
                )
            if enabled_models is not None and model.id not in enabled_models:
                return _reject(
                    JSONResponse(
                        {
                            "error": f"model {model.id!r} is not enabled in "
                            f"workspace {workspace_id!r}"
                        },
                        status_code=403,
                    ),
                    started=received,
                    workspace_id=workspace_id,
                    model=model.id,
                    provider_id=provider.id,
                    key_id=key_id,
                )
            if not provider.api_key:
                return _reject(
                    JSONResponse(
                        {
                            "error": f"provider {provider.id!r} has no API key "
                            "configured"
                        },
                        status_code=503,
                    ),
                    started=received,
                    workspace_id=workspace_id,
                    model=model.id,
                    provider_id=provider.id,
                    key_id=key_id,
                )
            attempts = [
                Attempt(
                    model_id=model.id,
                    provider=provider,
                    input_price=model.input_price,
                    output_price=model.output_price,
                    cached_price=model.cached_price,
                )
            ]
            route_id = None
            cooldown_seconds = 0

    client: httpx.AsyncClient = request.app.state.client
    started = time.perf_counter()
    last_error: Response | None = None

    for index, attempt in enumerate(attempts):
        headers = _upstream_headers(request, attempt.provider)
        upstream_url = f"{attempt.provider.base_url.rstrip('/')}/{path}"
        payload = _with_stream_usage(
            body if route_id is None else _with_model(body, attempt.model_id)
        )

        try:
            upstream = await client.send(
                client.build_request(
                    request.method,
                    upstream_url,
                    content=payload or None,
                    headers=headers,
                    params=request.query_params,
                ),
                stream=True,
            )
        except httpx.HTTPError as exc:
            if route_id is not None:
                _cool_down(route_id, attempt.model_id, cooldown_seconds)
            last_error = JSONResponse({"error": str(exc)}, status_code=502)
            continue

        if upstream.status_code >= 400:
            raw = await upstream.aread()
            await upstream.aclose()
            if route_id is not None:
                _cool_down(route_id, attempt.model_id, cooldown_seconds)
            last_error = Response(
                raw,
                status_code=upstream.status_code,
                headers=_forward_headers(upstream),
            )
            if not _retryable(upstream.status_code) or index == len(attempts) - 1:
                await _record(
                    provider_id=attempt.provider.id,
                    workspace_id=workspace_id,
                    model_id=attempt.model_id,
                    status=upstream.status_code,
                    latency_ms=int((time.perf_counter() - started) * 1000),
                    prompt_tokens=0,
                    completion_tokens=0,
                    input_price=attempt.input_price,
                    output_price=attempt.output_price,
                    route_id=route_id,
                    key_id=key_id,
                )
                return last_error
            continue

        if route_id is not None:
            _clear_cooldown(route_id, attempt.model_id)

        content_type = upstream.headers.get("content-type", "")

        if "text/event-stream" in content_type:
            usage = _StreamUsage(started)

            async def stream():
                # aiter_raw: hand bytes through untouched. try/finally: never
                # leak the upstream connection, even if the client disconnects.
                try:
                    async for chunk in upstream.aiter_raw():
                        # Watch the SSE frames without altering them: first
                        # token timing and final usage live in these bytes.
                        usage.feed(chunk)
                        yield chunk
                finally:
                    # Schedule both before awaiting anything: this block also
                    # runs while the task is being cancelled, where the first
                    # await raises and the rest of the block never executes.
                    # That is exactly the path an OpenAI SDK client takes when
                    # it closes the connection on the final chunk — the usage
                    # row used to be lost, and only streamed calls through
                    # providers the client hangs up on went missing.
                    latency_ms = int((time.perf_counter() - started) * 1000)
                    _in_background(
                        _record(
                            provider_id=attempt.provider.id,
                            workspace_id=workspace_id,
                            model_id=attempt.model_id,
                            status=upstream.status_code,
                            latency_ms=latency_ms,
                            prompt_tokens=usage.prompt_tokens
                            or _estimate_prompt_tokens(body),
                            completion_tokens=usage.tokens(),
                            cached_tokens=usage.cached_tokens,
                            input_price=attempt.input_price,
                            output_price=attempt.output_price,
                            cached_price=attempt.cached_price,
                            route_id=route_id,
                            key_id=key_id,
                            first_token_ms=usage.first_token_ms(),
                            tokens_per_sec=usage.tokens_per_sec(latency_ms),
                        )
                    )
                    _in_background(upstream.aclose())

            return StreamingResponse(
                stream(),
                status_code=upstream.status_code,
                headers=_forward_headers(upstream),
            )

        # Non-streaming: buffer once so token usage can be read off the body.
        raw = await upstream.aread()
        await upstream.aclose()
        prompt_tokens, completion_tokens, cached_tokens = _token_usage(
            raw, content_type
        )
        latency_ms = int((time.perf_counter() - started) * 1000)
        # A non-streaming response has no observable first-token moment, so
        # rate is the only timing signal it can contribute.
        rate = (
            completion_tokens * 1000 / latency_ms
            if completion_tokens > 0 and latency_ms > 0
            else 0.0
        )
        await _record(
            provider_id=attempt.provider.id,
            workspace_id=workspace_id,
            model_id=attempt.model_id,
            status=upstream.status_code,
            latency_ms=latency_ms,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            cached_tokens=cached_tokens,
            input_price=attempt.input_price,
            output_price=attempt.output_price,
            cached_price=attempt.cached_price,
            route_id=route_id,
            key_id=key_id,
            tokens_per_sec=rate,
        )
        return Response(
            raw,
            status_code=upstream.status_code,
            headers=_forward_headers(upstream),
        )

    # Every target raised a transport error.
    last = attempts[-1]
    await _record(
        provider_id=last.provider.id,
        workspace_id=workspace_id,
        model_id=last.model_id,
        status=502,
        latency_ms=int((time.perf_counter() - started) * 1000),
        prompt_tokens=0,
        completion_tokens=0,
        input_price=last.input_price,
        output_price=last.output_price,
        cached_price=last.cached_price,
