"""Topics a competition lists (tracks, fields, categories; read by rules with provenance in competition_field_values)
and the topic a team works on (shared team data, set by its owner). Both nullable: null means none listed / chosen.

Revision ID: a7d3e9f1c5b2
Revises: f2b8c4d6e1a3
Create Date: 2026-12-10
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "a7d3e9f1c5b2"
down_revision = "f2b8c4d6e1a3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("competitions", sa.Column("topics", postgresql.JSONB(none_as_null=True), nullable=True))
    op.add_column("teams", sa.Column("topic", postgresql.JSONB(none_as_null=True), nullable=True))


def downgrade() -> None:
    op.drop_column("teams", "topic")
    op.drop_column("competitions", "topics")
