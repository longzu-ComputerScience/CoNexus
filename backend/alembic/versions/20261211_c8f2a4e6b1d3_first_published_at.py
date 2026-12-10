"""When a competition first became public, for the "Mới" tag and for listing new competitions first.

Backfilled only from recorded evidence: the first document.process job that reported the competition public, or a
moderator's recorded state change, whichever is earlier. Only for competitions created after the oldest job still
kept, so the record covers their whole life; otherwise the first publication may predate the evidence and the column
stays empty (never shown as new), rather than marking an old competition new.

Revision ID: c8f2a4e6b1d3
Revises: b4e1c7a9d2f6
Create Date: 2026-12-11
"""

import sqlalchemy as sa
from alembic import op

revision = "c8f2a4e6b1d3"
down_revision = "b4e1c7a9d2f6"
branch_labels = None
depends_on = None

UUID_RE = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"


def upgrade() -> None:
    op.add_column("competitions", sa.Column("first_published_at", sa.DateTime(timezone=True), nullable=True))
    op.execute(
        sa.text(
            """
            WITH history AS (SELECT min(created_at) AS since FROM jobs),
            evidence AS (
                SELECT (result->>'competition_id')::uuid AS cid, min(finished_at) AS t
                FROM jobs
                WHERE kind = 'document.process' AND status = 'succeeded'
                  AND result->>'publication' IN ('published', 'disputed')
                  AND result->>'competition_id' ~ :uuid_re
                GROUP BY 1
                UNION ALL
                SELECT target_id::uuid, min(created_at)
                FROM audit_events
                WHERE action = 'competition.state_changed' AND target_type = 'competition'
                  AND data->'after'->>'publication_state' IN ('published', 'disputed')
                  AND target_id ~ :uuid_re
                GROUP BY 1
            )
            UPDATE competitions c
            SET first_published_at = e.t
            FROM (SELECT cid, min(t) AS t FROM evidence WHERE t IS NOT NULL GROUP BY cid) e, history h
            WHERE e.cid = c.id AND h.since IS NOT NULL AND c.created_at >= h.since
            """
        ).bindparams(uuid_re=UUID_RE)
    )


def downgrade() -> None:
    op.drop_column("competitions", "first_published_at")
