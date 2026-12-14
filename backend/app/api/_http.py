"""Small HTTP helpers shared by the route modules."""

from __future__ import annotations

import json
from typing import TypeVar

from pydantic import BaseModel
from starlette.requests import Request

from ..errors import APIError

Schema = TypeVar("Schema", bound=BaseModel)


async def parse_json(request: Request, schema: type[Schema]) -> Schema:
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise APIError(400, "request body must be valid JSON") from None
    if not isinstance(payload, dict):
        raise APIError(400, "request body must be a JSON object")
    return schema.model_validate(payload)


def int_query(
    request: Request,
    name: str,
    default: int,
    *,
    minimum: int = 1,
    maximum: int | None = None,
) -> int:
    raw = request.query_params.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError:
        raise APIError(400, f"{name} must be an integer") from None
    if value < minimum:
        raise APIError(400, f"{name} must be >= {minimum}")
    if maximum is not None and value > maximum:
        raise APIError(400, f"{name} must be <= {maximum}")
    return value


def text_query(request: Request, name: str) -> str | None:
    raw = request.query_params.get(name)
    if raw is None or raw == "":
        return None
    return raw
