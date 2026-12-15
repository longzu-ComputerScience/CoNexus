"""Admin pins for Discover's featured competitions."""

import sqlalchemy as sa

from alembic import op

revision = "9d4f2b7e1c3a"
down_revision = "83e0b4c11e5a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Nullable columns with no default: existing rows stay unpinned and the table is not rewritten.
    op.add_column("competitions", sa.Column("pinned_at", sa.DateTime(timezone=True)))
    op.add_column(
        "competitions",
        sa.Column("pinned_by_user_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="SET NULL")),
    )
    op.create_index(
        "ix_competitions_pinned", "competitions", ["pinned_at"], postgresql_where=sa.text("pinned_at IS NOT NULL")
    )


def downgrade() -> None:
    op.drop_index("ix_competitions_pinned", table_name="competitions")
    op.drop_column("competitions", "pinned_by_user_id")
    op.drop_column("competitions", "pinned_at")
