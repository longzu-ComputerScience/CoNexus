"""Organizer workflows: claim management of a competition, edit it once approved, see aggregate interest."""

from __future__ import annotations

from collections import Counter

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from conexus.api.competitions import get_competition
from conexus.api.deps import audit, current_user, verified_user
from conexus.competitions.editing import CompetitionEdit, apply_edit
from conexus.competitions.service import refresh_search
from conexus.competitions.views import card, detail
from conexus.db import get_db
from conexus.errors import AppError, conflict, forbidden
from conexus.ingestion.pipeline import _unique_slug
from conexus.ingestion.resolve import edition_year, series_key
from conexus.models import Competition, CompetitionInterest, OrganizerClaim, Team, User
from conexus.security import outreach_limit, rate_limit
from conexus.services import teams as team_svc
from conexus.skills.taxonomy import load_taxonomy

router = APIRouter(prefix="/api/organizer", tags=["organizer"])


class ClaimIn(BaseModel):
    competition_slug: str
    organization_name: str = Field(min_length=2, max_length=200)
    position: str | None = Field(default=None, max_length=120)
    work_email: EmailStr | None = None
    evidence: str = Field(min_length=20, max_length=3000)


@router.post("/claims", status_code=201)
def claim(body: ClaimIn, request: Request, user: User = Depends(verified_user), db: Session = Depends(get_db)):
    rate_limit(db, f"claim:{user.id}", limit=5, window_s=86400)
    comp = get_competition(db, body.competition_slug, user)
    if comp.managed_by_user_id:
        raise conflict("already_managed", "Cuộc thi đã có đơn vị quản lý được xác nhận.")
    if db.scalar(
        select(OrganizerClaim.id).where(
            OrganizerClaim.user_id == user.id,
            OrganizerClaim.competition_id == comp.id,
            OrganizerClaim.status == "pending",
        )
    ):
        raise conflict("pending", "Bạn đã gửi yêu cầu cho cuộc thi này.")
    c = OrganizerClaim(
        user_id=user.id,
        competition_id=comp.id,
        organization_name=body.organization_name,
        position=body.position,
        work_email=body.work_email,
        evidence=body.evidence,
    )
    db.add(c)
    audit(db, request, user, "organizer_claim.submitted", "competition", str(comp.id))
    db.commit()
    return {"id": str(c.id), "status": c.status}


@router.get("/claims")
def my_claims(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(OrganizerClaim, Competition)
        .join(Competition, Competition.id == OrganizerClaim.competition_id)
        .where(OrganizerClaim.user_id == user.id)
        .order_by(OrganizerClaim.created_at.desc())
    ).all()
    return {
        "claims": [
            {
                "id": str(c.id),
                "status": c.status,
                "review_note": c.review_note,
                "created_at": c.created_at.isoformat(),
                "competition": card(comp),
            }
            for c, comp in rows
        ]
    }


@router.get("/competitions")
def managed(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Competition).where(Competition.managed_by_user_id == user.id).order_by(Competition.updated_at.desc())
    ).all()
    return {"items": [card(c) for c in rows]}


def _managed(db: Session, slug: str, user: User) -> Competition:
    comp = db.scalar(select(Competition).where(Competition.slug == slug))
    if comp is None or comp.managed_by_user_id != user.id:
        raise forbidden("Bạn chưa được xác nhận quyền quản lý cuộc thi này.")
    return comp


@router.patch("/competitions/{slug}")
def edit(
    slug: str,
    body: CompetitionEdit,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    comp = _managed(db, slug, user)
    from conexus import jobs

    changes = apply_edit(db, comp, body, origin="organizer", user_id=user.id)
    significant = [c for c in changes if c.is_significant]
    if significant and comp.publication_state in ("published", "disputed"):
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(c.id) for c in significant]})
    audit(
        db,
        request,
        user,
        "competition.organizer_edit",
        "competition",
        str(comp.id),
        {"fields": sorted(body.model_dump(exclude_unset=True))},
    )
    db.commit()
    return detail(db, comp)


class NewCompetitionIn(CompetitionEdit):
    title: str = Field(min_length=4, max_length=300)


@router.post("/competitions", status_code=201)
def create(
    body: NewCompetitionIn, request: Request, user: User = Depends(verified_user), db: Session = Depends(get_db)
):
    """Organizer-created competitions wait for moderator review before they become public."""
    rate_limit(db, f"org-create:{user.id}", limit=outreach_limit(user, 10, 3), window_s=86400)
    if user.role not in ("organizer", "moderator", "admin"):
        raise AppError(403, "organizer_required", "Cần được xác nhận là đơn vị tổ chức trước khi đăng cuộc thi.")
    year = edition_year(body.title, body.registration_deadline.date if body.registration_deadline else None)
    comp = Competition(
        slug=_unique_slug(db, body.title, year),
        title=body.title,
        series_key=series_key(body.title),
        edition_year=year,
        data_origin="organizer",
        publication_state="review",
        managed_by_user_id=user.id,
        verification="unverified",
    )
    db.add(comp)
    db.flush()
    apply_edit(db, comp, body, origin="organizer", user_id=user.id)
    refresh_search(db, comp)
    audit(db, request, user, "competition.organizer_created", "competition", str(comp.id))
    db.commit()
    return detail(db, comp)


@router.get("/competitions/{slug}/insights")
def insights(slug: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Aggregates only: no names or contact details of participants are exposed to organizers."""
    comp = _managed(db, slug, user)
    interest = dict(
        db.execute(
            select(CompetitionInterest.status, func.count())
            .where(CompetitionInterest.competition_id == comp.id)
            .group_by(CompetitionInterest.status)
        ).all()
    )
    teams = dict(
        db.execute(select(Team.status, func.count()).where(Team.competition_id == comp.id).group_by(Team.status)).all()
    )
    # Seats still open per role across teams taking members now (a role's slots minus members assigned to it).
    roles = Counter()
    tax = load_taxonomy()
    open_teams = db.scalars(
        select(Team).where(Team.competition_id == comp.id, Team.recruitment_open.is_(True), Team.status == "forming")
    ).all()
    filled, team_roles = team_svc.seats(db, [t.id for t in open_teams])
    for t in open_teams:
        if not team_svc.is_recruiting(t, sum(filled.get(t.id, {}).values())):
            continue
        for r in team_roles.get(t.id, []):
            left = max(0, r.slots - filled.get(t.id, {}).get(r.id, 0))
            if left:
                roles[tax.roles[r.role_key].name_vi if r.role_key in tax.roles else r.title] += left
    return {"interest": interest, "teams": teams, "open_roles": roles.most_common(10)}
