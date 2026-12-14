"""Runtime settings, read once from the environment.

The only thing that ties the app to a database is ``DATABASE_URL``. It is
normalised to the async driver for whichever backend is selected, so the exact
same models and queries run on PostgreSQL and SQLite:

    postgresql://user:pass@host/db   -> postgresql+asyncpg://...
    postgres://user:pass@host/db     -> postgresql+asyncpg://...
    sqlite:///./apets.db             -> sqlite+aiosqlite:///./apets.db

With no ``DATABASE_URL`` at all it falls back to a local SQLite file, which is
handy for tests and for running the app outside compose.
"""

from __future__ import annotations

import os

DEFAULT_DATABASE_URL = "sqlite+aiosqlite:///./apets.db"


def _normalise(raw: str) -> str:
    raw = raw.strip()
    if not raw:
        return DEFAULT_DATABASE_URL
    if raw.startswith("postgres://"):
        return "postgresql+asyncpg://" + raw[len("postgres://") :]
    if raw.startswith("postgresql://"):
        return "postgresql+asyncpg://" + raw[len("postgresql://") :]
    if raw.startswith("sqlite://") and not raw.startswith("sqlite+aiosqlite://"):
        return "sqlite+aiosqlite://" + raw[len("sqlite://") :]
    return raw


DATABASE_URL = _normalise(os.environ.get("DATABASE_URL", ""))

# Run ``alembic upgrade head`` on startup. Disable in production where
# migrations are a separate deploy step (and where several workers may boot
# at once).
AUTO_MIGRATE = os.environ.get("APETS_AUTO_MIGRATE", "1").strip().lower() not in {
    "0",
    "false",
    "no",
    "off",
}
