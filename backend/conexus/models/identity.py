import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import ARRAY, CITEXT, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from conexus.db import Base, choice, ts_created, ts_updated, uuid_pk

USER_ROLES = ("student", "organizer", "moderator", "admin")
USER_STATUSES = ("active", "suspended", "deleted")
SEEKING = ("seeking", "open", "not_looking")
VISIBILITY = ("public", "members", "hidden")
WORK_MODES = ("online", "offline", "hybrid", "any")
GOALS = ("learning", "portfolio", "awards", "research", "startup", "networking")
DISCIPLINES = (
    "technology",
    "ai_data",
    "engineering",
    "business",
    "finance",
    "marketing",
    "design",
    "research",
    "communication",
    "science",
    "law",
    "health",
    "education",
    "other",
)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (choice("role", USER_ROLES), choice("status", USER_STATUSES))

    id: Mapped[uuid.UUID] = uuid_pk()
    email: Mapped[str] = mapped_column(CITEXT, unique=True)
    # None for an account created through a sign-in provider that has never set a password.
    password_hash: Mapped[str | None] = mapped_column(String(255))
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    role: Mapped[str] = mapped_column(String(16), default="student")
    status: Mapped[str] = mapped_column(String(16), default="active")
    onboarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()

    profile: Mapped["Profile"] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")


# Two sign-in realms on the same accounts: the site ("user") and the admin portal ("staff"). A session belongs to one
# realm, with its own cookie; a token from one is never accepted by the other.
SESSION_REALMS = ("user", "staff")


class UserSession(Base):
    __tablename__ = "user_sessions"
    __table_args__ = (choice("realm", SESSION_REALMS),)

    # SHA-256 of the opaque cookie token; the raw token never touches the database.
    token_hash: Mapped[bytes] = mapped_column(LargeBinary(32), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = ts_created()
    last_seen_at: Mapped[datetime] = ts_created()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    user_agent: Mapped[str | None] = mapped_column(String(300))
    realm: Mapped[str] = mapped_column(String(8), default="user", server_default="user")


IDENTITY_PROVIDERS = ("google",)


class UserIdentity(Base):
    """A sign-in provider account linked to a user, identified by the provider's stable subject (`sub`), never by
    e-mail. One provider account belongs to one user, and a user links at most one account per provider."""

    __tablename__ = "user_identities"
    __table_args__ = (
        choice("provider", IDENTITY_PROVIDERS),
        UniqueConstraint("provider", "subject", name="uq_user_identities_provider_subject"),
        UniqueConstraint("user_id", "provider", name="uq_user_identities_user_provider"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    provider: Mapped[str] = mapped_column(String(16))
    subject: Mapped[str] = mapped_column(String(255))
    # The provider's address at the last sign-in, for display; it can change and never identifies the account.
    email: Mapped[str | None] = mapped_column(String(320))
    created_at: Mapped[datetime] = ts_created()
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


OAUTH_INTENTS = ("login", "link")


class OAuthFlow(Base):
    """One sign-in attempt with a provider, kept server-side so the callback can be handled by any instance. The
    browser holds the state in a cookie; the row holds its hash, the nonce and the PKCE verifier (encrypted), and is
    consumed once."""

    __tablename__ = "oauth_flows"
    __table_args__ = (choice("provider", IDENTITY_PROVIDERS), choice("intent", OAUTH_INTENTS))

    id: Mapped[uuid.UUID] = uuid_pk()
    state_hash: Mapped[bytes] = mapped_column(LargeBinary(32), unique=True)
    provider: Mapped[str] = mapped_column(String(16))
    intent: Mapped[str] = mapped_column(String(8))
    # For "link": the signed-in user who started it; the callback must come from the same user.
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    nonce: Mapped[str] = mapped_column(String(64))
    verifier_encrypted: Mapped[bytes] = mapped_column(LargeBinary)
    next_path: Mapped[str | None] = mapped_column(String(300))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = ts_created()


AUTH_TOKEN_PURPOSES = ("verify_email", "reset_password", "verify_student_email")


class AuthToken(Base):
    __tablename__ = "auth_tokens"
    __table_args__ = (choice("purpose", AUTH_TOKEN_PURPOSES),)

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(32))
    token_hash: Mapped[bytes] = mapped_column(LargeBinary(32), unique=True)
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = ts_created()


class Institution(Base):
    __tablename__ = "institutions"

    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(200), unique=True)
    short_name: Mapped[str | None] = mapped_column(String(40))
    aliases: Mapped[list[str]] = mapped_column(ARRAY(String(120)), default=list)
    # Domains whose mailboxes are issued to students; used for optional student verification.
    student_email_domains: Mapped[list[str]] = mapped_column(ARRAY(String(120)), default=list)
    city: Mapped[str] = mapped_column(String(80), default="TP.HCM")
    kind: Mapped[str] = mapped_column(String(32), default="university")


class Profile(Base):
    __tablename__ = "profiles"
    __table_args__ = (
        choice("seeking_status", SEEKING),
        choice("visibility", VISIBILITY),
        choice("work_mode", WORK_MODES),
        Index("ix_profiles_handle_lower", "handle", unique=True),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    handle: Mapped[str] = mapped_column(String(40))
    display_name: Mapped[str] = mapped_column(String(80))
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"))
    institution_other: Mapped[str | None] = mapped_column(String(200))
    major: Mapped[str | None] = mapped_column(String(120))
    disciplines: Mapped[list[str]] = mapped_column(ARRAY(String(32)), default=list)
    study_year: Mapped[int | None] = mapped_column(SmallInteger)
    city: Mapped[str | None] = mapped_column(String(80), default="TP.HCM")
    bio: Mapped[str | None] = mapped_column(Text)
    desired_roles: Mapped[list[str]] = mapped_column(ARRAY(String(64)), default=list)
    goals: Mapped[list[str]] = mapped_column(ARRAY(String(32)), default=list)
    interest_categories: Mapped[list[str]] = mapped_column(ARRAY(String(32)), default=list)
    work_mode: Mapped[str] = mapped_column(String(16), default="any")
    weekly_hours: Mapped[int | None] = mapped_column(SmallInteger)
    # 7 days x 3 slots (morning/afternoon/evening) as a 21-char "0/1" string, Monday first.
    availability: Mapped[str | None] = mapped_column(String(21))
    open_to_cross_university: Mapped[bool] = mapped_column(Boolean, default=True)
    seeking_status: Mapped[str] = mapped_column(String(16), default="open")
    visibility: Mapped[str] = mapped_column(String(16), default="members")
    personalization_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    contact_info: Mapped[str | None] = mapped_column(String(300))
    student_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    student_verification_method: Mapped[str | None] = mapped_column(String(32))
    student_verified_institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"))
    date_of_birth: Mapped[date | None] = mapped_column(Date)
    updated_at: Mapped[datetime] = ts_updated()

    user: Mapped[User] = relationship(back_populates="profile")
    institution: Mapped[Institution | None] = relationship(foreign_keys=[institution_id])


class ConnectedAccount(Base):
    __tablename__ = "connected_accounts"
    __table_args__ = (
        UniqueConstraint("provider", "external_id", name="uq_connected_accounts_provider_external"),
        UniqueConstraint("user_id", "provider", name="uq_connected_accounts_user_provider"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    provider: Mapped[str] = mapped_column(String(32))
    external_id: Mapped[str] = mapped_column(String(64))
    login: Mapped[str] = mapped_column(String(100))
    # How ownership was established: oauth | profile_token | unverified
    verification_method: Mapped[str] = mapped_column(String(32), default="unverified")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    access_token_encrypted: Mapped[bytes | None] = mapped_column(LargeBinary)
    scopes: Mapped[list[str]] = mapped_column(ARRAY(String(64)), default=list)
    verification_code: Mapped[str | None] = mapped_column(String(40))
    connected_at: Mapped[datetime] = ts_created()
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class EmailOutbox(Base):
    __tablename__ = "email_outbox"

    id: Mapped[uuid.UUID] = uuid_pk()
    to_address: Mapped[str] = mapped_column(String(320))
    subject: Mapped[str] = mapped_column(String(200))
    body_text: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="queued")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = ts_created()
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
