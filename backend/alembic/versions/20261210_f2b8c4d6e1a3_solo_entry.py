"""Individual entry beside a team range: "cá nhân hoặc nhóm 3–5 người" allows 1, 3, 4 or 5 people, which a min/max
pair cannot say. Null means the source said nothing beyond the range.

Revision ID: f2b8c4d6e1a3
Revises: e5a1c7d3b9f2
Create Date: 2026-12-10
"""

import sqlalchemy as sa
from alembic import op

revision = "f2b8c4d6e1a3"
down_revision = "e5a1c7d3b9f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("competitions", sa.Column("solo_allowed", sa.Boolean(), nullable=True))


def downgrade() -> None:
    op.drop_column("competitions", "solo_allowed")
