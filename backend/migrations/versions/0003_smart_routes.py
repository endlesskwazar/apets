"""aliases become smart routes

A route is a named, ordered chain of models with rules and a cooldown instead
of the single ``target`` an alias had. The table is recreated rather than
altered: SQLite refuses to drop an indexed/FK column in place, and a
create/copy/drop works identically on both backends.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-13 10:40:00.000000

"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0003'
down_revision: Union[str, None] = '0002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'routes',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('name', sa.String(length=64), nullable=False),
        sa.Column('workspace_id', sa.String(length=64), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('strategy', sa.String(length=16), nullable=False),
        sa.Column('targets', sa.JSON(), nullable=False),
        sa.Column('rules', sa.JSON(), nullable=False),
        sa.Column('cooldown_seconds', sa.Integer(), nullable=False),
        sa.Column('requests_24h', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'name', name='uq_routes_workspace_name'),
    )
    op.create_index('ix_routes_workspace_id', 'routes', ['workspace_id'])

    bind = op.get_bind()
    metadata = sa.MetaData()
    old = sa.Table('aliases', metadata, autoload_with=bind)
    new = sa.Table('routes', metadata, autoload_with=bind)
    for row in bind.execute(sa.select(old)).mappings():
        bind.execute(
            new.insert().values(
                id=row['id'],
                name=row['name'],
                workspace_id=row['workspace_id'],
                enabled=row['enabled'],
                strategy='failover',
                targets=[row['target']],
                rules={},
                cooldown_seconds=60,
                requests_24h=row['requests_24h'],
                created_at=row['created_at'],
            )
        )

    op.drop_table('aliases')


def downgrade() -> None:
    op.create_table(
        'aliases',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('name', sa.String(length=64), nullable=False),
        sa.Column('target', sa.String(length=128), nullable=False),
        sa.Column('workspace_id', sa.String(length=64), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('requests_24h', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['target'], ['models.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', 'name', name='uq_aliases_workspace_name'),
    )
    op.create_index('ix_aliases_workspace_id', 'aliases', ['workspace_id'])
    op.create_index('ix_aliases_target', 'aliases', ['target'])

    bind = op.get_bind()
    metadata = sa.MetaData()
    old = sa.Table('routes', metadata, autoload_with=bind)
    new = sa.Table('aliases', metadata, autoload_with=bind)
    for row in bind.execute(sa.select(old)).mappings():
        targets = list(row['targets'] or [])
        if not targets:
            continue
        bind.execute(
            new.insert().values(
                id=row['id'],
                name=row['name'],
                target=targets[0],
                workspace_id=row['workspace_id'],
                enabled=row['enabled'],
                requests_24h=row['requests_24h'],
                created_at=row['created_at'],
            )
        )

    op.drop_index('ix_routes_workspace_id', table_name='routes')
    op.drop_table('routes')
