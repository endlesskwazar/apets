"""ORM models.

Deliberately dialect-neutral: strings, ints, floats, booleans, dates and JSON
only — no Postgres-specific column types — so the same schema runs on SQLite.

Relationships are eager (``lazy="selectin"``) because the session is closed
before the response is serialised; a lazy load would explode there.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Table,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    """Naive UTC, which both SQLite and Postgres store without surprises."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


# Per-workspace enablement of the shared catalog. The service layer keeps
# ``workspace_models`` a subset of the enabled providers' models.
workspace_providers = Table(
    "workspace_providers",
    Base.metadata,
    Column(
        "workspace_id",
        String(64),
        ForeignKey("workspaces.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "provider_id",
        String(64),
        ForeignKey("providers.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)

workspace_models = Table(
    "workspace_models",
    Base.metadata,
    Column(
        "workspace_id",
        String(64),
        ForeignKey("workspaces.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "model_id",
        String(128),
        ForeignKey("models.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)


class Provider(Base):
    __tablename__ = "providers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    base_url: Mapped[str] = mapped_column(String(512))
    api_key: Mapped[str | None] = mapped_column(String(1024), default=None)
    # What the UI shows. Kept separate from ``api_key`` so the API can return a
    # mask without ever sending the secret back to the client.
    key_masked: Mapped[str] = mapped_column(String(64), default="")
    color: Mapped[str] = mapped_column(String(16), default="#8b5cf6")
    health: Mapped[str] = mapped_column(String(16), default="healthy")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    requests_24h: Mapped[int] = mapped_column(Integer, default=0)

    # How to authenticate against this upstream.
    auth_header: Mapped[str] = mapped_column(String(64), default="authorization")
    auth_prefix: Mapped[str] = mapped_column(String(32), default="Bearer ")
    extra_headers: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    models: Mapped[list["Model"]] = relationship(
        back_populates="provider",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="Model.id",
    )
    workspaces: Mapped[list["Workspace"]] = relationship(
        secondary=workspace_providers,
        back_populates="providers",
        lazy="selectin",
    )


class Model(Base):
    __tablename__ = "models"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    provider_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("providers.id", ondelete="CASCADE"), index=True
    )
    context: Mapped[int] = mapped_column(Integer, default=0)
    input_price: Mapped[float] = mapped_column(Float, default=0.0)
    output_price: Mapped[float] = mapped_column(Float, default=0.0)
    # USD per 1M cached input tokens (prompt caching). 0 means the upstream
    # does not publish one, not that cache reads are free.
    cached_price: Mapped[float] = mapped_column(Float, default=0.0)
    requests_24h: Mapped[int] = mapped_column(Integer, default=0)
    # The part of ``requests_24h`` served while this model was a smart-route
    # target. Direct calls and routed calls both count in the total; this
    # split lets the UI mark a model as used through a route.
    routed_requests_24h: Mapped[int] = mapped_column(Integer, default=0)
    # Normalised ids from app.capabilities (JSON list keeps this dialect-neutral).
    capabilities: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    provider: Mapped["Provider"] = relationship(back_populates="models", lazy="selectin")
    workspaces: Mapped[list["Workspace"]] = relationship(
        secondary=workspace_models,
        back_populates="models",
        lazy="selectin",
        order_by="Workspace.id",
    )


class Workspace(Base):
    __tablename__ = "workspaces"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    # The routing prefix: ``/{slug}/v1/...``. The default workspace uses "".
    slug: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    # Workspace switch. A disabled workspace keeps its keys, routes and
    # enablement but the proxy refuses calls routed to it.
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    budget: Mapped[float] = mapped_column(Float, default=0.0)
    spend_month: Mapped[float] = mapped_column(Float, default=0.0)
    requests_24h: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    providers: Mapped[list["Provider"]] = relationship(
        secondary=workspace_providers,
        back_populates="workspaces",
        lazy="selectin",
        order_by="Provider.id",
    )
    models: Mapped[list["Model"]] = relationship(
        secondary=workspace_models,
        back_populates="workspaces",
        lazy="selectin",
        order_by="Model.id",
    )
    routes: Mapped[list["SmartRoute"]] = relationship(
        back_populates="workspace",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="SmartRoute.name",
    )


class APIKey(Base):
    """A client credential that pins proxy traffic to one workspace.

    Only a SHA-256 of the secret is stored, so a database leak does not hand
    out working keys and the plaintext is shown exactly once, on creation.
    ``key_masked`` is what the UI lists (``apk_1a2b…9z8y``).

    Deliberately no ORM relationship to ``Workspace``: the proxy loads a
    workspace on every call, and an eager ``keys`` collection would be read
    there for nothing. The foreign key cascades instead, so deleting a
    workspace still revokes its keys.
    """

    __tablename__ = "api_keys"

    id: Mapped[str] = mapped_column(
        String(32), primary_key=True, default=lambda: uuid.uuid4().hex
    )
    workspace_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workspaces.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(64))
    # sha256 hex of the full secret; unique so a duplicate can never resolve
    # to two workspaces.
    key_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    key_masked: Mapped[str] = mapped_column(String(64), default="")
    requests_24h: Mapped[int] = mapped_column(Integer, default=0)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class SmartRoute(Base):
    """A named chain of models that the proxy resolves for a workspace.

    Clients send the route ``name`` as their model. ``targets`` is ordered:
    the first one that answers wins, so the same row covers failover and
    load balancing. ``rules`` narrows the chain per request (capabilities and
    context), and ``cooldown_seconds`` parks a target that just failed.

    Targets and rules are JSON so the schema stays dialect-neutral; there is
    deliberately no foreign key, because a target list is data, not a row.
    """

    __tablename__ = "routes"
    __table_args__ = (
        UniqueConstraint("workspace_id", "name", name="uq_routes_workspace_name"),
    )

    id: Mapped[str] = mapped_column(
        String(32), primary_key=True, default=lambda: uuid.uuid4().hex
    )
    name: Mapped[str] = mapped_column(String(64))
    workspace_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workspaces.id", ondelete="CASCADE"), index=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    strategy: Mapped[str] = mapped_column(String(16), default="failover")
    targets: Mapped[list[str]] = mapped_column(JSON, default=list)
    rules: Mapped[dict] = mapped_column(JSON, default=dict)
    cooldown_seconds: Mapped[int] = mapped_column(Integer, default=60)
    requests_24h: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    workspace: Mapped["Workspace"] = relationship(
        back_populates="routes", lazy="selectin"
    )


class RequestLog(Base):
    __tablename__ = "request_logs"

    id: Mapped[str] = mapped_column(
        String(32), primary_key=True, default=lambda: uuid.uuid4().hex
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    model: Mapped[str] = mapped_column(String(128), index=True)
    provider_id: Mapped[str] = mapped_column(String(64), index=True)
    workspace_id: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[int] = mapped_column(Integer)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    # Delay until the first generated token. 0 means "not observable" (for
    # example a non-streaming upstream response).
    first_token_ms: Mapped[int] = mapped_column(Integer, default=0)
    tokens: Mapped[int] = mapped_column(Integer, default=0)
    # Completion tokens per second over the generation window.
    tokens_per_sec: Mapped[float] = mapped_column(Float, default=0.0)
    cost: Mapped[float] = mapped_column(Float, default=0.0)


class UsageDaily(Base):
    """One rollup row per UTC day, fed by the proxy."""

    __tablename__ = "usage_daily"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    requests: Mapped[int] = mapped_column(Integer, default=0)
    tokens: Mapped[int] = mapped_column(Integer, default=0)
    spend: Mapped[float] = mapped_column(Float, default=0.0)
    latency_sum: Mapped[int] = mapped_column(Integer, default=0)
    latency_count: Mapped[int] = mapped_column(Integer, default=0)
    first_token_sum: Mapped[int] = mapped_column(Integer, default=0)
    first_token_count: Mapped[int] = mapped_column(Integer, default=0)
    tokens_per_sec_sum: Mapped[float] = mapped_column(Float, default=0.0)
    tokens_per_sec_count: Mapped[int] = mapped_column(Integer, default=0)
