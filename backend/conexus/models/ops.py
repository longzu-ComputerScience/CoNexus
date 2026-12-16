import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, SmallInteger, String, Text, text
from sqlalchemy.dialects.postgresql import INET, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from conexus.db import Base, choice, ts_created, uuid_pk

JOB_STATUSES = ("queued", "running", "succeeded", "failed", "dead")


class Job(Base):
    """Postgres-backed job queue (claimed with SELECT ... FOR UPDATE SKIP LOCKED)."""

    __tablename__ = "jobs"
    __table_args__ = (
        choice("status", JOB_STATUSES),
        Index("ix_jobs_claim", "status", "run_after", "priority"),
        # Idempotency: at most one queued/running job per dedupe key.
        Index(
            "uq_jobs_dedupe_active",
            "dedupe_key",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running') AND dedupe_key IS NOT NULL"),
        ),
        # Periodic jobs run once per period: the scheduler looks a key up whatever its status.
        Index("ix_jobs_dedupe_key", "dedupe_key", postgresql_where=text("dedupe_key IS NOT NULL")),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(String(48))
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    status: Mapped[str] = mapped_column(String(16), default="queued")
    priority: Mapped[int] = mapped_column(SmallInteger, default=100)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, default=4)
    run_after: Mapped[datetime] = ts_created()
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    locked_by: Mapped[str | None] = mapped_column(String(80))
    dedupe_key: Mapped[str | None] = mapped_column(String(300))
    last_error: Mapped[str | None] = mapped_column(Text)
    result: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = ts_created()
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


REVIEW_KINDS = (
    "duplicate_candidate",
    "field_conflict",
    "low_confidence",
    "submission",
    "organizer_claim",
    "report",
    "extraction_failed",
)


class ReviewItem(Base):
    __tablename__ = "review_items"
    __table_args__ = (
        choice("kind", REVIEW_KINDS),
        choice("status", ("open", "resolved", "dismissed")),
        Index("ix_review_items_open", "status", "kind"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), default="open")
    competition_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"))
    document_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("source_documents.id", ondelete="CASCADE"))
    summary: Mapped[str] = mapped_column(String(400))
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    dedupe_key: Mapped[str | None] = mapped_column(String(300), unique=True)
    created_at: Mapped[datetime] = ts_created()
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    resolution: Mapped[dict] = mapped_column(JSONB, default=dict)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (Index("ix_audit_events_target", "target_type", "target_id"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    action: Mapped[str] = mapped_column(String(64))
    target_type: Mapped[str] = mapped_column(String(32))
    target_id: Mapped[str | None] = mapped_column(String(64))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    ip: Mapped[str | None] = mapped_column(INET)
    created_at: Mapped[datetime] = ts_created()


class RateLimitBucket(Base):
    """Fixed-window counters for abuse-sensitive actions (login, invitations, submissions)."""

    __tablename__ = "rate_limit_buckets"

    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)


class WorkerHeartbeat(Base):
    """One row per worker process, refreshed while it runs. Worker health on the admin dashboard is read from here,
    not inferred from the API answering."""

    __tablename__ = "worker_heartbeats"

    worker_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    hostname: Mapped[str] = mapped_column(String(120))
    pid: Mapped[int] = mapped_column(Integer)
    mode: Mapped[str] = mapped_column(String(8))  # "loop" (always on) or "drain" (scheduled run)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    jobs_succeeded: Mapped[int] = mapped_column(Integer, default=0)
    jobs_failed: Mapped[int] = mapped_column(Integer, default=0)


ANALYTICS_EVENTS = ("competition_view", "registration_click", "rules_click", "search")


class AnalyticsEvent(Base):
    """First-party product analytics, deliberately small: what happened, to which competition, when. No user id, no
    IP, no user agent, no URL, no free text. `dedupe_key` is a keyed hash that only repeats for the same visitor tab or
    account on the same day, so a reload does not count twice; it cannot be traced back to a person."""

    __tablename__ = "analytics_events"
    __table_args__ = (
        choice("name", ANALYTICS_EVENTS),
        Index("ix_analytics_events_time", "occurred_at"),
        Index("ix_analytics_events_competition", "competition_id", "occurred_at"),
        Index(
            "uq_analytics_events_dedupe",
            "name",
            "dedupe_key",
            unique=True,
            postgresql_where=text("dedupe_key IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    occurred_at: Mapped[datetime] = ts_created()
    name: Mapped[str] = mapped_column(String(32))
    competition_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("competitions.id", ondelete="SET NULL"))
    signed_in: Mapped[bool] = mapped_column(default=False)
    # Staff (moderators, admins) browsing the site: kept apart so it does not inflate the numbers.
    internal: Mapped[bool] = mapped_column(default=False)
    dedupe_key: Mapped[str | None] = mapped_column(String(64))
    props: Mapped[dict] = mapped_column(JSONB, default=dict)


class SourceSyncRun(Base):
    __tablename__ = "source_sync_runs"
    __table_args__ = (Index("ix_sync_source_time", "source_id", "started_at"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    source_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"))
    started_at: Mapped[datetime] = ts_created()
    finished_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    live: Mapped[bool] = mapped_column(Boolean)
    http_status: Mapped[int | None] = mapped_column(SmallInteger)
    entries: Mapped[int] = mapped_column(Integer, default=0)
    new_urls: Mapped[int] = mapped_column(Integer, default=0)
    queued: Mapped[int] = mapped_column(Integer, default=0)
    prefiltered: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String(300))


class FetchCooldown(Base):
    """Keep server-requested waiting periods across short-lived scheduled workers."""

    __tablename__ = "fetch_cooldowns"
    host: Mapped[str] = mapped_column(String(255), primary_key=True)
    retry_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
