"""model cached input price

Prompt caching has its own per-token price at most upstreams (DeepInfra:
``metadata.pricing.cache_read_tokens``, OpenRouter: ``pricing.input_cache_read``).
Store it next to the input/output prices so the catalog can show what a cache
read costs. ``0`` means the upstream publishes no cached price.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-13 11:55:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0004'
down_revision: Union[str, None] = '0003'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Server default backfills models that existed before cached prices were
    # tracked; the API keeps writing the value explicitly afterwards.
    op.add_column(
        'models',
        sa.Column('cached_price', sa.Float(), nullable=False, server_default='0'),
    )


def downgrade() -> None:
    op.drop_column('models', 'cached_price')
