from __future__ import annotations

import logging
from dataclasses import replace
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Header, Query, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import case, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.api.deps import current_user, optional_staff, optional_user, verification_pending, verified_user
from conexus.competitions.featured import pinned as pinned_competitions
from conexus.competitions.status import ACTIVE_STATUSES, local_now, status_of, status_sql
from conexus.competitions.views import card, counts, detail, poster_version, provenance
from conexus.db import get_db
from conexus.errors import AppError, not_found
from conexus.ingestion import pipeline
from conexus.matching.build import competition_rules, disputed_competitions, person_facts
from conexus.matching.eligibility import check_person
from conexus.matching.recommend import recommend_competitions, recommend_teams, unknown_reason
from conexus.matching.topics import CUSTOM_MAX, plan_json, resolve_topic
from conexus.models import (
    Competition,
    CompetitionInterest,
    CompetitionRound,
    PosterRendition,
    Profile,
    Team,
    TeamMember,
    User,
    Watch,
)
from conexus.models.community import INTEREST_STATUSES
from conexus.models.competitions import DISPLAYABLE_IMAGE_RIGHTS
from conexus.search.retrieval import Filters, category_counts, search
from conexus.security import outreach_limit, rate_limit
from conexus.services import teams as team_svc
from conexus.services.privacy import can_view_profile, is_blocked
from conexus.skills.profile import summarize
from conexus.skills.taxonomy import load_taxonomy

router = APIRouter(prefix="/api", tags=["competitions"])


def get_competition(db: Session, slug: str, viewer: User | None = None, staff: User | None = None) -> Competition:
    """A public competition, or an unpublished one for its organizer (site session) or a staff member previewing it
    (the admin portal's session, passed only by read endpoints)."""
    c = db.scalar(select(Competition).where(Competition.slug == slug))
    if c is None:
        raise not_found("Không tìm thấy cuộc thi")
    if c.publication_state not in ("published", "disputed"):
        privileged = staff is not None or (viewer is not None and c.managed_by_user_id == viewer.id)
        if not privileged:
            raise not_found("Không tìm thấy cuộc thi")
    return c


log = logging.getLogger(__name__)

# How many suggestions Discover shows above the list; those competitions are left out of the list itself.
DISCOVER_SUGGESTIONS = 3


def _suggestion(r: dict) -> dict:
    return {
        **card(r["competition"], status=r["status"]),
        "reasons": r["reasons"],
        "cautions": r["cautions"],
        "eligibility": r["eligibility"],
        "best_role": r["best_role"],
    }


@router.get("/competitions")
def list_competitions(
    db: Session = Depends(get_db),
    viewer: User | None = Depends(optional_user),
    q: str | None = Query(default=None, max_length=200),
    category: list[str] = Query(default=[]),
    mode: list[str] = Query(default=[]),
    city: list[str] = Query(default=[]),
    discipline: list[str] = Query(default=[]),
    status: Literal["active", "all", "open", "closing_soon", "upcoming", "closed", "ended"] = "active",
    deadline_before: date | None = None,
    team_size: str | None = Query(default=None, pattern=r"^(unknown|[1-9]|1[0-9]|20)$"),
    cross_university: bool | None = None,
    free: bool = False,
    recruiting: bool = False,
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=20, ge=1, le=50),
    suggest: bool = False,
    featured: bool = False,
):
    """`suggest=true` (Discover): for a signed-in viewer browsing without a query or filter, the response also carries
    the suggestions shown above the list, and the list leaves them out. If suggestions fail, the list is unchanged.

    `featured=true` (Discover): while browsing the default view, signed in or not, the response also carries the
    competitions an admin pinned. The suggestions and the list leave them out; `featured.listed` counts those the list
    would otherwise have held, so the page's total stays the number of matching competitions."""
    browsing = not (q or "").strip() and not (
        category or mode or city or discipline or deadline_before or team_size or cross_university or free or recruiting
    )
    suggestions: dict | None = None
    featured_out: dict | None = None
    exclude: set = set()
    if featured and browsing and status == "active":
        pins = [(c, status_of(c)) for c in pinned_competitions(db)]
        teams, pool = counts(db, [c.id for c, _ in pins])
        featured_out = {
            "items": [
                card(c, status=s, teams_recruiting=teams.get(c.id, 0), pool_size=pool.get(c.id, 0)) for c, s in pins
            ],
            # The default list holds open, upcoming and undated competitions (search's "active").
            "listed": sum(1 for _, s in pins if s in (*ACTIVE_STATUSES, "unknown")),
        }
        exclude = {c.id for c, _ in pins}
    if suggest and viewer is not None and browsing and status == "active":
        try:
            shown: list[dict] = []
            for r in recommend_competitions(db, viewer.id):
                if len(shown) == DISCOVER_SUGGESTIONS:
                    break
                if r["competition"].id in exclude:
                    continue
                if all(r["competition"].id != x["competition"].id for x in shown):
                    shown.append(r)
            suggestions = {"items": [_suggestion(r) for r in shown]}
            exclude |= {r["competition"].id for r in shown}
        except Exception:  # a recommender failure must not take the catalogue down with it
            log.exception("discover suggestions failed")
            db.rollback()
    f = Filters(
        categories=category,
        modes=mode,
        cities=city,
        status=status,
        deadline_before=deadline_before,
        team_size="unknown" if team_size == "unknown" else int(team_size) if team_size is not None else None,
        cross_university=cross_university,
        free=free,
        recruiting=recruiting,
        disciplines=discipline,
    )
    hits, total, parsed = search(db, q, f, page=page, page_size=page_size, exclude=exclude)
    # Nothing open matches: say whether closed or ended competitions do, so an empty page can tell "nothing like this
    # is open now" from "nothing like this at all". Computed only for an empty search, so it costs nothing otherwise.
    inactive_total = None
    if total == 0 and not browsing and f.status == "active":
        _, inactive_total, _ = search(db, q, replace(f, status="all"), page=1, page_size=1)
    teams, pool = counts(db, [h.competition.id for h in hits])
    return {
        "items": [
            {
                **card(
                    h.competition,
                    status=h.status,
                    teams_recruiting=teams.get(h.competition.id, 0),
                    pool_size=pool.get(h.competition.id, 0),
                ),
                "matched_by": h.matched_by,
                "unconfirmed": h.unconfirmed,
            }
            for h in hits
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
        "understood": parsed.chips,
        # Counts per category under the other filters, so chips that lead nowhere can be hidden. Only for browsing:
        # with a free-text query the result set is ranked, and counts of the unranked set would not match it.
        "category_counts": None if (q or "").strip() else category_counts(db, f),
        # null: not asked for, signed out, searching or filtering, or the recommender failed.
        "suggestions": suggestions,
        # null unless asked for on the default view: the pinned competitions shown above everything else.
        "featured": featured_out,
        # Only when a search or filter over open competitions found none: how many match in any status.
        "inactive_total": inactive_total,
    }


@router.get("/competitions/{slug}")
def get_detail(
    slug: str,
    compact: bool = False,
    db: Session = Depends(get_db),
    viewer: User | None = Depends(optional_user),
    staff: User | None = Depends(optional_staff),
):
    c = get_competition(db, slug, viewer, staff)
    out = detail(db, c, compact=compact, viewer_id=viewer.id if viewer else None)
    if viewer:
        # The viewer's interest, watch and team here, in one statement (each statement is a database round trip).
        watching = select(Watch.user_id).where(Watch.user_id == viewer.id, Watch.competition_id == c.id).exists()
        interest, my_team, watched = db.execute(
            select(CompetitionInterest, Team, watching)
            .select_from(User)
            .outerjoin(
                CompetitionInterest,
                (CompetitionInterest.user_id == User.id) & (CompetitionInterest.competition_id == c.id),
            )
            .outerjoin(
                TeamMember,
                (TeamMember.user_id == User.id) & (TeamMember.competition_id == c.id) & (TeamMember.status == "active"),
            )
            .outerjoin(Team, Team.id == TeamMember.team_id)
            .where(User.id == viewer.id)
            .limit(1)
        ).one()
        out["me"] = {
            "interest": {
                "status": interest.status,
                "visible_in_pool": interest.visible_in_pool,
                "desired_roles": interest.desired_roles,
                "note": interest.note,
            }
            if interest
            else None,
            "watching": bool(watched),
            "team": {"id": str(my_team.id), "name": my_team.name, "slug": my_team.slug} if my_team else None,
        }
    return out


@router.get("/competitions/{slug}/poster/{size}")
def poster(
    slug: str,
    size: Literal["thumb", "large"],
    v: int | None = None,
    if_none_match: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    """A stored, resized copy of a displayable poster. Never fetches anything: not an image proxy.

    Only the current versioned URL (`?v=`, from image_json) answers, so the bytes behind a URL never change. The
    cache is private (no shared cache may keep a copy we cannot purge) and fresh for a day, not a week and not
    `immutable`: a browser that already holds a copy can show it without asking until it goes stale, so a day is the
    bound on how long a withdrawn poster can linger on a device that kept an old page open. After that the browser
    revalidates with the ETag and gets 304 if the poster is still shown, 404 if it was withdrawn. New pages stop
    linking a withdrawn poster at once.
    """
    c = get_competition(db, slug)
    r = db.get(PosterRendition, (c.id, size))
    if (
        r is None
        or c.image_rights not in DISPLAYABLE_IMAGE_RIGHTS
        or r.source_url != c.image_url
        or v is None
        or v != poster_version(c)
    ):
        raise not_found("Không có ảnh")
    etag = f'"{size}-{v}"'
    headers = {"Cache-Control": POSTER_CACHE, "ETag": etag}
    if if_none_match and etag in (t.strip().removeprefix("W/") for t in if_none_match.split(",")):
        return Response(status_code=304, headers=headers)
    return Response(content=r.data, media_type=r.mime, headers={**headers, "Content-Disposition": "inline"})


POSTER_CACHE = "private, max-age=86400"


@router.get("/competitions/{slug}/role-plan")
def role_plan(
    slug: str,
    topic: str | None = Query(default=None, max_length=80),
    custom: str | None = Query(default=None, max_length=CUSTOM_MAX * 2),
    size: int | None = Query(default=None, ge=1, le=20),
    db: Session = Depends(get_db),
    viewer: User | None = Depends(optional_user),
    staff: User | None = Depends(optional_staff),
):
    """Roles for a team on one of the listed topics, the viewer's own topic, or none (the general plan)."""
    c = get_competition(db, slug, viewer, staff)
    if size and c.team_max and size > c.team_max:
        size = c.team_max
    return plan_json(db, c, resolve_topic(c, topic, custom), size)


@router.get("/competitions/{slug}/provenance")
def get_provenance(
    slug: str,
    db: Session = Depends(get_db),
    viewer: User | None = Depends(optional_user),
    staff: User | None = Depends(optional_staff),
):
    c = get_competition(db, slug, viewer, staff)
    return {"fields": provenance(db, c, include_candidates=staff is not None)}


@router.get("/competitions/{slug}/eligibility")
def my_eligibility(slug: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_competition(db, slug, user)
    res = check_person(
        competition_rules(db, c.id),
        person_facts(db, db.get(Profile, user.id)),
        disputed=c.id in disputed_competitions(db, [c.id]),
    )
    return res.as_json()


@router.get("/competitions/{slug}/glance")
def glance(slug: str, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)):
    """What the assistant says about a competition it is put down on, without a language model: what it is, who may
    enter, the work it asks for, what the sources do not state and, for a signed-in student, how their profile fits."""
    c = get_competition(db, slug, viewer)
    today = local_now().date()
    stage = db.scalar(
        select(CompetitionRound)
        .where(CompetitionRound.competition_id == c.id, CompetitionRound.ends_on >= today)
        .order_by(func.coalesce(CompetitionRound.starts_on, CompetitionRound.ends_on))
        .limit(1)
    )
    rules = competition_rules(db, c.id)
    out = {
        "slug": c.slug,
        "title": c.title,
        "status": status_of(c),
        "summary": c.overview or c.summary,
        "who": c.target_participants or next((r["raw_text"] for r in rules if r["raw_text"]), None),
        "roles": [r["title"] for r in plan_json(db, c, None, None)["roles"]][:4],
        "next_round": {
            "name": stage.name,
            "starts_on": stage.starts_on.isoformat() if stage.starts_on else None,
            "ends_on": stage.ends_on.isoformat(),
        }
        if stage
        else None,
        "me": None,
    }
    if viewer:
        prof = db.get(Profile, viewer.id)
        res = check_person(rules, person_facts(db, prof), disputed=c.id in disputed_competitions(db, [c.id]))
        fit = next(iter(recommend_competitions(db, viewer.id, 1, only=c)), None)
        out["me"] = {
            "eligibility": res.status,
            "why": next((r.message for r in res.rules if r.status == "not_met"), None)
            if res.status == "ineligible"
            else unknown_reason(res)
            if res.status == "unknown"
            else None,
            "role": fit["best_role"] if fit and fit["brought"] else None,
            "brought": fit["brought"] if fit else [],
            "lacking": fit["lacking"] if fit else [],
            "reasons": [r for r in fit["reasons"] if not r.startswith("Kỹ năng của bạn")][:1] if fit else [],
        }
    return out


@router.get("/competitions/{slug}/teams")
def recruiting_teams(slug: str, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)):
    """Public teams of a competition. `recruitment_open` = taking members now; `open_roles` = roles with a seat left
    (the slots a role has minus members assigned to it). Three queries whatever the number of teams."""
    c = get_competition(db, slug, viewer)
    teams = db.scalars(
        select(Team)
        .where(Team.competition_id == c.id, Team.status != "disbanded", Team.visibility == "public")
        .order_by(Team.created_at.desc())
    ).all()
    filled, roles = team_svc.seats(db, [t.id for t in teams])
    out = []
    for t in teams:
        n = sum(filled.get(t.id, {}).values())
        recruiting = team_svc.is_recruiting(t, n)
        openings = team_svc.role_openings(roles.get(t.id, []), filled.get(t.id, {}))
        out.append(
            {
                "id": str(t.id),
                "slug": t.slug,
                "name": t.name,
                "idea": t.idea,
                "members": n,
                "max_members": t.max_members,
                "recruitment_open": recruiting,
                "open_roles": [{"title": o["title"], "open": o["open"]} for o in openings if o["open"]]
                if recruiting
                else [],
            }
        )
    # Recruiting teams first, newest first within each group.
    out.sort(key=lambda x: not x["recruitment_open"])
    return {"teams": out}


@router.get("/competitions/{slug}/pool")
def interest_pool(slug: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """People who opted in to be found for this competition. Profiles still follow their own visibility."""
    c = get_competition(db, slug, user)
    tax = load_taxonomy()
    rows = db.execute(
        select(CompetitionInterest, Profile)
        .join(Profile, Profile.user_id == CompetitionInterest.user_id)
        .where(
            CompetitionInterest.competition_id == c.id,
            CompetitionInterest.visible_in_pool.is_(True),
            CompetitionInterest.status.in_(("seeking_team", "open_to_invites")),
        )
        .limit(200)
    ).all()
    out = []
    for interest, prof in rows:
        if prof.user_id == user.id or is_blocked(db, user.id, prof.user_id) or not can_view_profile(db, user, prof):
            continue
        top = summarize(db, prof.user_id, include_hidden=False)[:6]
        out.append(
            {
                "user_id": str(prof.user_id),
                "handle": prof.handle,
                "display_name": prof.display_name,
                "major": prof.major,
                "study_year": prof.study_year,
                "status": interest.status,
                "note": interest.note,
                "desired_roles": [
                    tax.roles[r].name_vi for r in (interest.desired_roles or prof.desired_roles or []) if r in tax.roles
                ],
                "top_skills": [{"name": s.skill.name_vi or s.skill.name_en, "support": s.support} for s in top],
                "student_verified": prof.student_verified_at is not None,
            }
        )
    return {"people": out}


class InterestIn(BaseModel):
    status: str = "interested"
    visible_in_pool: bool = False
    desired_roles: list[str] = Field(default_factory=list, max_length=4)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("status")
    @classmethod
    def _status(cls, v):
        if v not in INTEREST_STATUSES:
            raise ValueError("invalid status")
        return v

    @field_validator("desired_roles")
    @classmethod
    def _roles(cls, v):
        if any(r not in load_taxonomy().roles for r in v):
            raise ValueError("unknown role")
        return v


@router.put("/competitions/{slug}/interest")
def set_interest(slug: str, body: InterestIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_competition(db, slug, user)
    if body.visible_in_pool and verification_pending(user):
        raise AppError(403, "email_unverified", "Xác nhận email để xuất hiện trong danh sách tìm đội.")
    visible = body.visible_in_pool and body.status in ("seeking_team", "open_to_invites")
    db.execute(
        insert(CompetitionInterest)
        .values(
            user_id=user.id,
            competition_id=c.id,
            status=body.status,
            visible_in_pool=visible,
            desired_roles=body.desired_roles,
            note=body.note,
        )
        .on_conflict_do_update(
            index_elements=["user_id", "competition_id"],
            set_={
                "status": body.status,
                "visible_in_pool": visible,
                "desired_roles": body.desired_roles,
                "note": body.note,
            },
        )
    )
    db.commit()
    return {"status": body.status, "visible_in_pool": visible}


@router.delete("/competitions/{slug}/interest", status_code=204)
def clear_interest(slug: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_competition(db, slug, user)
    row = db.get(CompetitionInterest, (user.id, c.id))
    if row:
        db.delete(row)
        db.commit()
    return Response(status_code=204)


class WatchIn(BaseModel):
    notify_deadline: bool = True
    notify_changes: bool = True


@router.put("/competitions/{slug}/watch")
def watch(slug: str, body: WatchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_competition(db, slug, user)
    db.execute(
        insert(Watch)
        .values(user_id=user.id, competition_id=c.id, **body.model_dump())
        .on_conflict_do_update(index_elements=["user_id", "competition_id"], set_=body.model_dump())
    )
    db.commit()
    return {"watching": True}


@router.delete("/competitions/{slug}/watch", status_code=204)
def unwatch(slug: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_competition(db, slug, user)
    row = db.get(Watch, (user.id, c.id))
    if row:
        db.delete(row)
        db.commit()
    return Response(status_code=204)


@router.get("/me/watchlist")
def watchlist(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The competitions this person follows that they may still see: public ones, or ones they manage. A competition
    taken down keeps the watch (it comes back if it is published again) but is not listed. Those that can still be
    entered come first by deadline, then the rest, most recent first."""
    st = status_sql(local_now().date())
    active = st.in_(ACTIVE_STATUSES)
    rows = db.execute(
        select(Competition, st)
        .join(Watch, Watch.competition_id == Competition.id)
        .where(
            Watch.user_id == user.id,
            Competition.publication_state.in_(("published", "disputed")) | (Competition.managed_by_user_id == user.id),
        )
        .order_by(
            active.desc(),
            case((active, Competition.registration_deadline_on), else_=None).asc().nulls_last(),
            func.coalesce(Competition.event_ends_on, Competition.registration_deadline_on).desc().nulls_last(),
            Competition.id,
        )
    ).all()
    return {"items": [card(c, status=s) for c, s in rows]}


@router.get("/me/interests")
def my_interests(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(CompetitionInterest, Competition)
        .join(Competition, Competition.id == CompetitionInterest.competition_id)
        .where(CompetitionInterest.user_id == user.id)
    )
    rows = rows.all()
    teams, pool = counts(db, [c.id for _, c in rows])
    return {
        "items": [
            {
                **card(c, teams_recruiting=teams.get(c.id, 0), pool_size=pool.get(c.id, 0)),
                "interest": {"status": i.status, "visible_in_pool": i.visible_in_pool},
            }
            for i, c in rows
        ]
    }


@router.get("/me/recommendations")
def my_recommendations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"items": [_suggestion(r) for r in recommend_competitions(db, user.id)]}


@router.get("/competitions/{slug}/recommended-teams")
def teams_for_me(slug: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = get_competition(db, slug, user)
    recs = recommend_teams(db, user.id, c)
    return {
        "items": [
            {
                "team": {
                    "id": str(r["team"].id),
                    "slug": r["team"].slug,
                    "name": r["team"].name,
                    "idea": r["team"].idea,
                    "members": r["members"],
                    "max_members": r["team"].max_members,
                },
                "role": r["role"],
                "reasons": r["reasons"],
                "team_fit": r["team_fit"],
                "your_preference": r["your_preference"],
            }
            for r in recs
        ]
    }


class SubmissionIn(BaseModel):
    url: str | None = Field(default=None, max_length=1000, pattern=r"^https?://")
    text: str | None = Field(default=None, min_length=80, max_length=20_000)
    title: str | None = Field(default=None, max_length=300)
    # Where the pasted text was posted, on a site CoNexus may not read itself. Kept for the moderator, never fetched.
    posted_at: str | None = Field(
        default=None,
        max_length=700,
        pattern=r"^https?://(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.com|fb\.me|fb\.watch)/\S+$",
    )


@router.post("/submissions", status_code=202)
def submit(body: SubmissionIn, user: User = Depends(verified_user), db: Session = Depends(get_db)):
    rate_limit(db, f"submit:{user.id}", limit=outreach_limit(user, 15, 5), window_s=86400)
    if bool(body.url) == bool(body.text):
        raise AppError(422, "invalid_submission", "Gửi một liên kết hoặc nội dung thông báo.")
    if body.url:
        from conexus.ingestion import policy
        from conexus.ingestion.fetch import BlockedByPolicy, FetchError, assert_public_url

        try:
            with policy.registry(db, manual=True):
                policy.check(body.url, submitting=True)
            assert_public_url(body.url)
            doc = pipeline.submit_url(db, body.url, user.id)
        except BlockedByPolicy as exc:
            raise AppError(
                422, "url_not_allowed", "Liên kết không được phép. Bạn có thể gửi nội dung thông báo dạng văn bản."
            ) from exc
        except FetchError as exc:
            raise AppError(422, "url_unreachable", "Không truy cập được liên kết.") from exc
    else:
        doc = pipeline.submit_text(db, body.text, body.title, user.id, posted_at=body.posted_at)
    db.commit()
    return {"id": str(doc.id), "state": doc.state}


@router.get("/me/submissions")
def my_submissions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from conexus.models import SourceDocument

    rows = db.scalars(
        select(SourceDocument)
        .where(SourceDocument.submitted_by == user.id)
        .order_by(SourceDocument.first_seen_at.desc())
        .limit(50)
    )
    out = []
    for d in rows:
        comp = db.get(Competition, d.competition_id) if d.competition_id else None
        out.append(
            {
                "id": str(d.id),
                "url": None if d.url.startswith("submission:") else d.url,
                "title": d.title,
                "state": d.state,
                "classification": d.classification,
                "error": d.error,
                "competition": {"slug": comp.slug, "title": comp.title, "publication_state": comp.publication_state}
                if comp
                else None,
                "submitted_at": d.first_seen_at.isoformat(),
            }
        )
    return {"items": out}
