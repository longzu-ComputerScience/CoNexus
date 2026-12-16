"""Track live source checks, Retry-After deadlines and held change notifications."""

import sqlalchemy as sa

from alembic import op

revision = "83e0b4c11e5a"
down_revision = "6ce1af23b82d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "source_sync_runs",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("source_id", sa.UUID(), sa.ForeignKey("sources.id", ondelete="CASCADE"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("live", sa.Boolean(), nullable=False),
        sa.Column("http_status", sa.SmallInteger()),
        *(sa.Column(k, sa.Integer(), nullable=False) for k in ("entries", "new_urls", "queued", "prefiltered")),
        sa.Column("error", sa.String(300)),
    )
    op.create_index("ix_sync_source_time", "source_sync_runs", ["source_id", "started_at"])
    op.create_table(
        "fetch_cooldowns",
        sa.Column("host", sa.String(255), primary_key=True),
        sa.Column("retry_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.add_column("competition_changes", sa.Column("notification_review", sa.String(12)))


def downgrade() -> None:
    op.drop_column("competition_changes", "notification_review")
    op.drop_table("fetch_cooldowns")
    op.drop_table("source_sync_runs")
