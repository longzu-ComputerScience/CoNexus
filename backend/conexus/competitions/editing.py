"""Human edits of competitions (organizers and moderators), always recorded with provenance."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Literal

from pydantic import AliasChoices, BaseModel, Field, field_validator
from sqlalchemy import delete
from sqlalchemy.orm import Session

from conexus.competitions.service import build_summary, refresh_search
from conexus.db import utcnow
from conexus.errors import AppError
from conexus.ingestion.reconcile import record_human_value
from conexus.models import Competition, CompetitionRequirement, CompetitionRound, EligibilityRule
from conexus.models.competitions import CATEGORIES, ELIGIBILITY_KINDS


class DeadlineIn(BaseModel):
    date: date
    time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")


class TeamSizeIn(BaseModel):
    min: int | None = Field(default=None, ge=1, le=20)
    max: int | None = Field(default=None, ge=1, le=20)
    # One person may also enter alone. Kept only when teams need three or more; below that 1–max already says it.
    solo: bool = False

    def stored(self) -> dict:
        if self.solo and (self.min is None or self.min <= 2):
            return {"min": 1, "max": self.max}
        return {"min": self.min, "max": self.max, **({"solo": True} if self.solo else {})}


class ResourceIn(BaseModel):
    label: str = Field(default="", max_length=200)
    url: str = Field(max_length=600, pattern=r"^https?://[^\s/@]+(?:/[^\s]*)?$")


class PrizeTierIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    count: int | None = Field(default=None, ge=1, le=1000)
    value: str | None = Field(default=None, max_length=200)
    benefits: str | None = Field(default=None, max_length=600)
    track: str | None = Field(default=None, max_length=120)


class PrizeBreakdownIn(BaseModel):
    total: str | None = Field(default=None, max_length=120)
    tiers: list[PrizeTierIn] = Field(default_factory=list, max_length=20)


class RoundIn(BaseModel):
    kind: Literal["round", "submission", "results", "evaluation", "event", "training"] = "round"
    resource_url: str | None = Field(default=None, max_length=600, pattern=r"^https?://[^\s/@]+(?:/[^\s]*)?$")
    name: str = Field(min_length=1, max_length=200)
    starts_on: date | None = None
    ends_on: date | None = None
    mode: Literal["online", "offline", "hybrid", "unknown"] = "unknown"
    location: str | None = Field(default=None, max_length=300)
    instructions: str | None = Field(default=None, max_length=500)
    mandatory_attendance: bool | None = None
    deliverables: str | None = Field(default=None, max_length=600)
    resources: list[ResourceIn] | None = Field(default=None, max_length=6)
    schedule_status: Literal["planned", "tentative", "rescheduled", "actual"] | None = None
    # The detail view calls it "time"; the editor sends rounds back in that shape.
    time_text: str | None = Field(default=None, max_length=40, validation_alias=AliasChoices("time_text", "time"))


class RuleIn(BaseModel):
    kind: str
    params: dict = Field(default_factory=dict)
    raw_text: str | None = Field(default=None, max_length=1000)

    @field_validator("kind")
    @classmethod
    def _k(cls, v):
        if v not in ELIGIBILITY_KINDS:
            raise ValueError("unknown rule kind")
        return v


class RequirementIn(BaseModel):
    role_key: str | None = None
    skill_id: int | None = None
    importance: Literal["critical", "important", "nice"] = "important"
    rationale: str | None = Field(default=None, max_length=500)


class ImageIn(BaseModel):
    """A cover image the editor may show: their own poster, reuse permission on record, or (moderators only) the
    candidate the source page publishes, accepted as a source preview (shown as our resized copy, credited)."""

    url: str = Field(max_length=600, pattern=r"^https://[^\s/@]+\.[^\s/@]+/\S+$")
    alt: str = Field(min_length=3, max_length=300)
    rights: Literal["organizer_provided", "permission_granted", "source_preview"]
    source_url: str | None = Field(default=None, max_length=1000, pattern=r"^https?://\S+$")

    @field_validator("url")
    @classmethod
    def _public_host(cls, v):
        host = v.split("/", 3)[2].split(":")[0].lower()
        if host == "localhost" or host.endswith((".local", ".internal")) or host.replace(".", "").isdigit():
            raise ValueError("image must be served from a public host name")
        return v


class EntryFormIn(BaseModel):
    label: str = Field(min_length=2, max_length=280)
    url: str = Field(max_length=600, pattern=r"^https?://[^\s/@]+(?:/[^\s]*)?$")


class CompetitionEdit(BaseModel):
    entry_forms: list[EntryFormIn] | None = Field(default=None, max_length=8)
    overview: str | None = Field(default=None, max_length=1200)
    image: ImageIn | None = None
    title: str | None = Field(default=None, min_length=4, max_length=300)
    organizer_name: str | None = Field(default=None, max_length=300)
    categories: list[str] | None = None
    target_participants: str | None = Field(default=None, max_length=2000)
    participation_mode: Literal["online", "offline", "hybrid", "unknown"] | None = None
    venue_city: str | None = Field(default=None, max_length=80)
    venue_detail: str | None = Field(default=None, max_length=300)
    geographic_scope: Literal["city", "regional", "national", "international", "unknown"] | None = None
    team_size: TeamSizeIn | None = None
    cross_university: Literal["allowed", "same_institution_only", "unknown"] | None = None
    registration_deadline: DeadlineIn | None = None
    registration_opens_on: date | None = None
    event_starts_on: date | None = None
    event_ends_on: date | None = None
    fee_vnd: int | None = Field(default=None, ge=0)
    fee_text: str | None = Field(default=None, max_length=300)
    prize_text: str | None = Field(default=None, max_length=2000)
    prize_breakdown: PrizeBreakdownIn | None = None
    prize_total_vnd: int | None = Field(default=None, ge=0)
    registration_url: str | None = Field(default=None, max_length=600, pattern=r"^https?://")
    rules_url: str | None = Field(default=None, max_length=600, pattern=r"^https?://")
    official_url: str | None = Field(default=None, max_length=600, pattern=r"^https?://")
    deliverables: str | None = Field(default=None, max_length=3000)
    judging_criteria: str | None = Field(default=None, max_length=3000)
    rounds: list[RoundIn] | None = Field(default=None, max_length=10)
    eligibility_rules: list[RuleIn] | None = Field(default=None, max_length=15)
    requirements: list[RequirementIn] | None = Field(default=None, max_length=25)

    @field_validator("categories")
    @classmethod
    def _cats(cls, v):
        if v is not None and any(c not in CATEGORIES for c in v):
            raise ValueError("unknown category")
        return v


SCALARS = (
    "entry_forms",
    "prize_breakdown",
    "overview",
    "title",
    "organizer_name",
    "categories",
    "target_participants",
    "participation_mode",
    "venue_city",
    "venue_detail",
    "geographic_scope",
    "cross_university",
    "fee_vnd",
    "fee_text",
    "prize_text",
    "prize_total_vnd",
    "registration_url",
    "rules_url",
    "official_url",
    "deliverables",
    "judging_criteria",
)
DATES = ("registration_opens_on", "event_starts_on", "event_ends_on")


def set_image(comp: Competition, image: ImageIn | None, *, origin: str) -> None:
    """Set or clear the cover image. An organizer can only vouch for their own material."""
    if image is None and comp.image_rights in ("unreviewed", "source_preview"):
        # Declining a suggestion, or removing a source preview, is remembered, so the next crawl of the same page
        # does not bring the same image back (posters.schedule drops its copies).
        comp.image_rights, comp.image_rights_basis = "rejected", None
    elif image is None:
        comp.image_url = comp.image_alt = comp.image_source_url = comp.image_origin = comp.image_rights = None
        comp.image_rights_basis = None
    else:
        candidate_url, candidate_page = comp.image_url, comp.image_source_url if comp.image_origin == "source" else None
        comp.image_url, comp.image_alt, comp.image_source_url = image.url, image.alt.strip(), image.source_url
        comp.image_origin = "organizer" if origin == "organizer" else "moderator"
        if origin == "organizer":
            comp.image_rights, comp.image_rights_basis = "organizer_provided", "organizer"
        elif image.rights == "source_preview":
            # Only the candidate this page itself published: a preview is credited to that page, so it cannot be
            # an image from somewhere else.
            if image.url != candidate_url or not candidate_page:
                raise AppError(422, "not_the_source_image", "Ảnh xem trước phải là ảnh do trang nguồn công bố.")
            comp.image_origin, comp.image_source_url = "source", candidate_page
            comp.image_rights, comp.image_rights_basis = "source_preview", "source_preview:moderator"
        else:
            comp.image_rights, comp.image_rights_basis = image.rights, "moderator"
    comp.image_updated_at = utcnow()


def apply_edit(db: Session, comp: Competition, body: CompetitionEdit, *, origin: str, user_id: uuid.UUID) -> list:
    data = body.model_dump(exclude_unset=True)
    changes = []
    for name in SCALARS:
        if name in data:
            changes.append(record_human_value(db, comp, name, data[name], origin=origin, user_id=user_id))
    for name in DATES:
        if name in data:
            v = data[name]
            changes.append(
                record_human_value(db, comp, name, v.isoformat() if v else None, origin=origin, user_id=user_id)
            )
    if "registration_deadline" in data:
        d = data["registration_deadline"]
        v = {"date": d["date"].isoformat(), "time": f"{d['time']}:00" if d.get("time") else None} if d else None
        changes.append(record_human_value(db, comp, "registration_deadline", v, origin=origin, user_id=user_id))
    if "team_size" in data:
        v = body.team_size.stored() if body.team_size else None
        changes.append(record_human_value(db, comp, "team_size", v, origin=origin, user_id=user_id))
    if "image" in data:
        set_image(comp, body.image, origin=origin)
        from conexus.competitions import posters

        posters.schedule(db, comp)  # resized copies for a displayable image; old copies dropped either way
    if body.rounds is not None:
        comp.rounds_edited = True
        comp.rounds.clear()
        db.flush()
        for i, r in enumerate(body.rounds):
            comp.rounds.append(CompetitionRound(position=i, **r.model_dump()))
    if body.eligibility_rules is not None:
        comp.eligibility_edited = True
        db.execute(delete(EligibilityRule).where(EligibilityRule.competition_id == comp.id))
        for r in body.eligibility_rules:
            db.add(
                EligibilityRule(
                    competition_id=comp.id, kind=r.kind, params=r.params, raw_text=r.raw_text, origin="official"
                )
            )
    if body.requirements is not None:
        db.execute(
            delete(CompetitionRequirement).where(
                CompetitionRequirement.competition_id == comp.id, CompetitionRequirement.origin == "organizer"
            )
        )
        for r in body.requirements:
            if r.role_key or r.skill_id:
                db.add(CompetitionRequirement(competition_id=comp.id, origin="organizer", **r.model_dump()))
    comp.summary = build_summary(comp)
    db.flush()
    refresh_search(db, comp, with_embedding=False)
    return [c for c in changes if c is not None]
