import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from conexus.db import Base, choice, ts_created, ts_updated, uuid_pk

SKILL_DOMAINS = (
    "software",
    "ai_data",
    "engineering",
    "design",
    "business",
    "finance",
    "marketing",
    "research",
    "communication",
    "science",
    "management",
    "other",
)


class Skill(Base):
    __tablename__ = "skills"
    __table_args__ = (choice("domain", SKILL_DOMAINS),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(80), unique=True)
    name_en: Mapped[str] = mapped_column(String(120))
    name_vi: Mapped[str | None] = mapped_column(String(120))
    domain: Mapped[str] = mapped_column(String(32))
    # "area" = broad competency (Machine Learning), "tool" = concrete technology (PyTorch), "practice" = method.
    kind: Mapped[str] = mapped_column(String(16), default="area")
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("skills.id"))
    esco_uri: Mapped[str | None] = mapped_column(String(300))
    taxonomy_version: Mapped[str] = mapped_column(String(16))

    parent: Mapped["Skill | None"] = relationship(remote_side="Skill.id")


class SkillAlias(Base):
    __tablename__ = "skill_aliases"
    __table_args__ = (UniqueConstraint("normalized", "skill_id", name="uq_skill_aliases_normalized_skill"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), index=True)
    alias: Mapped[str] = mapped_column(String(120))
    normalized: Mapped[str] = mapped_column(String(120), index=True)
    lang: Mapped[str] = mapped_column(String(8), default="en")


class SkillRelation(Base):
    """Non-hierarchical 'related' links (e.g. React <-> Next.js), used for partial credit in matching."""

    __tablename__ = "skill_relations"

    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)
    related_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)
    weight: Mapped[float] = mapped_column(Float, default=0.5)


PROJECT_SOURCES = ("manual", "github")


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (choice("source", PROJECT_SOURCES),)

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str | None] = mapped_column(String(500))
    user_role: Mapped[str | None] = mapped_column(String(120))
    team_size: Mapped[int | None] = mapped_column(Integer)
    started_on: Mapped[date | None] = mapped_column(Date)
    ended_on: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(16), default="manual")
    github_repo_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("github_repos.id", ondelete="SET NULL"))
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()


class GithubRepo(Base):
    __tablename__ = "github_repos"
    __table_args__ = (UniqueConstraint("user_id", "full_name", name="uq_github_repos_user_full_name"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    github_id: Mapped[int] = mapped_column(Integer)
    full_name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    html_url: Mapped[str] = mapped_column(String(300))
    is_fork: Mapped[bool] = mapped_column(Boolean, default=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    is_template: Mapped[bool] = mapped_column(Boolean, default=False)
    is_private: Mapped[bool] = mapped_column(Boolean, default=False)
    owner_login: Mapped[str] = mapped_column(String(100))
    default_branch: Mapped[str | None] = mapped_column(String(100))
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    selected: Mapped[bool] = mapped_column(Boolean, default=False)
    # Commit SHA of the last analysed tree; re-analysis is skipped when unchanged.
    analyzed_sha: Mapped[str | None] = mapped_column(String(64))
    analysis_status: Mapped[str] = mapped_column(String(16), default="idle")
    analysis_error: Mapped[str | None] = mapped_column(Text)
    analysis_summary: Mapped[dict] = mapped_column(JSONB, default=dict)
    analyzed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


EVIDENCE_SOURCES = (
    "self_reported",
    "project_description",
    "cv",
    "portfolio",
    "github_manifest",
    "github_config",
    "github_language",
    "github_code",
    "github_contribution",
)
# Ordered from weakest to strongest. This is about how well a claim is supported, not proficiency.
EVIDENCE_STRENGTHS = ("claimed", "mentioned", "present_in_project", "used_by_user", "demonstrated")
EVIDENCE_STATUSES = ("suggested", "confirmed", "rejected", "hidden")


class SkillEvidence(Base):
    __tablename__ = "skill_evidence"
    __table_args__ = (
        choice("source_type", EVIDENCE_SOURCES),
        choice("strength", EVIDENCE_STRENGTHS),
        choice("status", EVIDENCE_STATUSES),
        # One row per (user, skill, source, locator); re-analysis updates instead of duplicating.
        Index(
            "uq_skill_evidence_identity",
            "user_id",
            "skill_id",
            "source_type",
            "locator",
            unique=True,
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id"), index=True)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    source_type: Mapped[str] = mapped_column(String(32))
    # Stable identifier of where the evidence came from, e.g. "repo:owner/name:package.json" or "profile".
    locator: Mapped[str] = mapped_column(String(400))
    strength: Mapped[str] = mapped_column(String(24))
    detail: Mapped[dict] = mapped_column(JSONB, default=dict)
    excerpt: Mapped[str | None] = mapped_column(Text)
    extraction_method: Mapped[str] = mapped_column(String(48))
    confidence: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(16), default="suggested")
    created_at: Mapped[datetime] = ts_created()
    updated_at: Mapped[datetime] = ts_updated()

    skill: Mapped[Skill] = relationship()
    project: Mapped[Project | None] = relationship()


SELF_LEVELS = ("beginner", "intermediate", "advanced")


class UserSkill(Base):
    """User-level stance on a skill: self-declared level and visibility. Evidence lives in SkillEvidence."""

    __tablename__ = "user_skills"
    __table_args__ = (choice("self_level", SELF_LEVELS + ("unspecified",)),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id"), primary_key=True)
    self_level: Mapped[str] = mapped_column(String(16), default="unspecified")
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    is_rejected: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = ts_updated()

    skill: Mapped[Skill] = relationship()


Index("ix_skill_evidence_user_status", SkillEvidence.user_id, SkillEvidence.status)
Index(
    "ix_skill_aliases_normalized_trgm",
    SkillAlias.normalized,
    postgresql_using="gin",
    postgresql_ops={"normalized": "gin_trgm_ops"},
)
