"""initial schema

Revision ID: 2231851c22c3
Revises:
Create Date: 2026-11-29 22:45:00.883542
"""

from collections.abc import Sequence

import sqlalchemy as sa
import pgvector.sqlalchemy
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "2231851c22c3"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for ext in ("citext", "vector", "pg_trgm", "unaccent"):
        op.execute(f"CREATE EXTENSION IF NOT EXISTS {ext}")
    op.create_table(
        "email_outbox",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("to_address", sa.String(length=320), nullable=False),
        sa.Column("subject", sa.String(length=200), nullable=False),
        sa.Column("body_text", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_email_outbox")),
    )
    op.create_table(
        "institutions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("short_name", sa.String(length=40), nullable=True),
        sa.Column("aliases", postgresql.ARRAY(sa.String(length=120)), nullable=False),
        sa.Column("student_email_domains", postgresql.ARRAY(sa.String(length=120)), nullable=False),
        sa.Column("city", sa.String(length=80), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_institutions")),
        sa.UniqueConstraint("name", name=op.f("uq_institutions_name")),
    )
    op.create_table(
        "jobs",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=48), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("priority", sa.SmallInteger(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("max_attempts", sa.Integer(), nullable=False),
        sa.Column("run_after", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("locked_by", sa.String(length=80), nullable=True),
        sa.Column("dedupe_key", sa.String(length=300), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("result", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'dead')", name=op.f("ck_jobs_status_valid")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_jobs")),
    )
    op.create_index("ix_jobs_claim", "jobs", ["status", "run_after", "priority"], unique=False)
    op.create_index(
        "uq_jobs_dedupe_active",
        "jobs",
        ["dedupe_key"],
        unique=True,
        postgresql_where=sa.text("status IN ('queued', 'running') AND dedupe_key IS NOT NULL"),
    )
    op.create_table(
        "organizations",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("aliases", postgresql.ARRAY(sa.String(length=200)), nullable=False),
        sa.Column("website", sa.String(length=300), nullable=True),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organizations")),
        sa.UniqueConstraint("name", name=op.f("uq_organizations_name")),
    )
    op.create_table(
        "rate_limit_buckets",
        sa.Column("key", sa.String(length=200), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("key", "window_start", name=op.f("pk_rate_limit_buckets")),
    )
    op.create_table(
        "skills",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("slug", sa.String(length=80), nullable=False),
        sa.Column("name_en", sa.String(length=120), nullable=False),
        sa.Column("name_vi", sa.String(length=120), nullable=True),
        sa.Column("domain", sa.String(length=32), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("parent_id", sa.Integer(), nullable=True),
        sa.Column("esco_uri", sa.String(length=300), nullable=True),
        sa.Column("taxonomy_version", sa.String(length=16), nullable=False),
        sa.CheckConstraint(
            "domain IN ('software', 'ai_data', 'engineering', 'design', 'business', 'finance', 'marketing', 'research', 'communication', 'science', 'management', 'other')",
            name=op.f("ck_skills_domain_valid"),
        ),
        sa.ForeignKeyConstraint(["parent_id"], ["skills.id"], name=op.f("fk_skills_parent_id_skills")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_skills")),
        sa.UniqueConstraint("slug", name=op.f("uq_skills_slug")),
    )
    op.create_table(
        "sources",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("key", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("homepage", sa.String(length=300), nullable=False),
        sa.Column("domain", sa.String(length=200), nullable=False),
        sa.Column("organization_name", sa.String(length=200), nullable=True),
        sa.Column("source_type", sa.String(length=24), nullable=False),
        sa.Column("access_method", sa.String(length=16), nullable=False),
        sa.Column("config", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("permission", sa.String(length=24), nullable=False),
        sa.Column("permission_note", sa.Text(), nullable=True),
        sa.Column("store_full_text", sa.Boolean(), nullable=False),
        sa.Column("reliability", sa.String(length=16), nullable=False),
        sa.Column("categories", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        sa.Column("crawl_delay_s", sa.Float(), nullable=False),
        sa.Column("update_interval_hours", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("consecutive_failures", sa.Integer(), nullable=False),
        sa.Column("total_documents", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "access_method IN ('rss', 'html_list', 'sitemap', 'api', 'manual')",
            name=op.f("ck_sources_access_method_valid"),
        ),
        sa.CheckConstraint(
            "permission IN ('robots_allowed', 'terms_allowed', 'permission_granted', 'manual_only', 'prohibited', 'unverified')",
            name=op.f("ck_sources_permission_valid"),
        ),
        sa.CheckConstraint(
            "reliability IN ('official', 'semi_official', 'aggregator', 'community')",
            name=op.f("ck_sources_reliability_valid"),
        ),
        sa.CheckConstraint(
            "source_type IN ('university', 'faculty', 'student_union', 'club', 'innovation_hub', 'company', 'aggregator', 'platform', 'government', 'community')",
            name=op.f("ck_sources_source_type_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('active', 'paused', 'blocked', 'disabled')", name=op.f("ck_sources_status_valid")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sources")),
        sa.UniqueConstraint("key", name=op.f("uq_sources_key")),
    )
    op.create_index(op.f("ix_sources_domain"), "sources", ["domain"], unique=False)
    op.create_table(
        "users",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("email", postgresql.CITEXT(), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("onboarded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("role IN ('student', 'organizer', 'moderator', 'admin')", name=op.f("ck_users_role_valid")),
        sa.CheckConstraint("status IN ('active', 'suspended', 'deleted')", name=op.f("ck_users_status_valid")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_users")),
        sa.UniqueConstraint("email", name=op.f("uq_users_email")),
    )
    op.create_table(
        "audit_events",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("actor_id", sa.UUID(), nullable=True),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("target_type", sa.String(length=32), nullable=False),
        sa.Column("target_id", sa.String(length=64), nullable=True),
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("ip", postgresql.INET(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["actor_id"], ["users.id"], name=op.f("fk_audit_events_actor_id_users"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit_events")),
    )
    op.create_index(op.f("ix_audit_events_actor_id"), "audit_events", ["actor_id"], unique=False)
    op.create_index("ix_audit_events_target", "audit_events", ["target_type", "target_id"], unique=False)
    op.create_table(
        "auth_tokens",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("purpose", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.LargeBinary(length=32), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "purpose IN ('verify_email', 'reset_password', 'verify_student_email')",
            name=op.f("ck_auth_tokens_purpose_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_auth_tokens_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_auth_tokens")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_auth_tokens_token_hash")),
    )
    op.create_index(op.f("ix_auth_tokens_user_id"), "auth_tokens", ["user_id"], unique=False)
    op.create_table(
        "blocks",
        sa.Column("blocker_id", sa.UUID(), nullable=False),
        sa.Column("blocked_id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("blocker_id <> blocked_id", name=op.f("ck_blocks_not_self")),
        sa.ForeignKeyConstraint(
            ["blocked_id"], ["users.id"], name=op.f("fk_blocks_blocked_id_users"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["blocker_id"], ["users.id"], name=op.f("fk_blocks_blocker_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("blocker_id", "blocked_id", name=op.f("pk_blocks")),
    )
    op.create_index(op.f("ix_blocks_blocked_id"), "blocks", ["blocked_id"], unique=False)
    op.create_table(
        "competitions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("slug", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("aliases", postgresql.ARRAY(sa.String(length=200)), nullable=False),
        sa.Column("series_key", sa.String(length=200), nullable=True),
        sa.Column("edition_year", sa.SmallInteger(), nullable=True),
        sa.Column("organization_id", sa.UUID(), nullable=True),
        sa.Column("organizer_name", sa.String(length=300), nullable=True),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("categories", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        sa.Column("disciplines", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        sa.Column("target_participants", sa.Text(), nullable=True),
        sa.Column("participation_mode", sa.String(length=16), nullable=False),
        sa.Column("venue_city", sa.String(length=80), nullable=True),
        sa.Column("venue_detail", sa.String(length=300), nullable=True),
        sa.Column("geographic_scope", sa.String(length=16), nullable=False),
        sa.Column("team_min", sa.SmallInteger(), nullable=True),
        sa.Column("team_max", sa.SmallInteger(), nullable=True),
        sa.Column("cross_university", sa.String(length=32), nullable=False),
        sa.Column("fee_vnd", sa.BigInteger(), nullable=True),
        sa.Column("fee_text", sa.String(length=300), nullable=True),
        sa.Column("registration_opens_on", sa.Date(), nullable=True),
        sa.Column("registration_deadline_on", sa.Date(), nullable=True),
        sa.Column("registration_deadline_time", sa.Time(), nullable=True),
        sa.Column("event_starts_on", sa.Date(), nullable=True),
        sa.Column("event_ends_on", sa.Date(), nullable=True),
        sa.Column("lifecycle_flag", sa.String(length=16), nullable=False),
        sa.Column("deliverables", sa.Text(), nullable=True),
        sa.Column("judging_criteria", sa.Text(), nullable=True),
        sa.Column("prize_text", sa.Text(), nullable=True),
        sa.Column("prize_total_vnd", sa.BigInteger(), nullable=True),
        sa.Column("official_url", sa.String(length=600), nullable=True),
        sa.Column("registration_url", sa.String(length=600), nullable=True),
        sa.Column("rules_url", sa.String(length=600), nullable=True),
        sa.Column("publication_state", sa.String(length=16), nullable=False),
        sa.Column("verification", sa.String(length=24), nullable=False),
        sa.Column("data_origin", sa.String(length=16), nullable=False),
        sa.Column("managed_by_user_id", sa.UUID(), nullable=True),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("search_document", postgresql.TSVECTOR(), nullable=True),
        sa.Column("embedding", pgvector.sqlalchemy.vector.VECTOR(dim=384), nullable=True),
        sa.Column("embedding_model", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "cross_university IN ('allowed', 'same_institution_only', 'unknown')",
            name=op.f("ck_competitions_cross_university_valid"),
        ),
        sa.CheckConstraint(
            "data_origin IN ('ingested', 'organizer', 'community', 'moderator')",
            name=op.f("ck_competitions_data_origin_valid"),
        ),
        sa.CheckConstraint(
            "geographic_scope IN ('city', 'regional', 'national', 'international', 'unknown')",
            name=op.f("ck_competitions_geographic_scope_valid"),
        ),
        sa.CheckConstraint(
            "lifecycle_flag IN ('none', 'cancelled', 'postponed')", name=op.f("ck_competitions_lifecycle_flag_valid")
        ),
        sa.CheckConstraint(
            "participation_mode IN ('online', 'offline', 'hybrid', 'unknown')",
            name=op.f("ck_competitions_participation_mode_valid"),
        ),
        sa.CheckConstraint(
            "publication_state IN ('draft', 'review', 'published', 'disputed', 'archived')",
            name=op.f("ck_competitions_publication_state_valid"),
        ),
        sa.CheckConstraint(
            "verification IN ('unverified', 'source_verified', 'organizer_verified')",
            name=op.f("ck_competitions_verification_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["managed_by_user_id"],
            ["users.id"],
            name=op.f("fk_competitions_managed_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"], ["organizations.id"], name=op.f("fk_competitions_organization_id_organizations")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_competitions")),
        sa.UniqueConstraint("slug", name=op.f("uq_competitions_slug")),
    )
    op.create_index("ix_competitions_deadline", "competitions", ["registration_deadline_on"], unique=False)
    op.create_index("ix_competitions_search", "competitions", ["search_document"], unique=False, postgresql_using="gin")
    op.create_index("ix_competitions_series", "competitions", ["series_key", "edition_year"], unique=False)
    op.create_table(
        "connected_accounts",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("external_id", sa.String(length=64), nullable=False),
        sa.Column("login", sa.String(length=100), nullable=False),
        sa.Column("verification_method", sa.String(length=32), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("access_token_encrypted", sa.LargeBinary(), nullable=True),
        sa.Column("scopes", postgresql.ARRAY(sa.String(length=64)), nullable=False),
        sa.Column("verification_code", sa.String(length=40), nullable=True),
        sa.Column("connected_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_connected_accounts_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_connected_accounts")),
        sa.UniqueConstraint("provider", "external_id", name="uq_connected_accounts_provider_external"),
        sa.UniqueConstraint("user_id", "provider", name="uq_connected_accounts_user_provider"),
    )
    op.create_table(
        "github_repos",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("github_id", sa.Integer(), nullable=False),
        sa.Column("full_name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("html_url", sa.String(length=300), nullable=False),
        sa.Column("is_fork", sa.Boolean(), nullable=False),
        sa.Column("is_archived", sa.Boolean(), nullable=False),
        sa.Column("is_template", sa.Boolean(), nullable=False),
        sa.Column("is_private", sa.Boolean(), nullable=False),
        sa.Column("owner_login", sa.String(length=100), nullable=False),
        sa.Column("default_branch", sa.String(length=100), nullable=True),
        sa.Column("pushed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("selected", sa.Boolean(), nullable=False),
        sa.Column("analyzed_sha", sa.String(length=64), nullable=True),
        sa.Column("analysis_status", sa.String(length=16), nullable=False),
        sa.Column("analysis_error", sa.Text(), nullable=True),
        sa.Column("analysis_summary", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("analyzed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_github_repos_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_github_repos")),
        sa.UniqueConstraint("user_id", "full_name", name="uq_github_repos_user_full_name"),
    )
    op.create_index(op.f("ix_github_repos_user_id"), "github_repos", ["user_id"], unique=False)
    op.create_table(
        "notifications",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column("link", sa.String(length=300), nullable=True),
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("dedupe_key", sa.String(length=200), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_notifications_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_notifications")),
        sa.UniqueConstraint("user_id", "dedupe_key", name="uq_notifications_user_dedupe"),
    )
    op.create_index("ix_notifications_user_unread", "notifications", ["user_id", "read_at"], unique=False)
    op.create_table(
        "profiles",
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("handle", sa.String(length=40), nullable=False),
        sa.Column("display_name", sa.String(length=80), nullable=False),
        sa.Column("institution_id", sa.UUID(), nullable=True),
        sa.Column("institution_other", sa.String(length=200), nullable=True),
        sa.Column("major", sa.String(length=120), nullable=True),
        sa.Column("disciplines", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        sa.Column("study_year", sa.SmallInteger(), nullable=True),
        sa.Column("city", sa.String(length=80), nullable=True),
        sa.Column("bio", sa.Text(), nullable=True),
        sa.Column("desired_roles", postgresql.ARRAY(sa.String(length=64)), nullable=False),
        sa.Column("goals", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        sa.Column("interest_categories", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        sa.Column("work_mode", sa.String(length=16), nullable=False),
        sa.Column("weekly_hours", sa.SmallInteger(), nullable=True),
        sa.Column("availability", sa.String(length=21), nullable=True),
        sa.Column("open_to_cross_university", sa.Boolean(), nullable=False),
        sa.Column("seeking_status", sa.String(length=16), nullable=False),
        sa.Column("visibility", sa.String(length=16), nullable=False),
        sa.Column("personalization_enabled", sa.Boolean(), nullable=False),
        sa.Column("contact_info", sa.String(length=300), nullable=True),
        sa.Column("student_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("student_verification_method", sa.String(length=32), nullable=True),
        sa.Column("student_verified_institution_id", sa.UUID(), nullable=True),
        sa.Column("date_of_birth", sa.Date(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "seeking_status IN ('seeking', 'open', 'not_looking')", name=op.f("ck_profiles_seeking_status_valid")
        ),
        sa.CheckConstraint("visibility IN ('public', 'members', 'hidden')", name=op.f("ck_profiles_visibility_valid")),
        sa.CheckConstraint(
            "work_mode IN ('online', 'offline', 'hybrid', 'any')", name=op.f("ck_profiles_work_mode_valid")
        ),
        sa.ForeignKeyConstraint(
            ["institution_id"], ["institutions.id"], name=op.f("fk_profiles_institution_id_institutions")
        ),
        sa.ForeignKeyConstraint(
            ["student_verified_institution_id"],
            ["institutions.id"],
            name=op.f("fk_profiles_student_verified_institution_id_institutions"),
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_profiles_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_profiles")),
    )
    op.create_index("ix_profiles_handle_lower", "profiles", ["handle"], unique=True)
    op.create_table(
        "reports",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("reporter_id", sa.UUID(), nullable=False),
        sa.Column("target_type", sa.String(length=16), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.String(length=48), nullable=False),
        sa.Column("details", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("handled_by", sa.UUID(), nullable=True),
        sa.Column("handled_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("handled_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("status IN ('open', 'actioned', 'dismissed')", name=op.f("ck_reports_status_valid")),
        sa.CheckConstraint(
            "target_type IN ('user', 'team', 'competition', 'application')", name=op.f("ck_reports_target_type_valid")
        ),
        sa.ForeignKeyConstraint(
            ["handled_by"], ["users.id"], name=op.f("fk_reports_handled_by_users"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["reporter_id"], ["users.id"], name=op.f("fk_reports_reporter_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reports")),
    )
    op.create_table(
        "skill_aliases",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("skill_id", sa.Integer(), nullable=False),
        sa.Column("alias", sa.String(length=120), nullable=False),
        sa.Column("normalized", sa.String(length=120), nullable=False),
        sa.Column("lang", sa.String(length=8), nullable=False),
        sa.ForeignKeyConstraint(
            ["skill_id"], ["skills.id"], name=op.f("fk_skill_aliases_skill_id_skills"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_skill_aliases")),
        sa.UniqueConstraint("normalized", "skill_id", name="uq_skill_aliases_normalized_skill"),
    )
    op.create_index(op.f("ix_skill_aliases_normalized"), "skill_aliases", ["normalized"], unique=False)
    op.create_index(
        "ix_skill_aliases_normalized_trgm",
        "skill_aliases",
        ["normalized"],
        unique=False,
        postgresql_using="gin",
        postgresql_ops={"normalized": "gin_trgm_ops"},
    )
    op.create_index(op.f("ix_skill_aliases_skill_id"), "skill_aliases", ["skill_id"], unique=False)
    op.create_table(
        "skill_relations",
        sa.Column("skill_id", sa.Integer(), nullable=False),
        sa.Column("related_id", sa.Integer(), nullable=False),
        sa.Column("weight", sa.Float(), nullable=False),
        sa.ForeignKeyConstraint(
            ["related_id"], ["skills.id"], name=op.f("fk_skill_relations_related_id_skills"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["skill_id"], ["skills.id"], name=op.f("fk_skill_relations_skill_id_skills"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("skill_id", "related_id", name=op.f("pk_skill_relations")),
    )
    op.create_table(
        "user_sessions",
        sa.Column("token_hash", sa.LargeBinary(length=32), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_agent", sa.String(length=300), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_user_sessions_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("token_hash", name=op.f("pk_user_sessions")),
    )
    op.create_index(op.f("ix_user_sessions_user_id"), "user_sessions", ["user_id"], unique=False)
    op.create_table(
        "user_skills",
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("skill_id", sa.Integer(), nullable=False),
        sa.Column("self_level", sa.String(length=16), nullable=False),
        sa.Column("is_hidden", sa.Boolean(), nullable=False),
        sa.Column("is_rejected", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "self_level IN ('beginner', 'intermediate', 'advanced', 'unspecified')",
            name=op.f("ck_user_skills_self_level_valid"),
        ),
        sa.ForeignKeyConstraint(["skill_id"], ["skills.id"], name=op.f("fk_user_skills_skill_id_skills")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_user_skills_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id", "skill_id", name=op.f("pk_user_skills")),
    )
    op.create_table(
        "competition_interests",
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("visible_in_pool", sa.Boolean(), nullable=False),
        sa.Column("desired_roles", postgresql.ARRAY(sa.String(length=64)), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "status IN ('interested', 'seeking_team', 'open_to_invites', 'has_team', 'not_seeking')",
            name=op.f("ck_competition_interests_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_competition_interests_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_competition_interests_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id", "competition_id", name=op.f("pk_competition_interests")),
    )
    op.create_index(
        op.f("ix_competition_interests_competition_id"), "competition_interests", ["competition_id"], unique=False
    )
    op.create_table(
        "competition_requirements",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("role_key", sa.String(length=64), nullable=True),
        sa.Column("skill_id", sa.Integer(), nullable=True),
        sa.Column("importance", sa.String(length=16), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "importance IN ('critical', 'important', 'nice')", name=op.f("ck_competition_requirements_importance_valid")
        ),
        sa.CheckConstraint(
            "origin IN ('official', 'inferred', 'organizer')", name=op.f("ck_competition_requirements_origin_valid")
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_competition_requirements_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["skill_id"], ["skills.id"], name=op.f("fk_competition_requirements_skill_id_skills")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_competition_requirements")),
    )
    op.create_index(
        op.f("ix_competition_requirements_competition_id"), "competition_requirements", ["competition_id"], unique=False
    )
    op.create_table(
        "competition_rounds",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=True),
        sa.Column("ends_on", sa.Date(), nullable=True),
        sa.Column("mode", sa.String(length=16), nullable=False),
        sa.Column("location", sa.String(length=300), nullable=True),
        sa.Column("mandatory_attendance", sa.Boolean(), nullable=True),
        sa.CheckConstraint(
            "mode IN ('online', 'offline', 'hybrid', 'unknown')", name=op.f("ck_competition_rounds_mode_valid")
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_competition_rounds_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_competition_rounds")),
    )
    op.create_index(
        op.f("ix_competition_rounds_competition_id"), "competition_rounds", ["competition_id"], unique=False
    )
    op.create_table(
        "connections",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("requester_id", sa.UUID(), nullable=False),
        sa.Column("addressee_id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=True),
        sa.Column("message", sa.String(length=500), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("status IN ('pending', 'accepted', 'declined')", name=op.f("ck_connections_status_valid")),
        sa.CheckConstraint("requester_id <> addressee_id", name=op.f("ck_connections_not_self")),
        sa.ForeignKeyConstraint(
            ["addressee_id"], ["users.id"], name=op.f("fk_connections_addressee_id_users"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_connections_competition_id_competitions"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["requester_id"], ["users.id"], name=op.f("fk_connections_requester_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_connections")),
        sa.UniqueConstraint("requester_id", "addressee_id", name="uq_connections_pair"),
    )
    op.create_index(op.f("ix_connections_addressee_id"), "connections", ["addressee_id"], unique=False)
    op.create_index(op.f("ix_connections_requester_id"), "connections", ["requester_id"], unique=False)
    op.create_table(
        "eligibility_rules",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("params", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("raw_text", sa.Text(), nullable=True),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.CheckConstraint(
            "kind IN ('student_status', 'institution_in', 'city_in', 'study_year_range', 'discipline_in', 'team_size', 'cross_university', 'age_range', 'nationality', 'other')",
            name=op.f("ck_eligibility_rules_kind_valid"),
        ),
        sa.CheckConstraint("origin IN ('official', 'inferred')", name=op.f("ck_eligibility_rules_origin_valid")),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_eligibility_rules_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_eligibility_rules")),
    )
    op.create_index(op.f("ix_eligibility_rules_competition_id"), "eligibility_rules", ["competition_id"], unique=False)
    op.create_table(
        "organizer_claims",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("organization_name", sa.String(length=200), nullable=False),
        sa.Column("position", sa.String(length=120), nullable=True),
        sa.Column("work_email", sa.String(length=320), nullable=True),
        sa.Column("evidence", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("reviewed_by", sa.UUID(), nullable=True),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')", name=op.f("ck_organizer_claims_status_valid")
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_organizer_claims_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["reviewed_by"], ["users.id"], name=op.f("fk_organizer_claims_reviewed_by_users"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_organizer_claims_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organizer_claims")),
    )
    op.create_index(op.f("ix_organizer_claims_user_id"), "organizer_claims", ["user_id"], unique=False)
    op.create_table(
        "projects",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("url", sa.String(length=500), nullable=True),
        sa.Column("user_role", sa.String(length=120), nullable=True),
        sa.Column("team_size", sa.Integer(), nullable=True),
        sa.Column("started_on", sa.Date(), nullable=True),
        sa.Column("ended_on", sa.Date(), nullable=True),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("github_repo_id", sa.UUID(), nullable=True),
        sa.Column("is_hidden", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("source IN ('manual', 'github')", name=op.f("ck_projects_source_valid")),
        sa.ForeignKeyConstraint(
            ["github_repo_id"],
            ["github_repos.id"],
            name=op.f("fk_projects_github_repo_id_github_repos"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_projects_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_projects")),
    )
    op.create_index(op.f("ix_projects_user_id"), "projects", ["user_id"], unique=False)
    op.create_table(
        "source_documents",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("source_id", sa.UUID(), nullable=True),
        sa.Column("url", sa.String(length=1000), nullable=False),
        sa.Column("final_url", sa.String(length=1000), nullable=True),
        sa.Column("title", sa.String(length=500), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("http_status", sa.SmallInteger(), nullable=True),
        sa.Column("content_type", sa.String(length=120), nullable=True),
        sa.Column("content_hash", sa.LargeBinary(length=32), nullable=True),
        sa.Column("text", sa.Text(), nullable=True),
        sa.Column("text_retained", sa.Boolean(), nullable=False),
        sa.Column("language", sa.String(length=8), nullable=True),
        sa.Column("classification", sa.String(length=24), nullable=False),
        sa.Column("classification_score", sa.Float(), nullable=True),
        sa.Column("classification_reasons", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("extraction", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=True),
        sa.Column("match_score", sa.Float(), nullable=True),
        sa.Column("match_method", sa.String(length=32), nullable=True),
        sa.Column("submitted_by", sa.UUID(), nullable=True),
        sa.CheckConstraint(
            "classification IN ('competition', 'competition_update', 'event', 'scholarship', 'recruitment', 'other', 'unknown')",
            name=op.f("ck_source_documents_classification_valid"),
        ),
        sa.CheckConstraint(
            "state IN ('fetched', 'skipped', 'extracted', 'resolved', 'needs_review', 'failed')",
            name=op.f("ck_source_documents_state_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_source_documents_competition_id_competitions"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["source_id"], ["sources.id"], name=op.f("fk_source_documents_source_id_sources"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["submitted_by"], ["users.id"], name=op.f("fk_source_documents_submitted_by_users"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_source_documents")),
        sa.UniqueConstraint("url", name=op.f("uq_source_documents_url")),
    )
    op.create_index(op.f("ix_source_documents_competition_id"), "source_documents", ["competition_id"], unique=False)
    op.create_index(op.f("ix_source_documents_source_id"), "source_documents", ["source_id"], unique=False)
    op.create_table(
        "teams",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("slug", sa.String(length=40), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("owner_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("idea", sa.Text(), nullable=True),
        sa.Column("looking_for", sa.Text(), nullable=True),
        sa.Column("recruitment_open", sa.Boolean(), nullable=False),
        sa.Column("max_members", sa.SmallInteger(), nullable=False),
        sa.Column("visibility", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("preferred_work_mode", sa.String(length=16), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("status IN ('forming', 'complete', 'disbanded')", name=op.f("ck_teams_status_valid")),
        sa.CheckConstraint("visibility IN ('public', 'members')", name=op.f("ck_teams_visibility_valid")),
        sa.CheckConstraint("max_members BETWEEN 1 AND 20", name=op.f("ck_teams_max_members_range")),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_teams_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], name=op.f("fk_teams_owner_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_teams")),
        sa.UniqueConstraint("slug", name=op.f("uq_teams_slug")),
    )
    op.create_index(op.f("ix_teams_competition_id"), "teams", ["competition_id"], unique=False)
    op.create_table(
        "watches",
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("notify_deadline", sa.Boolean(), nullable=False),
        sa.Column("notify_changes", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_watches_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_watches_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "competition_id", name=op.f("pk_watches")),
    )
    op.create_index(op.f("ix_watches_competition_id"), "watches", ["competition_id"], unique=False)
    op.create_table(
        "competition_field_values",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("field_name", sa.String(length=48), nullable=False),
        sa.Column("value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source_document_id", sa.UUID(), nullable=True),
        sa.Column("source_reliability", sa.String(length=16), nullable=True),
        sa.Column("evidence_text", sa.Text(), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("extraction_method", sa.String(length=48), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("decided_by", sa.UUID(), nullable=True),
        sa.CheckConstraint(
            "origin IN ('extracted', 'organizer', 'moderator', 'community')",
            name=op.f("ck_competition_field_values_origin_valid"),
        ),
        sa.CheckConstraint(
            "state IN ('accepted', 'superseded', 'candidate', 'conflict', 'rejected')",
            name=op.f("ck_competition_field_values_state_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_competition_field_values_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["decided_by"], ["users.id"], name=op.f("fk_competition_field_values_decided_by_users"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["source_document_id"],
            ["source_documents.id"],
            name=op.f("fk_competition_field_values_source_document_id_source_documents"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_competition_field_values")),
    )
    op.create_index(
        "ix_field_values_competition_field", "competition_field_values", ["competition_id", "field_name"], unique=False
    )
    op.create_table(
        "review_items",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=True),
        sa.Column("document_id", sa.UUID(), nullable=True),
        sa.Column("summary", sa.String(length=400), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("dedupe_key", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_by", sa.UUID(), nullable=True),
        sa.Column("resolution", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint(
            "kind IN ('duplicate_candidate', 'field_conflict', 'low_confidence', 'submission', 'organizer_claim', 'report', 'extraction_failed')",
            name=op.f("ck_review_items_kind_valid"),
        ),
        sa.CheckConstraint("status IN ('open', 'resolved', 'dismissed')", name=op.f("ck_review_items_status_valid")),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_review_items_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["source_documents.id"],
            name=op.f("fk_review_items_document_id_source_documents"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["resolved_by"], ["users.id"], name=op.f("fk_review_items_resolved_by_users"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_review_items")),
        sa.UniqueConstraint("dedupe_key", name=op.f("uq_review_items_dedupe_key")),
    )
    op.create_index("ix_review_items_open", "review_items", ["status", "kind"], unique=False)
    op.create_table(
        "skill_evidence",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("skill_id", sa.Integer(), nullable=False),
        sa.Column("project_id", sa.UUID(), nullable=True),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("locator", sa.String(length=400), nullable=False),
        sa.Column("strength", sa.String(length=24), nullable=False),
        sa.Column("detail", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("excerpt", sa.Text(), nullable=True),
        sa.Column("extraction_method", sa.String(length=48), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "source_type IN ('self_reported', 'project_description', 'cv', 'portfolio', 'github_manifest', 'github_config', 'github_language', 'github_code', 'github_contribution')",
            name=op.f("ck_skill_evidence_source_type_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('suggested', 'confirmed', 'rejected', 'hidden')", name=op.f("ck_skill_evidence_status_valid")
        ),
        sa.CheckConstraint(
            "strength IN ('claimed', 'mentioned', 'present_in_project', 'used_by_user', 'demonstrated')",
            name=op.f("ck_skill_evidence_strength_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], name=op.f("fk_skill_evidence_project_id_projects"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["skill_id"], ["skills.id"], name=op.f("fk_skill_evidence_skill_id_skills")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_skill_evidence_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_skill_evidence")),
    )
    op.create_index(op.f("ix_skill_evidence_skill_id"), "skill_evidence", ["skill_id"], unique=False)
    op.create_index(op.f("ix_skill_evidence_user_id"), "skill_evidence", ["user_id"], unique=False)
    op.create_index("ix_skill_evidence_user_status", "skill_evidence", ["user_id", "status"], unique=False)
    op.create_index(
        "uq_skill_evidence_identity", "skill_evidence", ["user_id", "skill_id", "source_type", "locator"], unique=True
    )
    op.create_table(
        "team_roles",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("team_id", sa.UUID(), nullable=False),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("role_key", sa.String(length=64), nullable=True),
        sa.Column("slots", sa.SmallInteger(), nullable=False),
        sa.Column("skills", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.CheckConstraint("slots BETWEEN 1 AND 10", name=op.f("ck_team_roles_slots_range")),
        sa.ForeignKeyConstraint(
            ["team_id"], ["teams.id"], name=op.f("fk_team_roles_team_id_teams"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_team_roles")),
    )
    op.create_index(op.f("ix_team_roles_team_id"), "team_roles", ["team_id"], unique=False)
    op.create_table(
        "competition_changes",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("field_name", sa.String(length=48), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("old_value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("new_value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("field_value_id", sa.UUID(), nullable=True),
        sa.Column("detected_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("is_significant", sa.Boolean(), nullable=False),
        sa.CheckConstraint(
            "kind IN ('deadline_extended', 'deadline_moved_earlier', 'venue_changed', 'mode_changed', 'team_size_changed', 'rules_changed', 'cancelled', 'postponed', 'field_updated')",
            name=op.f("ck_competition_changes_kind_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_competition_changes_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["field_value_id"],
            ["competition_field_values.id"],
            name=op.f("fk_competition_changes_field_value_id_competition_field_values"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_competition_changes")),
    )
    op.create_index(
        op.f("ix_competition_changes_competition_id"), "competition_changes", ["competition_id"], unique=False
    )
    op.create_table(
        "team_applications",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("team_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("direction", sa.String(length=8), nullable=False),
        sa.Column("team_role_id", sa.UUID(), nullable=True),
        sa.Column("message", sa.String(length=1000), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_by", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("direction IN ('invite', 'request')", name=op.f("ck_team_applications_direction_valid")),
        sa.CheckConstraint(
            "status IN ('pending', 'accepted', 'declined', 'withdrawn', 'cancelled', 'expired')",
            name=op.f("ck_team_applications_status_valid"),
        ),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], name=op.f("fk_team_applications_created_by_users")),
        sa.ForeignKeyConstraint(
            ["team_id"], ["teams.id"], name=op.f("fk_team_applications_team_id_teams"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["team_role_id"],
            ["team_roles.id"],
            name=op.f("fk_team_applications_team_role_id_team_roles"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_team_applications_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_team_applications")),
    )
    op.create_index(op.f("ix_team_applications_team_id"), "team_applications", ["team_id"], unique=False)
    op.create_index(op.f("ix_team_applications_user_id"), "team_applications", ["user_id"], unique=False)
    op.create_index(
        "uq_team_applications_pending",
        "team_applications",
        ["team_id", "user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )
    op.create_table(
        "team_members",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("team_id", sa.UUID(), nullable=False),
        sa.Column("competition_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("team_role_id", sa.UUID(), nullable=True),
        sa.Column("role_title", sa.String(length=80), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("joined_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("left_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("status IN ('active', 'left', 'removed')", name=op.f("ck_team_members_status_valid")),
        sa.ForeignKeyConstraint(
            ["competition_id"],
            ["competitions.id"],
            name=op.f("fk_team_members_competition_id_competitions"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["team_id"], ["teams.id"], name=op.f("fk_team_members_team_id_teams"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["team_role_id"],
            ["team_roles.id"],
            name=op.f("fk_team_members_team_role_id_team_roles"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_team_members_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_team_members")),
    )
    op.create_index(op.f("ix_team_members_team_id"), "team_members", ["team_id"], unique=False)
    op.create_index(op.f("ix_team_members_user_id"), "team_members", ["user_id"], unique=False)
    op.create_index(
        "uq_team_members_active",
        "team_members",
        ["team_id", "user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
    )
    op.create_index(
        "uq_team_members_one_team_per_competition",
        "team_members",
        ["competition_id", "user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_team_members_one_team_per_competition",
        table_name="team_members",
        postgresql_where=sa.text("status = 'active'"),
    )
    op.drop_index("uq_team_members_active", table_name="team_members", postgresql_where=sa.text("status = 'active'"))
    op.drop_index(op.f("ix_team_members_user_id"), table_name="team_members")
    op.drop_index(op.f("ix_team_members_team_id"), table_name="team_members")
    op.drop_table("team_members")
    op.drop_index(
        "uq_team_applications_pending", table_name="team_applications", postgresql_where=sa.text("status = 'pending'")
    )
    op.drop_index(op.f("ix_team_applications_user_id"), table_name="team_applications")
    op.drop_index(op.f("ix_team_applications_team_id"), table_name="team_applications")
    op.drop_table("team_applications")
    op.drop_index(op.f("ix_competition_changes_competition_id"), table_name="competition_changes")
    op.drop_table("competition_changes")
    op.drop_index(op.f("ix_team_roles_team_id"), table_name="team_roles")
    op.drop_table("team_roles")
    op.drop_index("uq_skill_evidence_identity", table_name="skill_evidence")
    op.drop_index("ix_skill_evidence_user_status", table_name="skill_evidence")
    op.drop_index(op.f("ix_skill_evidence_user_id"), table_name="skill_evidence")
    op.drop_index(op.f("ix_skill_evidence_skill_id"), table_name="skill_evidence")
    op.drop_table("skill_evidence")
    op.drop_index("ix_review_items_open", table_name="review_items")
    op.drop_table("review_items")
    op.drop_index("ix_field_values_competition_field", table_name="competition_field_values")
    op.drop_table("competition_field_values")
    op.drop_index(op.f("ix_watches_competition_id"), table_name="watches")
    op.drop_table("watches")
    op.drop_index(op.f("ix_teams_competition_id"), table_name="teams")
    op.drop_table("teams")
    op.drop_index(op.f("ix_source_documents_source_id"), table_name="source_documents")
    op.drop_index(op.f("ix_source_documents_competition_id"), table_name="source_documents")
    op.drop_table("source_documents")
    op.drop_index(op.f("ix_projects_user_id"), table_name="projects")
    op.drop_table("projects")
    op.drop_index(op.f("ix_organizer_claims_user_id"), table_name="organizer_claims")
    op.drop_table("organizer_claims")
    op.drop_index(op.f("ix_eligibility_rules_competition_id"), table_name="eligibility_rules")
    op.drop_table("eligibility_rules")
    op.drop_index(op.f("ix_connections_requester_id"), table_name="connections")
    op.drop_index(op.f("ix_connections_addressee_id"), table_name="connections")
    op.drop_table("connections")
    op.drop_index(op.f("ix_competition_rounds_competition_id"), table_name="competition_rounds")
    op.drop_table("competition_rounds")
    op.drop_index(op.f("ix_competition_requirements_competition_id"), table_name="competition_requirements")
    op.drop_table("competition_requirements")
    op.drop_index(op.f("ix_competition_interests_competition_id"), table_name="competition_interests")
    op.drop_table("competition_interests")
    op.drop_table("user_skills")
    op.drop_index(op.f("ix_user_sessions_user_id"), table_name="user_sessions")
    op.drop_table("user_sessions")
    op.drop_table("skill_relations")
    op.drop_index(op.f("ix_skill_aliases_skill_id"), table_name="skill_aliases")
    op.drop_index(
        "ix_skill_aliases_normalized_trgm",
        table_name="skill_aliases",
        postgresql_using="gin",
        postgresql_ops={"normalized": "gin_trgm_ops"},
    )
    op.drop_index(op.f("ix_skill_aliases_normalized"), table_name="skill_aliases")
    op.drop_table("skill_aliases")
    op.drop_table("reports")
    op.drop_index("ix_profiles_handle_lower", table_name="profiles")
    op.drop_table("profiles")
    op.drop_index("ix_notifications_user_unread", table_name="notifications")
    op.drop_table("notifications")
    op.drop_index(op.f("ix_github_repos_user_id"), table_name="github_repos")
    op.drop_table("github_repos")
    op.drop_table("connected_accounts")
    op.drop_index("ix_competitions_series", table_name="competitions")
    op.drop_index("ix_competitions_search", table_name="competitions", postgresql_using="gin")
    op.drop_index("ix_competitions_deadline", table_name="competitions")
    op.drop_table("competitions")
    op.drop_index(op.f("ix_blocks_blocked_id"), table_name="blocks")
    op.drop_table("blocks")
    op.drop_index(op.f("ix_auth_tokens_user_id"), table_name="auth_tokens")
    op.drop_table("auth_tokens")
    op.drop_index("ix_audit_events_target", table_name="audit_events")
    op.drop_index(op.f("ix_audit_events_actor_id"), table_name="audit_events")
    op.drop_table("audit_events")
    op.drop_table("users")
    op.drop_index(op.f("ix_sources_domain"), table_name="sources")
    op.drop_table("sources")
    op.drop_table("skills")
    op.drop_table("rate_limit_buckets")
    op.drop_table("organizations")
    op.drop_index(
        "uq_jobs_dedupe_active",
        table_name="jobs",
        postgresql_where=sa.text("status IN ('queued', 'running') AND dedupe_key IS NOT NULL"),
    )
    op.drop_index("ix_jobs_claim", table_name="jobs")
    op.drop_table("jobs")
    op.drop_table("institutions")
    op.drop_table("email_outbox")
