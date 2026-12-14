"""model capabilities

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-13 10:05:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0002'
down_revision: Union[str, None] = '0001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # JSON keeps this dialect-neutral; the server default backfills rows that
    # existed before capabilities were tracked.
    op.add_column(
        'models',
        sa.Column('capabilities', sa.JSON(), nullable=False, server_default='[]'),
    )


def downgrade() -> None:
    op.drop_column('models', 'capabilities')
