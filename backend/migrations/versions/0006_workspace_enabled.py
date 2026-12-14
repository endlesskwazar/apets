"""workspace enabled switch

A workspace can be switched off without deleting it: keys, routes and catalog
enablement stay, but the proxy refuses calls routed to it. Existing rows are
backfilled as enabled, so an upgrade changes no behaviour.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-13 16:30:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0006'
down_revision: Union[str, None] = '0005'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Server default backfills workspaces that existed before the switch; the
    # API writes the value explicitly afterwards.
    op.add_column(
        'workspaces',
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column('workspaces', 'enabled')
