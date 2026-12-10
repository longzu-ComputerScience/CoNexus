"""Session realms: the site ("user") and the admin portal ("staff") sign in separately on the same accounts. Existing
sessions were all started on the site's login, so they become "user" sessions; staff sign in again at /admin/login.

Revision ID: b4e1c7a9d2f6
Revises: a7d3e9f1c5b2
Create Date: 2026-12-11
"""

import sqlalchemy as sa
from alembic import op

revision = "b4e1c7a9d2f6"
down_revision = "a7d3e9f1c5b2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("user_sessions", sa.Column("realm", sa.String(8), server_default="user", nullable=False))
    op.create_check_constraint("realm_valid", "user_sessions", "realm IN ('user', 'staff')")


def downgrade() -> None:
    # A staff session must not turn into a site session.
    op.execute("DELETE FROM user_sessions WHERE realm = 'staff'")
    op.drop_constraint("realm_valid", "user_sessions", type_="check")
    op.drop_column("user_sessions", "realm")
