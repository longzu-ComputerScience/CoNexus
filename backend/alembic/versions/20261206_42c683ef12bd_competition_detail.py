"""Source-backed overview, applicant-specific forms and round instructions."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "42c683ef12bd"
down_revision = "2b125920d66d"
branch_labels = depends_on = None


def upgrade() -> None:
    op.add_column("competitions", sa.Column("overview", sa.Text()))
    op.add_column("competitions", sa.Column("entry_forms", JSONB()))
    op.add_column("competition_rounds", sa.Column("instructions", sa.Text()))


def downgrade() -> None:
    op.drop_column("competition_rounds", "instructions")
    op.drop_column("competitions", "entry_forms")
    op.drop_column("competitions", "overview")
