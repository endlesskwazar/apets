"""cached prompt tokens per request

Providers bill prompt tokens that were a cache hit at a different (much lower)
rate than fresh input. ``cached_tokens`` is the part of the prompt the upstream
reported as cached, so a row's cost can be explained after the fact: the proxy
charges ``prompt - cached`` at the input price and ``cached`` at the model's
cached price. Existing rows start at ``0`` — past calls did not record the
split, and they were billed at the full input price.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-13 19:55:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0009'
down_revision: Union[str, None] = '0008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Server default backfills existing rows; the proxy always writes a value.
    op.add_column(
        'request_logs',
        sa.Column('cached_tokens', sa.Integer(), nullable=False, server_default='0'),
    )


def downgrade() -> None:
    op.drop_column('request_logs', 'cached_tokens')
