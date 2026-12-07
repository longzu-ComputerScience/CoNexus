"""Per-round details from the semantic reading and a structured prize breakdown."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "c51e0d7a9b23"
down_revision = "a8357c18e421"
branch_labels = depends_on = None


def upgrade() -> None:
    op.add_column("competition_rounds", sa.Column("deliverables", sa.Text()))
    op.add_column("competition_rounds", sa.Column("resources", JSONB()))
    op.add_column("competition_rounds", sa.Column("schedule_status", sa.String(12)))
    op.add_column("competition_rounds", sa.Column("time_text", sa.String(40)))
    op.add_column("competitions", sa.Column("prize_breakdown", JSONB()))


def downgrade() -> None:
    op.drop_column("competitions", "prize_breakdown")
    for col in ("time_text", "schedule_status", "resources", "deliverables"):
        op.drop_column("competition_rounds", col)
