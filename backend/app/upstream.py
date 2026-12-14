"""Talking to an upstream provider outside the proxy.

Right now this is just the model catalogue: ``GET {base_url}/models`` with the
stored key, so the UI can offer a picker instead of asking people to type model
ids from memory.

Parsing is deliberately tolerant. OpenAI-style providers answer
``{"data": [...]}``, a few answer a bare list, Gemini prefixes ids with
``models/``, and OpenRouter adds context windows and per-token price strings.
Anything unrecognised is skipped rather than failing the whole request.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

from .capabilities import normalise as normalise_capabilities
from .errors import APIError
from .models import Provider

logger = logging.getLogger("apets.upstream")

# Listing models is interactive: fail fast instead of waiting like a completion.
TIMEOUT = httpx.Timeout(connect=8.0, read=20.0, write=10.0, pool=8.0)

MAX_CONTEXT = 10_000_000
MAX_PRICE = 10_000.0


def models_url(provider: Provider) -> str:
    return f"{provider.base_url.rstrip('/')}/models"


def auth_headers(provider: Provider) -> dict[str, str]:
    headers = {"accept": "application/json"}
    headers.update(provider.extra_headers or {})
    if provider.api_key:
        headers[provider.auth_header] = f"{provider.auth_prefix}{provider.api_key}"
    return headers


def _first(payload: dict, *keys: str) -> Any:
    for key in keys:
        value = payload.get(key)
        if value is not None and value != "":
            return value
    return None


def _nested(payload: dict, path: str) -> Any:
    current: Any = payload
    for part in path.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(part)
    return current


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _context(payload: dict) -> int:
    raw = _first(
        payload,
        "context_length",
        "context_window",
        "max_context_length",
        "max_input_tokens",
    )
    if raw is None:
        raw = (
            _nested(payload, "top_provider.context_length")
            or _nested(payload, "limits.context")
            # DeepInfra nests it in ``metadata`` (per-model detail).
            or _nested(payload, "metadata.context_length")
            or _nested(payload, "metadata.max_tokens")
        )
    value = _number(raw)
    if value is None or value <= 0:
        return 0
    return int(min(value, MAX_CONTEXT))


def _price(payload: dict, *paths: str, per_token: bool = False) -> float:
    """First usable price among ``paths`` (dotted paths are nested lookups)."""
    for path in paths:
        raw = _nested(payload, path) if "." in path else payload.get(path)
        value = _number(raw)
        if value is None or value <= 0:
            continue
        if per_token:
            value *= 1_000_000
        return round(min(value, MAX_PRICE), 6)
    return 0.0


def _prices(payload: dict) -> tuple[float, float]:
    input_price = _price(
        payload,
        "input_price_per_1m",
        "inputPricePer1m",
        # DeepInfra: already USD per 1M tokens.
        "metadata.pricing.input_tokens",
    )
    output_price = _price(
        payload,
        "output_price_per_1m",
        "outputPricePer1m",
        "metadata.pricing.output_tokens",
    )
    if input_price == 0.0:
        input_price = _price(payload, "pricing.prompt", "pricing.input", per_token=True)
    if output_price == 0.0:
        output_price = _price(
            payload, "pricing.completion", "pricing.output", per_token=True
        )
    return input_price, output_price


def _cached_price(payload: dict) -> float:
    """USD per 1M cached input tokens, when the upstream publishes one.

    DeepInfra nests it next to the other per-1M prices
    (``metadata.pricing.cache_read_tokens``); OpenRouter-style catalogues
    price it per token as ``pricing.input_cache_read``.
    """
    price = _price(
        payload,
        "cached_input_price_per_1m",
        "cache_read_price_per_1m",
        "metadata.pricing.cache_read_tokens",
        "metadata.pricing.cached_input_tokens",
    )
    if price == 0.0:
        price = _price(
            payload,
            "pricing.input_cache_read",
            "pricing.cache_read",
            "pricing.cached_input",
            per_token=True,
        )
    return price


def _tags(payload: dict) -> list[str]:
    for candidate in (
        payload.get("tags"),
        payload.get("capabilities"),
        # OpenRouter lists tool/JSON/reasoning support here.
        payload.get("supported_parameters"),
        _nested(payload, "metadata.tags"),
    ):
        if isinstance(candidate, list):
            return [tag for tag in candidate if isinstance(tag, str)]
    return []


def _entry(raw: Any) -> dict | None:
    if not isinstance(raw, dict):
        return None
    model_id = _first(raw, "id", "model", "name")
    if not isinstance(model_id, str):
        return None
    model_id = model_id.strip()
    if model_id.startswith("models/"):
        model_id = model_id[len("models/") :]
    if not model_id:
        return None

    name = _first(raw, "display_name", "displayName")
    if not isinstance(name, str) or not name.strip():
        name = model_id

    input_price, output_price = _prices(raw)
    return {
        "id": model_id,
        "name": name.strip()[:128],
        "context": _context(raw),
        "inputPrice": input_price,
        "outputPrice": output_price,
        "cachedPrice": _cached_price(raw),
        "capabilities": normalise_capabilities(_tags(raw)),
    }


def parse_catalog(payload: Any) -> list[dict]:
    """Normalise whatever the provider calls a model list into our shape."""
    if isinstance(payload, dict):
        raw = _first(payload, "data", "models", "result") or []
    else:
        raw = payload
    if not isinstance(raw, list):
        return []

    entries: dict[str, dict] = {}
    for item in raw:
        entry = _entry(item)
        if entry is not None:
            entries.setdefault(entry["id"], entry)
    return sorted(entries.values(), key=lambda item: item["id"].lower())


def _error_detail(response: httpx.Response) -> str:
    text = ""
    try:
        payload = response.json()
    except ValueError:
        payload = None
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict):
            error = error.get("message")
        for candidate in (error, payload.get("detail"), payload.get("message")):
            if isinstance(candidate, str) and candidate.strip():
                text = candidate.strip()
                break
    if not text:
        text = response.text
    text = " ".join(text.split())
    return f": {text[:200]}" if text else ""


async def fetch_catalog(
    client: httpx.AsyncClient, provider: Provider
) -> list[dict]:
    """List the provider's models. Raises ``APIError`` with a readable reason."""
    if not provider.api_key:
        raise APIError(
            409,
            f"{provider.name} has no API key yet — add one before browsing its models",
        )

    url = models_url(provider)
    try:
        response = await client.get(url, headers=auth_headers(provider), timeout=TIMEOUT)
    except httpx.TimeoutException:
        raise APIError(504, f"{provider.name} did not answer in time ({url})") from None
    except httpx.HTTPError as exc:
        raise APIError(502, f"could not reach {provider.name}: {exc}") from None

    if response.status_code >= 400:
        raise APIError(
            502,
            f"{provider.name} returned {response.status_code}{_error_detail(response)}",
        )
    try:
        payload = response.json()
    except ValueError:
        raise APIError(502, f"{provider.name} did not return JSON from {url}") from None

    return parse_catalog(payload)
