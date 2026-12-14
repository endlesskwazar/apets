"""time to first token and throughput

Streaming responses can be timed from the first generated token rather than
from the end of the whole response. ``first_token_ms`` is that delay, and
``tokens_per_sec`` is the completion rate over the generation window. Both are
``0`` when the provider did not give us enough signal (for example a
non-streaming response, where generation time is not observable).

UsageDaily keeps the sums and counts needed to report a daily average, so the
dashboard does not have to scan ``request_logs`` on every read.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-13 18:40:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0007'
down_revision: Union[str, None] = '0006'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Server defaults backfill existing rows; the proxy always writes values.
    op.add_column(
        'request_logs',
        sa.Column('first_token_ms', sa.Integer(), nullable=False, server_default='0'),
    )
    op.add_column(
        'request_logs',
        sa.Column('tokens_per_sec', sa.Float(), nullable=False, server_default='0'),
    )
    op.add_column(
        'usage_daily',
        sa.Column('first_token_sum', sa.Integer(), nullable=False, server_default='0'),
    )
    op.add_column(
        'usage_daily',
        sa.Column('first_token_count', sa.Integer(), nullable=False, server_default='0'),
    )
    op.add_column(
        'usage_daily',
        sa.Column('tokens_per_sec_sum', sa.Float(), nullable=False, server_default='0'),
    )
    op.add_column(
        'usage_daily',
        sa.Column('tokens_per_sec_count', sa.Integer(), nullable=False, server_default='0'),
    )


def downgrade() -> None:
    op.drop_column('usage_daily', 'tokens_per_sec_count')
    op.drop_column('usage_daily', 'tokens_per_sec_sum')
    op.drop_column('usage_daily', 'first_token_count')
    op.drop_column('usage_daily', 'first_token_sum')
    op.drop_column('request_logs', 'tokens_per_sec')
    op.drop_column('request_logs', 'first_token_ms')
