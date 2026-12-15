import uuid
from datetime import date, datetime, time

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    Time,
    event,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TSVECTOR
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from conexus.db import Base, choice, ts_created, ts_updated, utcnow, uuid_pk

EMBEDDING_DIM = 384

CATEGORIES = (
    "hackathon",
    "programming",
    "ai_data",
    "case_study",
    "startup",
    "business",
    "marketing",
    "finance",
    "design",
    "research",
    "science",
    "engineering",
    "communication",
    "social_impact",
    "other",
)
PARTICIPATION_MODES = ("online", "offline", "hybrid", "unknown")
SCOPES = ("city", "regional", "national", "international", "unknown")
CROSS_UNIVERSITY = ("allowed", "same_institution_only", "unknown")
PUBLICATION_STATES = ("draft", "review", "published", "disputed", "archived")
VERIFICATION_STATES = ("unverified", "source_verified", "organizer_verified")
LIFECYCLE_FLAGS = ("none", "cancelled", "postponed")
DATA_ORIGINS = ("ingested", "organizer", "community", "moderator")
# A public URL is not a licence. Images found on a source page start as unreviewed candidates. Two different bases
# let one be shown:
# - organizer_provided / permission_granted: the organiser's own material, or reuse permission on record;
# - source_preview: the image the competition's own page publishes for link previews (og:image, JSON-LD), shown the
#   way a link preview is: our small resized copy only, credited to and linking back to that page, removable at
#   once, and only when it passes the automatic checks in competitions/posters.py (or a moderator accepts it). It is
#   never recorded as permission.
IMAGE_ORIGINS = ("organizer", "moderator", "source")
IMAGE_RIGHTS = ("organizer_provided", "permission_granted", "source_preview", "unreviewed", "rejected")
DISPLAYABLE_IMAGE_RIGHTS = ("organizer_provided", "permission_granted", "source_preview")
# Shown only through the stored, resized copy (never the original URL), and labelled as a preview from the source.
PREVIEW_IMAGE_RIGHTS = ("source_preview",)
# A whole source's policy, recorded by an admin: reuse permission with the evidence in image_policy_note (covers only
# images served from that source's own domain, and only the organiser's own site), or no previews from it at all.
IMAGE_POLICIES = ("none", "reuse_granted", "no_preview")


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(200), unique=True)
    aliases: Mapped[list[str]] = mapped_column(ARRAY(String(200)), default=list)
    website: Mapped[str | None] = mapped_column(String(300))
    kind: Mapped[str] = mapped_column(String(32), default="other")
    created_at: Mapped[datetime] = ts_created()


class Competition(Base):
    __tablename__ = "competitions"
    __table_args__ = (
        choice("participation_mode", PARTICIPATION_MODES),
        choice("geographic_scope", SCOPES),
        choice("cross_university", CROSS_UNIVERSITY),
        choice("publication_state", PUBLICATION_STATES),
        choice("verification", VERIFICATION_STATES),
        choice("lifecycle_flag", LIFECYCLE_FLAGS),
        choice("data_origin", DATA_ORIGINS),
        choice("image_origin", IMAGE_ORIGINS),
        choice("image_rights", IMAGE_RIGHTS),
        Index("ix_competitions_search", "search_document", postgresql_using="gin"),
        Index("ix_competitions_deadline", "registration_deadline_on"),
        Index("ix_competitions_series", "series_key", "edition_year"),
        Index("ix_competitions_pinned", "pinned_at", postgresql_where=text("pinned_at IS NOT NULL")),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    slug: Mapped[str] = mapped_column(String(120), unique=True)
    title: Mapped[str] = mapped_column(String(300))
    aliases: Mapped[list[str]] = mapped_column(ARRAY(String(200)), default=list)
    series_key: Mapped[str | None] = mapped_column(String(200))
    edition_year: Mapped[int | None] = mapped_column(SmallInteger)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("organizations.id"))
    organizer_name: Mapped[str | None] = mapped_column(String(300))
    eligibility_edited: Mapped[bool] = mapped_column(Boolean, server_default="false")
    rounds_edited: Mapped[bool] = mapped_column(Boolean, server_default="false")
    overview: Mapped[str | None] = mapped_column(Text)
    entry_forms: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))
    summary: Mapped[str | None] = mapped_column(Text)
    categories: Mapped[list[str]] = mapped_column(ARRAY(String(32)), default=list)
    disciplines: Mapped[list[str]] = mapped_column(ARRAY(String(32)), default=list)
    target_participants: Mapped[str | None] = mapped_column(Text)
    participation_mode: Mapped[str] = mapped_column(String(16), default="unknown")
    venue_city: Mapped[str | None] = mapped_column(String(80))
    venue_detail: Mapped[str | None] = mapped_column(String(300))
    geographic_scope: Mapped[str] = mapped_column(String(16), default="unknown")
    team_min: Mapped[int | None] = mapped_column(SmallInteger)
    team_max: Mapped[int | None] = mapped_column(SmallInteger)
    # True when one person may also enter alone although teams need at least team_min (>= 3) people.
    solo_allowed: Mapped[bool | None] = mapped_column(Boolean)
    cross_university: Mapped[str] = mapped_column(String(32), default="unknown")
    fee_vnd: Mapped[int | None] = mapped_column(BigInteger)
    fee_text: Mapped[str | None] = mapped_column(String(300))
    # Dates are stored with their real precision: a missing time means the source gave none.
    registration_opens_on: Mapped[date | None] = mapped_column(Date)
    registration_deadline_on: Mapped[date | None] = mapped_column(Date)
    registration_deadline_time: Mapped[time | None] = mapped_column(Time)
    event_starts_on: Mapped[date | None] = mapped_column(Date)
    event_ends_on: Mapped[date | None] = mapped_column(Date)
    lifecycle_flag: Mapped[str] = mapped_column(String(16), default="none")
    deliverables: Mapped[str | None] = mapped_column(Text)
    judging_criteria: Mapped[str | None] = mapped_column(Text)
    # {"kind": "tracks" | "suggested", "open", "items": [{"key", "name", "detail"}]} (conexus/ingestion/topics.py)
    topics: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    prize_text: Mapped[str | None] = mapped_column(Text)
    prize_breakdown: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))  # {"total", "tiers": [...]}
    prize_total_vnd: Mapped[int | None] = mapped_column(BigInteger)
    official_url: Mapped[str | None] = mapped_column(String(600))
    registration_url: Mapped[str | None] = mapped_column(String(600))
    rules_url: Mapped[str | None] = mapped_column(String(600))
    # Cover image (official poster): see IMAGE_RIGHTS.
    image_url: Mapped[str | None] = mapped_column(String(600))
    image_alt: Mapped[str | None] = mapped_column(String(300))
    image_source_url: Mapped[str | None] = mapped_column(String(1000))
    image_origin: Mapped[str | None] = mapped_column(String(16))
    image_rights: Mapped[str | None] = mapped_column(String(24))
    image_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Why the image may be shown: "organizer", "moderator" or "source_policy:<source key>".
    image_rights_basis: Mapped[str | None] = mapped_column(String(120))
    # Set when resized copies of the current image are stored (PosterRendition); cleared whenever the image changes.
    image_cached_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    publication_state: Mapped[str] = mapped_column(String(16), default="draft")
    # When the competition first became public (published, or disputed, which is still shown), whoever decided it.
    # Set once (see the listener below); a later re-read, edit, poster change or dispute does not move it.
    first_published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verification: Mapped[str] = mapped_column(String(24), default="unverified")
    data_origin: Mapped[str] = mapped_column(String(16), default="ingested")
    managed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Admin pin: Discover's "Cuộc thi nổi bật" for everyone while the competition is public. Written only by the admin
    # pin endpoint; ingestion, re-reads and field edits never touch it, so a source update keeps the pin.
    pinned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    pinned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    search_document: Mapped[str | None] = mapped_column(TSVECTOR)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(EMBEDDING_DIM))
    embedding_model: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()

    rounds: Mapped[list["CompetitionRound"]] = relationship(
        cascade="all, delete-orphan", order_by="CompetitionRound.position"
    )
    eligibility_rules: Mapped[list["EligibilityRule"]] = relationship(cascade="all, delete-orphan")
    requirements: Mapped[list["CompetitionRequirement"]] = relationship(cascade="all, delete-orphan")


class CompetitionRound(Base):
    __tablename__ = "competition_rounds"
    __table_args__ = (choice("mode", PARTICIPATION_MODES),)

    id: Mapped[uuid.UUID] = uuid_pk()
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(SmallInteger, default=0)
    name: Mapped[str] = mapped_column(String(200))
    starts_on: Mapped[date | None] = mapped_column(Date)
    ends_on: Mapped[date | None] = mapped_column(Date)
    mode: Mapped[str] = mapped_column(String(16), default="unknown")
    location: Mapped[str | None] = mapped_column(String(300))
    kind: Mapped[str] = mapped_column(String(20), server_default="round")
    resource_url: Mapped[str | None] = mapped_column(String(600))
    instructions: Mapped[str | None] = mapped_column(Text)
    mandatory_attendance: Mapped[bool | None] = mapped_column(Boolean)
    # From an evidence-checked reading of the official page (ingestion/semantic.py); None when not stated.
    deliverables: Mapped[str | None] = mapped_column(Text)
    resources: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))  # [{"label", "url"}]
    schedule_status: Mapped[str | None] = mapped_column(String(12))  # planned | tentative | rescheduled | actual
    time_text: Mapped[str | None] = mapped_column(String(40))  # e.g. "8:00", "17:00 GMT+7", as printed


ELIGIBILITY_KINDS = (
    "student_status",
    "institution_in",
    "city_in",
    "study_year_range",
    "discipline_in",
    "team_size",
    "cross_university",
    "age_range",
    "nationality",
    "other",
)


class EligibilityRule(Base):
    """A structured, deterministic eligibility condition. 'other' rules are shown verbatim and never auto-decided."""

    __tablename__ = "eligibility_rules"
    __table_args__ = (choice("kind", ELIGIBILITY_KINDS), choice("origin", ("official", "inferred")))

    id: Mapped[uuid.UUID] = uuid_pk()
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    params: Mapped[dict] = mapped_column(JSONB, default=dict)
    raw_text: Mapped[str | None] = mapped_column(Text)
    origin: Mapped[str] = mapped_column(String(16), default="official")


class CompetitionRequirement(Base):
    __tablename__ = "competition_requirements"
    __table_args__ = (
        choice("importance", ("critical", "important", "nice")),
        choice("origin", ("official", "inferred", "organizer")),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"), index=True)
    role_key: Mapped[str | None] = mapped_column(String(64))
    skill_id: Mapped[int | None] = mapped_column(ForeignKey("skills.id"))
    importance: Mapped[str] = mapped_column(String(16), default="important")
    origin: Mapped[str] = mapped_column(String(16), default="inferred")
    rationale: Mapped[str | None] = mapped_column(Text)


SOURCE_TYPES = (
    "university",
    "faculty",
    "student_union",
    "club",
    "innovation_hub",
    "company",
    "aggregator",
    "platform",
    "government",
    "community",
)
ACCESS_METHODS = ("rss", "html_list", "sitemap", "api", "manual")
PERMISSIONS = ("robots_allowed", "terms_allowed", "permission_granted", "manual_only", "prohibited", "unverified")
RELIABILITY = ("official", "semi_official", "aggregator", "community")
SOURCE_STATUSES = ("active", "paused", "blocked", "disabled")


class Source(Base):
    __tablename__ = "sources"
    __table_args__ = (
        choice("source_type", SOURCE_TYPES),
        choice("access_method", ACCESS_METHODS),
        choice("permission", PERMISSIONS),
        choice("reliability", RELIABILITY),
        choice("status", SOURCE_STATUSES),
        choice("image_policy", IMAGE_POLICIES),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    key: Mapped[str] = mapped_column(String(80), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    homepage: Mapped[str] = mapped_column(String(300))
    domain: Mapped[str] = mapped_column(String(200), index=True)
    organization_name: Mapped[str | None] = mapped_column(String(200))
    source_type: Mapped[str] = mapped_column(String(24))
    access_method: Mapped[str] = mapped_column(String(16))
    config: Mapped[dict] = mapped_column(JSONB, default=dict)
    permission: Mapped[str] = mapped_column(String(24), default="unverified")
    permission_note: Mapped[str | None] = mapped_column(Text)
    image_policy: Mapped[str] = mapped_column(String(16), default="none", server_default="none")
    image_policy_note: Mapped[str | None] = mapped_column(Text)
    store_full_text: Mapped[bool] = mapped_column(Boolean, default=False)
    reliability: Mapped[str] = mapped_column(String(16))
    categories: Mapped[list[str]] = mapped_column(ARRAY(String(32)), default=list)
    crawl_delay_s: Mapped[float] = mapped_column(Float, default=5.0)
    update_interval_hours: Mapped[int] = mapped_column(Integer, default=24)
    status: Mapped[str] = mapped_column(String(16), default="active")
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    consecutive_failures: Mapped[int] = mapped_column(Integer, default=0)
    total_documents: Mapped[int] = mapped_column(Integer, default=0)

    @property
    def effective_interval_hours(self) -> int:
        return self.update_interval_hours * 2 ** min(2, self.consecutive_failures or 0)

    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()


DOC_CLASSES = ("competition", "competition_update", "event", "scholarship", "recruitment", "other", "unknown")
DOC_STATES = ("fetched", "skipped", "extracted", "resolved", "needs_review", "failed")


class SourceDocument(Base):
    __tablename__ = "source_documents"
    __table_args__ = (
        choice("classification", DOC_CLASSES),
        choice("state", DOC_STATES),
        Index("uq_source_documents_current_url", "url", unique=True, postgresql_where=text("superseded_at IS NULL")),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    source_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sources.id", ondelete="SET NULL"), index=True)
    url: Mapped[str] = mapped_column(String(1000))
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    final_url: Mapped[str | None] = mapped_column(String(1000))
    title: Mapped[str | None] = mapped_column(String(500))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    first_seen_at: Mapped[datetime] = ts_created()
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    http_status: Mapped[int | None] = mapped_column(SmallInteger)
    content_type: Mapped[str | None] = mapped_column(String(120))
    content_hash: Mapped[bytes | None] = mapped_column(LargeBinary(32))
    # Full extracted text is kept only when the source permits storage; otherwise only evidence snippets survive.
    text: Mapped[str | None] = mapped_column(Text)
    text_retained: Mapped[bool] = mapped_column(Boolean, default=False)
    language: Mapped[str | None] = mapped_column(String(8))
    classification: Mapped[str] = mapped_column(String(24), default="unknown")
    classification_score: Mapped[float | None] = mapped_column(Float)
    classification_reasons: Mapped[list] = mapped_column(JSONB, default=list)
    state: Mapped[str] = mapped_column(String(16), default="fetched")
    error: Mapped[str | None] = mapped_column(Text)
    extraction: Mapped[dict] = mapped_column(JSONB, default=dict)
    competition_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("competitions.id", ondelete="SET NULL"), index=True
    )
    match_score: Mapped[float | None] = mapped_column(Float)
    match_method: Mapped[str | None] = mapped_column(String(32))
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    source: Mapped[Source | None] = relationship()


FIELD_VALUE_STATES = ("accepted", "superseded", "candidate", "conflict", "rejected")
FIELD_ORIGINS = ("extracted", "organizer", "moderator", "community")


class FieldValue(Base):
    """Field-level provenance: every value ever observed for a competition field and where it came from."""

    __tablename__ = "competition_field_values"
    __table_args__ = (
        choice("state", FIELD_VALUE_STATES),
        choice("origin", FIELD_ORIGINS),
        Index("ix_field_values_competition_field", "competition_id", "field_name"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"))
    field_name: Mapped[str] = mapped_column(String(48))
    value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONB)
    origin: Mapped[str] = mapped_column(String(16), default="extracted")
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("source_documents.id", ondelete="SET NULL"))
    source_reliability: Mapped[str | None] = mapped_column(String(16))
    evidence_text: Mapped[str | None] = mapped_column(Text)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retrieved_at: Mapped[datetime] = ts_created()
    extraction_method: Mapped[str] = mapped_column(String(48))
    confidence: Mapped[float | None] = mapped_column(Float)
    state: Mapped[str] = mapped_column(String(16), default="candidate")
    version: Mapped[int] = mapped_column(Integer, default=1)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    source_document: Mapped[SourceDocument | None] = relationship()


CHANGE_KINDS = (
    "deadline_extended",
    "deadline_moved_earlier",
    "venue_changed",
    "mode_changed",
    "team_size_changed",
    "rules_changed",
    "cancelled",
    "postponed",
    "field_updated",
)


class CompetitionChange(Base):
    __tablename__ = "competition_changes"
    __table_args__ = (choice("kind", CHANGE_KINDS),)

    id: Mapped[uuid.UUID] = uuid_pk()
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"), index=True)
    field_name: Mapped[str] = mapped_column(String(48))
    kind: Mapped[str] = mapped_column(String(32))
    old_value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONB)
    new_value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONB)
    field_value_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("competition_field_values.id", ondelete="SET NULL")
    )
    detected_at: Mapped[datetime] = ts_created()
    is_significant: Mapped[bool] = mapped_column(Boolean, default=True)
    notification_review: Mapped[str | None] = mapped_column(String(12))


class OrganizerClaim(Base):
    __tablename__ = "organizer_claims"
    __table_args__ = (choice("status", ("pending", "approved", "rejected")),)

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"))
    organization_name: Mapped[str] = mapped_column(String(200))
    position: Mapped[str | None] = mapped_column(String(120))
    work_email: Mapped[str | None] = mapped_column(String(320))
    evidence: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="pending")
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    review_note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = ts_created()
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PosterRendition(Base):
    """A resized WebP copy of a competition's displayable image, made once by the worker (competitions/posters.py)."""

    __tablename__ = "poster_renditions"
    __table_args__ = (choice("size", ("thumb", "large")),)

    competition_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("competitions.id", ondelete="CASCADE"), primary_key=True
    )
    size: Mapped[str] = mapped_column(String(8), primary_key=True)
    mime: Mapped[str] = mapped_column(String(32))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary)
    source_url: Mapped[str] = mapped_column(String(600))
    created_at: Mapped[datetime] = ts_created()


# The small copy's pixel size, loaded with the competition (two indexed lookups), so a card can give the poster its
# box before the bytes arrive: no layout shift as it loads, and the right shape for the move into the header.
Competition.thumb_width = column_property(
    select(PosterRendition.width)
    .where(PosterRendition.competition_id == Competition.id, PosterRendition.size == "thumb")
    .correlate_except(PosterRendition)
    .scalar_subquery()
)
Competition.thumb_height = column_property(
    select(PosterRendition.height)
    .where(PosterRendition.competition_id == Competition.id, PosterRendition.size == "thumb")
    .correlate_except(PosterRendition)
    .scalar_subquery()
)


PUBLIC_STATES = ("published", "disputed")


@event.listens_for(Competition.publication_state, "set")
def _first_publication(target: Competition, value, oldvalue, initiator):
    """Every path to public goes through this attribute (worker decision, moderator, review queue, organizer)."""
    if value in PUBLIC_STATES and target.first_published_at is None:
        target.first_published_at = utcnow()
