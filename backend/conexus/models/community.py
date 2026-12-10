import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from conexus.db import Base, choice, ts_created, ts_updated, uuid_pk

INTEREST_STATUSES = ("interested", "seeking_team", "open_to_invites", "has_team", "not_seeking")


class CompetitionInterest(Base):
    """Interest pool membership. Expressing interest here is never a registration with the organizer."""

    __tablename__ = "competition_interests"
    __table_args__ = (choice("status", INTEREST_STATUSES),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    competition_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("competitions.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    status: Mapped[str] = mapped_column(String(24), default="interested")
    visible_in_pool: Mapped[bool] = mapped_column(Boolean, default=False)
    desired_roles: Mapped[list[str]] = mapped_column(ARRAY(String(64)), default=list)
    note: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()


class Watch(Base):
    __tablename__ = "watches"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    competition_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("competitions.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    notify_deadline: Mapped[bool] = mapped_column(Boolean, default=True)
    notify_changes: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = ts_created()


TEAM_STATUSES = ("forming", "complete", "disbanded")


class Team(Base):
    __tablename__ = "teams"
    __table_args__ = (
        choice("status", TEAM_STATUSES),
        choice("visibility", ("public", "members")),
        CheckConstraint("max_members BETWEEN 1 AND 20", name="max_members_range"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    slug: Mapped[str] = mapped_column(String(40), unique=True)
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"), index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    name: Mapped[str] = mapped_column(String(120))
    idea: Mapped[str | None] = mapped_column(Text)
    looking_for: Mapped[str | None] = mapped_column(Text)
    recruitment_open: Mapped[bool] = mapped_column(Boolean, default=True)
    max_members: Mapped[int] = mapped_column(SmallInteger)
    visibility: Mapped[str] = mapped_column(String(16), default="public")
    status: Mapped[str] = mapped_column(String(16), default="forming")
    preferred_work_mode: Mapped[str | None] = mapped_column(String(16))
    # {"key", "name", "source": "official" | "suggested" | "custom"}; null = no topic chosen. Owner-set.
    topic: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()

    members: Mapped[list["TeamMember"]] = relationship(
        back_populates="team", cascade="all, delete-orphan", passive_deletes=True
    )
    roles: Mapped[list["TeamRole"]] = relationship(
        back_populates="team", cascade="all, delete-orphan", order_by="TeamRole.position"
    )


class TeamMember(Base):
    __tablename__ = "team_members"
    __table_args__ = (
        choice("status", ("active", "left", "removed")),
        # A student can be in only one active team per competition; enforced by the database, not the UI.
        Index(
            "uq_team_members_one_team_per_competition",
            "competition_id",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
        ),
        Index(
            "uq_team_members_active",
            "team_id",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    competition_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("competitions.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    team_role_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("team_roles.id", ondelete="SET NULL"))
    role_title: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(16), default="active")
    joined_at: Mapped[datetime] = ts_created()
    left_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    team: Mapped[Team] = relationship(back_populates="members")


class TeamRole(Base):
    """Recruitment requirement: a role the team wants filled, with weighted skills."""

    __tablename__ = "team_roles"
    __table_args__ = (CheckConstraint("slots BETWEEN 1 AND 10", name="slots_range"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(SmallInteger, default=0)
    title: Mapped[str] = mapped_column(String(80))
    role_key: Mapped[str | None] = mapped_column(String(64))
    slots: Mapped[int] = mapped_column(SmallInteger, default=1)
    # [{"skill_id": int, "importance": "critical"|"important"|"nice"}]
    skills: Mapped[list] = mapped_column(JSONB, default=list)
    notes: Mapped[str | None] = mapped_column(Text)

    team: Mapped[Team] = relationship(back_populates="roles")


APPLICATION_STATUSES = ("pending", "accepted", "declined", "withdrawn", "cancelled", "expired")


class TeamApplication(Base):
    """Invitation (team -> user) or join request (user -> team). Membership requires the other side to accept."""

    __tablename__ = "team_applications"
    __table_args__ = (
        choice("direction", ("invite", "request")),
        choice("status", APPLICATION_STATUSES),
        Index(
            "uq_team_applications_pending",
            "team_id",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'pending'"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    direction: Mapped[str] = mapped_column(String(8))
    team_role_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("team_roles.id", ondelete="SET NULL"))
    message: Mapped[str | None] = mapped_column(String(1000))
    status: Mapped[str] = mapped_column(String(16), default="pending")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = ts_created()
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Connection(Base):
    __tablename__ = "connections"
    __table_args__ = (
        choice("status", ("pending", "accepted", "declined")),
        UniqueConstraint("requester_id", "addressee_id", name="uq_connections_pair"),
        CheckConstraint("requester_id <> addressee_id", name="not_self"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    requester_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    addressee_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    competition_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("competitions.id", ondelete="SET NULL"))
    message: Mapped[str | None] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(16), default="pending")
    created_at: Mapped[datetime] = ts_created()
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Block(Base):
    __tablename__ = "blocks"
    __table_args__ = (CheckConstraint("blocker_id <> blocked_id", name="not_self"),)

    blocker_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    blocked_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    created_at: Mapped[datetime] = ts_created()


REPORT_TARGETS = ("user", "team", "competition", "application", "message")


class Report(Base):
    __tablename__ = "reports"
    __table_args__ = (
        choice("target_type", REPORT_TARGETS),
        choice("status", ("open", "actioned", "dismissed")),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    reporter_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    target_type: Mapped[str] = mapped_column(String(16))
    target_id: Mapped[uuid.UUID] = mapped_column()
    reason: Mapped[str] = mapped_column(String(48))
    details: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="open")
    handled_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    handled_note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = ts_created()
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        UniqueConstraint("user_id", "dedupe_key", name="uq_notifications_user_dedupe"),
        Index("ix_notifications_user_unread", "user_id", "read_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str | None] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(String(300))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    dedupe_key: Mapped[str] = mapped_column(String(200))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = ts_created()


class TeamMessage(Base):
    """A message in a team's own chat. Only active members can read or write; a member sees messages from the
    moment they joined (see conexus/services/chat.py). System messages record membership events."""

    __tablename__ = "team_messages"
    __table_args__ = (
        choice("kind", ("text", "system")),
        # A client retry with the same id returns the stored message instead of posting it twice.
        UniqueConstraint("team_id", "sender_id", "client_id", name="uq_team_messages_client"),
        Index("ix_team_messages_team_seq", "team_id", "seq"),
        CheckConstraint("char_length(body) BETWEEN 1 AND 2000", name="body_length"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    seq: Mapped[int] = mapped_column(BigInteger, Identity(), unique=True)
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"))
    sender_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(8), default="text")
    body: Mapped[str] = mapped_column(Text)
    client_id: Mapped[uuid.UUID | None] = mapped_column()
    created_at: Mapped[datetime] = ts_created()


class TeamChatRead(Base):
    __tablename__ = "team_chat_reads"

    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    last_read_seq: Mapped[int] = mapped_column(BigInteger, default=0)
