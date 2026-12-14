"""Async engine, session factory and the per-request session decorator.

Everything here is dialect-neutral on purpose. Swapping PostgreSQL for SQLite
is a ``DATABASE_URL`` change, not a code change.
"""

from __future__ import annotations

import asyncio
import functools
from collections.abc import Callable
from pathlib import Path
from typing import Any

from alembic import command
from alembic.config import Config
from sqlalchemy import event, inspect, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from starlette.requests import Request
from starlette.responses import Response

from .config import DATABASE_URL

_engine_options: dict[str, Any] = {"pool_pre_ping": True}
if DATABASE_URL.startswith("sqlite"):
    # SQLite is single-writer; a longer timeout avoids "database is locked"
    # when the dev server handles a few concurrent requests.
    _engine_options["connect_args"] = {"timeout": 30}

engine = create_async_engine(DATABASE_URL, **_engine_options)

if DATABASE_URL.startswith("sqlite"):

    @event.listens_for(engine.sync_engine, "connect")
    def _sqlite_pragmas(dbapi_connection: Any, _record: Any) -> None:
        # SQLite ignores foreign keys unless asked; without this, ON DELETE
        # CASCADE silently does nothing and the two backends diverge.
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()


SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


def _alembic_config() -> Config:
    root = Path(__file__).resolve().parent.parent
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "migrations"))
    return config


async def run_migrations() -> None:
    """Bring the schema to ``head``.

    A database created by the pre-Alembic ``create_all`` bootstrap has no
    ``alembic_version`` row. Its schema is the baseline revision, so it is
    stamped rather than having the tables created a second time.
    """
    config = _alembic_config()

    async with engine.connect() as connection:
        has_schema, has_version = await connection.run_sync(_migration_state)

    if has_schema and not has_version:
        await asyncio.to_thread(command.stamp, config, "head")
    await asyncio.to_thread(command.upgrade, config, "head")


def _migration_state(connection: Any) -> tuple[bool, bool]:
    inspector = inspect(connection)
    has_schema = inspector.has_table("providers")
    has_version = False
    if inspector.has_table("alembic_version"):
        row = connection.execute(text("SELECT version_num FROM alembic_version")).first()
        has_version = row is not None and row[0] is not None
    return has_schema, has_version


def db_endpoint(handler: Callable[[Request], Any]) -> Callable[[Request], Any]:
    """Run a handler with a session in ``request.state.db``.

    The session is committed only when the handler returns normally, and
    rolled back on any exception, so a raised APIError never leaves a partial
    write behind. Handlers that stream a response (the proxy) manage their own
    sessions instead.
    """

    @functools.wraps(handler)
    async def wrapper(request: Request) -> Response:
        async with SessionLocal() as session:
            request.state.db = session
            try:
                response = await handler(request)
            except BaseException:
                await session.rollback()
                raise
            await session.commit()
            return response

    return wrapper
