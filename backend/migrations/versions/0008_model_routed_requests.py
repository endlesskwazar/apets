"""routed request counter per model

A model can be reached directly or as a target of a smart route. Both are
already counted in ``models.requests_24h``; ``routed_requests_24h`` keeps the
routed share so the UI can show usage on the model and mark it as coming from
smart routing. Existing rows start at ``0``: past routed traffic cannot be
reconstructed from the counters.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-13 19:30:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0008'
down_revision: Union[str, None] = '0007'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'models',
        sa.Column(
            'routed_requests_24h', sa.Integer(), nullable=False, server_default='0'
        ),
    )


def downgrade() -> None:
    op.drop_column('models', 'routed_requests_24h')
