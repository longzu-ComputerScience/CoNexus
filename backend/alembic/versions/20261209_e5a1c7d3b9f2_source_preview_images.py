"""Source previews: the image a competition's own source page publishes for link previews, shown as a preview

Revision ID: e5a1c7d3b9f2
Revises: d7e1f3a9c2b4
Create Date: 2026-12-09
"""

from alembic import op

revision = "e5a1c7d3b9f2"
down_revision = "d7e1f3a9c2b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint(op.f("ck_competitions_image_rights_valid"), "competitions", type_="check")
    op.create_check_constraint(
        op.f("ck_competitions_image_rights_valid"),
        "competitions",
        "image_rights IN ('organizer_provided', 'permission_granted', 'source_preview', 'unreviewed', 'rejected')",
    )
    op.drop_constraint(op.f("ck_sources_image_policy_valid"), "sources", type_="check")
    op.create_check_constraint(
        op.f("ck_sources_image_policy_valid"), "sources", "image_policy IN ('none', 'reuse_granted', 'no_preview')"
    )


def downgrade() -> None:
    # Previews go back to being candidates; a source that refused previews goes back to no recorded policy.
    op.execute(
        "UPDATE competitions SET image_rights = 'unreviewed', image_rights_basis = NULL "
        "WHERE image_rights = 'source_preview'"
    )
    op.execute("UPDATE sources SET image_policy = 'none' WHERE image_policy = 'no_preview'")
    op.drop_constraint(op.f("ck_sources_image_policy_valid"), "sources", type_="check")
    op.create_check_constraint(
        op.f("ck_sources_image_policy_valid"), "sources", "image_policy IN ('none', 'reuse_granted')"
    )
    op.drop_constraint(op.f("ck_competitions_image_rights_valid"), "competitions", type_="check")
    op.create_check_constraint(
        op.f("ck_competitions_image_rights_valid"),
        "competitions",
        "image_rights IN ('organizer_provided', 'permission_granted', 'unreviewed', 'rejected')",
    )
