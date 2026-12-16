"""Keep a document per edition when a publisher reuses a URL.

Revision ID: 6ce1af23b82d
Revises: c8f2a4e6b1d3
"""

import sqlalchemy as sa

from alembic import op

revision = "6ce1af23b82d"
down_revision = "c8f2a4e6b1d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("source_documents", sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index(
        "uq_source_documents_current_url",
        "source_documents",
        ["url"],
        unique=True,
        postgresql_where=sa.text("superseded_at IS NULL"),
    )
    op.drop_constraint("uq_source_documents_url", "source_documents", type_="unique")


def downgrade() -> None:
    # A reused URL cannot fit the old schema. Never delete or relabel historical evidence on rollback.
    if op.get_bind().scalar(sa.text("SELECT 1 FROM source_documents GROUP BY url HAVING count(*) > 1 LIMIT 1")):
        raise RuntimeError("Cannot downgrade after URL reuse. Preserve the versioned documents and restore a backup.")
    op.create_unique_constraint("uq_source_documents_url", "source_documents", ["url"])
    op.drop_index("uq_source_documents_current_url", table_name="source_documents")
    op.drop_column("source_documents", "superseded_at")
