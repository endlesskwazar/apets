"""Request body schemas.

Field names are snake_case in Python; ``alias_generator=to_camel`` makes the
wire format camelCase (``baseUrl``, ``workspaceIds``), matching the front-end
types in ``src/mock.ts``. ``populate_by_name`` means either spelling is
accepted.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

from .capabilities import CAPABILITIES, validate as validate_capabilities

Health = Literal["healthy", "degraded", "down"]


class APIModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        str_strip_whitespace=True,
    )


def _validate_url(value: str | None) -> str | None:
    if value is None:
        return None
    if not value.startswith(("http://", "https://")):
        raise ValueError("must start with http:// or https://")
    return value.rstrip("/")


class ProviderIn(APIModel):
    name: str = Field(min_length=1, max_length=128)
    base_url: str = Field(min_length=1, max_length=512)
    api_key: str | None = Field(default=None, max_length=1024)
    color: str | None = Field(default=None, max_length=16)
    workspace_ids: list[str] = Field(default_factory=list)
    # Optional: most upstreams take ``Authorization: Bearer <key>``.
    auth_header: str | None = Field(default=None, max_length=64)
    auth_prefix: str | None = Field(default=None, max_length=32)
    extra_headers: dict[str, str] | None = None

    @field_validator("base_url")
    @classmethod
    def _url(cls, value: str | None) -> str | None:
        return _validate_url(value)


class ProviderPatch(APIModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    base_url: str | None = Field(default=None, min_length=1, max_length=512)
    api_key: str | None = Field(default=None, max_length=1024)
    color: str | None = Field(default=None, max_length=16)
    health: Health | None = None
    auth_header: str | None = Field(default=None, max_length=64)
    auth_prefix: str | None = Field(default=None, max_length=32)
    extra_headers: dict[str, str] | None = None

    @field_validator("base_url")
    @classmethod
    def _url(cls, value: str | None) -> str | None:
        return _validate_url(value)


class ModelIn(APIModel):
    id: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9._:/-]+$")
    name: str = Field(min_length=1, max_length=128)
    provider_id: str = Field(min_length=1, max_length=64)
    context: int = Field(default=0, ge=0)
    input_price: float = Field(default=0.0, ge=0)
    output_price: float = Field(default=0.0, ge=0)
    cached_price: float = Field(default=0.0, ge=0)
    capabilities: list[str] = Field(
        default_factory=list, max_length=len(CAPABILITIES)
    )
    workspace_ids: list[str] = Field(default_factory=list)

    @field_validator("capabilities")
    @classmethod
    def _capabilities(cls, value: list[str]) -> list[str]:
        return validate_capabilities(value)


class ModelPatch(APIModel):
    id: str | None = Field(default=None, min_length=1, max_length=128, pattern=r"^[A-Za-z0-9._:/-]+$")
    name: str | None = Field(default=None, min_length=1, max_length=128)
    provider_id: str | None = Field(default=None, min_length=1, max_length=64)
    context: int | None = Field(default=None, ge=0)
    input_price: float | None = Field(default=None, ge=0)
    output_price: float | None = Field(default=None, ge=0)
    cached_price: float | None = Field(default=None, ge=0)
    capabilities: list[str] | None = Field(
        default=None, max_length=len(CAPABILITIES)
    )

    @field_validator("capabilities")
    @classmethod
    def _capabilities(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else validate_capabilities(value)


SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class WorkspaceIn(APIModel):
    name: str = Field(min_length=1, max_length=128)
    # Derived from the name when omitted. The empty slug is reserved for the
    # default workspace, which is bootstrapped on first start.
    slug: str | None = Field(default=None, max_length=64)
    budget: float = Field(default=50.0, ge=0)

    @field_validator("slug")
    @classmethod
    def _slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not SLUG_RE.fullmatch(value):
            raise ValueError("must be lowercase letters, digits and single dashes")
        return value


class WorkspacePatch(APIModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    slug: str | None = Field(default=None, min_length=1, max_length=64)
    budget: float | None = Field(default=None, ge=0)
    # The workspace switch the proxy enforces (403 when off).
    enabled: bool | None = None

    @field_validator("slug")
    @classmethod
    def _slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not SLUG_RE.fullmatch(value):
            raise ValueError("must be lowercase letters, digits and single dashes")
        return value


ROUTE_NAME_RE = r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$"


class RouteRules(APIModel):
    """Per-request narrowing of a route's chain."""

    require_capabilities: list[str] = Field(
        default_factory=list, max_length=len(CAPABILITIES)
    )
    min_context: int = Field(default=0, ge=0)

    @field_validator("require_capabilities")
    @classmethod
    def _capabilities(cls, value: list[str]) -> list[str]:
        return validate_capabilities(value)


class RouteIn(APIModel):
    name: str = Field(min_length=1, max_length=64, pattern=ROUTE_NAME_RE)
    workspace_id: str = Field(min_length=1, max_length=64)
    targets: list[str] = Field(min_length=1, max_length=10)
    strategy: Literal["failover", "round_robin"] = "failover"
    rules: RouteRules = Field(default_factory=RouteRules)
    cooldown_seconds: int = Field(default=60, ge=0, le=86_400)
    enabled: bool = True


class RoutePatch(APIModel):
    name: str | None = Field(
        default=None, min_length=1, max_length=64, pattern=ROUTE_NAME_RE
    )
    targets: list[str] | None = Field(default=None, min_length=1, max_length=10)
    strategy: Literal["failover", "round_robin"] | None = None
    rules: RouteRules | None = None
    cooldown_seconds: int | None = Field(default=None, ge=0, le=86_400)
    enabled: bool | None = None


class EnabledIn(APIModel):
    enabled: bool


class KeyIn(APIModel):
    """Creating a key needs a workspace and a human label for it."""

    name: str = Field(min_length=1, max_length=64)
    workspace_id: str = Field(min_length=1, max_length=64)


class KeyPatch(APIModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)


class ErrorBody(APIModel):
    error: str
    details: list[dict[str, Any]] | None = None
