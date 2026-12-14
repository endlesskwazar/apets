"""First-run bootstrap.

Only structural defaults live here. Providers, models, workspaces, routes and
API keys are created by the user through the API — there is no demo catalog.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import Workspace


async def ensure_default_workspace(db: AsyncSession) -> bool:
    """Create the fallback workspace once, if no default exists.

    The proxy serves this workspace at the root (``/v1``), falls back to it when
    no URL prefix or key selects one, and the API refuses to delete a workspace
    flagged ``is_default``. Returns ``True`` when the row was created.
    """
    existing = await db.scalar(select(Workspace).where(Workspace.is_default.is_(True)))
    if existing is not None:
        return False

    db.add(
        Workspace(
            id="default",
            name="Default",
            slug="",
            is_default=True,
            enabled=True,
            budget=0.0,
            providers=[],
            models=[],
            routes=[],
        )
    )
    await db.commit()
    return True
