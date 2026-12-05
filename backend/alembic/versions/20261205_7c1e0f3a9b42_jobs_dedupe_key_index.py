"""index job dedupe keys in every status (periodic jobs run once per period)

Revision ID: 7c1e0f3a9b42
Revises: 2ddf13d09304
Create Date: 2026-12-05 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "7c1e0f3a9b42"
down_revision: str | None = "2ddf13d09304"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index("ix_jobs_dedupe_key", "jobs", ["dedupe_key"], postgresql_where=sa.text("dedupe_key IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("ix_jobs_dedupe_key", table_name="jobs", postgresql_where=sa.text("dedupe_key IS NOT NULL"))
