"""competition cover image

Revision ID: 4428258bad4b
Revises: 6b3398819d6b
Create Date: 2026-12-03 01:12:45.203755
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "4428258bad4b"
down_revision: str | None = "6b3398819d6b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("competitions", sa.Column("image_url", sa.String(length=600), nullable=True))
    op.add_column("competitions", sa.Column("image_alt", sa.String(length=300), nullable=True))
    op.add_column("competitions", sa.Column("image_source_url", sa.String(length=1000), nullable=True))
    op.add_column("competitions", sa.Column("image_origin", sa.String(length=16), nullable=True))
    op.add_column("competitions", sa.Column("image_rights", sa.String(length=24), nullable=True))
    op.add_column("competitions", sa.Column("image_updated_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        op.f("ck_competitions_image_origin_valid"),
        "competitions",
        "image_origin IN ('organizer', 'moderator', 'source')",
    )
    op.create_check_constraint(
        op.f("ck_competitions_image_rights_valid"),
        "competitions",
        "image_rights IN ('organizer_provided', 'permission_granted', 'unreviewed', 'rejected')",
    )
    # Data fix: learning a first value for a field that was unknown was recorded as a significant change
    # ("Đổi hình thức thi: unknown → hybrid") and shown under recent changes. It is not news; demote it.
    op.execute(
        "UPDATE competition_changes SET is_significant = false "
        "WHERE old_value IS NULL OR old_value IN ('\"unknown\"'::jsonb, '[]'::jsonb, 'null'::jsonb)"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_competitions_image_rights_valid"), "competitions", type_="check")
    op.drop_constraint(op.f("ck_competitions_image_origin_valid"), "competitions", type_="check")
    op.drop_column("competitions", "image_updated_at")
    op.drop_column("competitions", "image_rights")
    op.drop_column("competitions", "image_origin")
    op.drop_column("competitions", "image_source_url")
    op.drop_column("competitions", "image_alt")
    op.drop_column("competitions", "image_url")
