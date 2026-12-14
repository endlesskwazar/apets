"""Starlette app: shared HTTP client, database bootstrap, routes."""

from __future__ import annotations

import asyncio
import contextlib
import logging

import httpx
from pydantic import ValidationError
from sqlalchemy import text
from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .api import routes as api_routes
from .bootstrap import ensure_default_workspace
from .config import AUTO_MIGRATE
from .db import SessionLocal, engine, run_migrations
from .errors import http_error_handler, validation_error_handler
from .proxy import proxy

logger = logging.getLogger("apets")

TIMEOUT = httpx.Timeout(connect=10.0, read=600.0, write=60.0, pool=10.0)
LIMITS = httpx.Limits(max_connections=200, max_keepalive_connections=50, keepalive_expiry=300.0)

DB_STARTUP_ATTEMPTS = 20
DB_STARTUP_DELAY = 1.5


async def _prepare_database() -> None:
    """Migrate and bootstrap, tolerating a database that is still starting."""
    for attempt in range(1, DB_STARTUP_ATTEMPTS + 1):
        try:
            if AUTO_MIGRATE:
                await run_migrations()
            async with SessionLocal() as session:
                if await ensure_default_workspace(session):
                    logger.info("created the default workspace")
            return
        except Exception as exc:  # noqa: BLE001 - retried, then re-raised
            if attempt == DB_STARTUP_ATTEMPTS:
                raise
            logger.warning(
                "database not ready (attempt %s/%s): %s",
                attempt,
                DB_STARTUP_ATTEMPTS,
                exc,
            )
            await asyncio.sleep(DB_STARTUP_DELAY)


@contextlib.asynccontextmanager
async def lifespan(app: Starlette):
    # One pool for the whole worker. Never build a client per request.
    app.state.client = httpx.AsyncClient(
        http2=True,
        timeout=TIMEOUT,
        limits=LIMITS,
        follow_redirects=False,
    )
    try:
        await _prepare_database()
        yield
    finally:
        await app.state.client.aclose()


async def health(request: Request) -> Response:
    try:
        async with SessionLocal() as session:
            await session.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001 - reported, not raised
        return JSONResponse(
            {"ok": False, "database": engine.dialect.name, "error": str(exc)},
            status_code=503,
        )
    return JSONResponse({"ok": True, "database": engine.dialect.name})


routes = [
    Route("/api/health", health),
    *api_routes,
    # OpenAI-style proxy: the default workspace at /v1, named workspaces at
    # /{slug}/v1, with the provider resolved from the body's model.
    Route(
        "/v1/{path:path}",
        proxy,
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    ),
    Route(
        "/{slug}/v1/{path:path}",
        proxy,
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    ),
]

middleware = [
    Middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["*"],
        allow_headers=["*"],
    ),
]

app = Starlette(
    routes=routes,
    middleware=middleware,
    lifespan=lifespan,
    exception_handlers={
        HTTPException: http_error_handler,
        ValidationError: validation_error_handler,
    },
)
