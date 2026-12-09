"""Preserve curated details and distinguish round dates from submission deadlines."""

import sqlalchemy as sa

from alembic import op

revision = "a8357c18e421"
down_revision = "42c683ef12bd"
branch_labels = depends_on = None


def upgrade() -> None:
    op.add_column("competition_rounds", sa.Column("kind", sa.String(20), server_default="round", nullable=False))
    op.add_column("competition_rounds", sa.Column("resource_url", sa.String(600)))
    for flag in ("eligibility_edited", "rounds_edited"):
        op.add_column("competitions", sa.Column(flag, sa.Boolean(), server_default=sa.false(), nullable=False))
    op.execute("""UPDATE competitions SET eligibility_edited = true, rounds_edited = true
                  WHERE data_origin = 'organizer'""")
    op.execute("""WITH edits AS (
                    SELECT target_id, bool_or((data->'fields') ? 'eligibility_rules') AS eligibility,
                           bool_or((data->'fields') ? 'rounds') AS rounds
                    FROM audit_events WHERE target_type = 'competition'
                    AND action IN ('competition.organizer_edit', 'competition.edited') GROUP BY target_id
                  )
                  UPDATE competitions c SET
                    eligibility_edited = c.eligibility_edited OR coalesce(e.eligibility, false),
                    rounds_edited = c.rounds_edited OR coalesce(e.rounds, false)
                  FROM edits e WHERE e.target_id = c.id::text AND (e.eligibility OR e.rounds)""")


def downgrade() -> None:
    op.drop_column("competitions", "eligibility_edited")
    op.drop_column("competitions", "rounds_edited")
    op.drop_column("competition_rounds", "resource_url")
    op.drop_column("competition_rounds", "kind")
