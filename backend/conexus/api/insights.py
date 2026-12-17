"""Admin dashboard, operations and analytics, plus the public event beacon.

The dashboard lists what needs a decision (review backlog, conflicts, failing sources, a stopped worker,
competitions published without a human look), not every count the database can produce.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.orm import Session

from conexus import analytics, jobs
from conexus.api.deps import audit, client_key, optional_user, require_role
from conexus.competitions.service import CRITICAL_FIELDS
from conexus.competitions.status import status_sql
from conexus.db import get_db, utcnow
from conexus.errors import AppError
from conexus.models import (
    Competition,
    CompetitionChange,
    Job,
    OrganizerClaim,
    Report,
    ReviewItem,
    Source,
    SourceDocument,
    User,
    WorkerHeartbeat,
)
from conexus.models.ops import SourceSyncRun
from conexus.security import rate_limit

public = APIRouter(tags=["analytics"])
router = APIRouter(prefix="/api/admin", tags=["admin"])
moderator = require_role("moderator")
admin_only = require_role("admin")

STALE_AFTER = timedelta(days=14)
WORKER_ALIVE = timedelta(minutes=2)  # loop workers beat every 30 s
DRAIN_RECENT = timedelta(hours=3)  # a scheduled drain counts as healthy for this long


# --------------------------------------------------------------------------------------------- event beacon
class EventIn(BaseModel):
    name: Literal["competition_view", "registration_click", "rules_click", "search"]
    competition: str | None = Field(default=None, max_length=300)  # slug
    visit: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{16,64}$")  # random per browser tab
    props: dict | None = None


@public.post("/api/events", status_code=204)
def collect(body: EventIn, request: Request, db: Session = Depends(get_db), user: User | None = Depends(optional_user)):
    """Always 204: the page never waits on or learns anything from analytics."""
    if analytics.is_automated(request.headers.get("user-agent"), request.headers):
        return Response(status_code=204)
    # A tab id deduplicates views. Only a session identity or trusted transport can own a rate-limit bucket.
    try:
        ip = client_key(request)
        actor = f"user:{user.id}" if user else f"ip:{ip}"
        rate_limit(db, f"events:{actor}", limit=60, window_s=60)
        rate_limit(db, f"events:{ip}", limit=3000, window_s=60)
    except AppError:
        return Response(status_code=204)
    comp = None
    if body.name != "search":
        if not body.competition:
            return Response(status_code=204)
        comp = db.scalar(
            select(Competition).where(
                Competition.slug == body.competition, Competition.publication_state.in_(("published", "disputed"))
            )
        )
        if comp is None:
            return Response(status_code=204)
    props = analytics.clean_search_props(body.props) if body.name == "search" else {}
    analytics.record(db, body.name, competition=comp, user=user, visit=body.visit, props=props)
    return Response(status_code=204)


# ------------------------------------------------------------------------------------------------ operations
def _first_line(err: str | None) -> str:
    line = (err or "").strip().split("\n")[0]
    return re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}", "…", line)[:160]


def worker_health(db: Session) -> dict:
    now = utcnow()
    beats = db.scalars(select(WorkerHeartbeat).order_by(WorkerHeartbeat.last_seen_at.desc()).limit(20)).all()
    alive = [b for b in beats if b.stopped_at is None and now - b.last_seen_at <= WORKER_ALIVE]
    last_drain = next((b for b in beats if b.mode == "drain"), None)
    if any(b.mode == "loop" for b in alive):
        state = "running"
    elif last_drain and now - last_drain.last_seen_at <= DRAIN_RECENT:
        state = "scheduled"
    elif beats:
        state = "stopped"
    else:
        state = "never_seen"
    return {
        "state": state,
        "overdue": not beats or now - beats[0].last_seen_at > DRAIN_RECENT,
        "workers": [
            {
                "worker_id": b.worker_id,
                "mode": b.mode,
                "started_at": b.started_at.isoformat(),
                "last_seen_at": b.last_seen_at.isoformat(),
                "stopped_at": b.stopped_at.isoformat() if b.stopped_at else None,
                "jobs_succeeded": b.jobs_succeeded,
                "jobs_failed": b.jobs_failed,
                "alive": b in alive,
            }
            for b in beats[:8]
        ],
    }


def queue_health(db: Session) -> dict:
    now = utcnow()
    due = (Job.status == "queued") & (Job.run_after <= now)
    oldest_due = db.scalar(select(func.min(Job.run_after)).where(due))
    since = now - timedelta(hours=24)
    failures = [
        {"kind": kind, "status": status, "error": _first_line(err), "count": n}
        for kind, status, err, n in db.execute(
            select(Job.kind, Job.status, func.min(Job.last_error), func.count())
            .where(Job.status.in_(("failed", "dead")), Job.finished_at >= since)
            .group_by(Job.kind, Job.status, func.split_part(Job.last_error, "\n", 1))
            .order_by(func.count().desc())
            .limit(10)
        )
    ]
    running = db.execute(
        select(Job.kind, Job.started_at, SourceDocument.title, Source.name)
        .outerjoin(SourceDocument, cast(SourceDocument.id, String) == Job.payload["document_id"].astext)
        .outerjoin(Source, cast(Source.id, String) == Job.payload["source_id"].astext)
        .where(Job.status == "running")
        .order_by(Job.started_at)
        .limit(3)
    ).all()
    waiting = dict(db.execute(select(Job.kind, func.count()).where(Job.status == "queued").group_by(Job.kind)).all())
    return {
        "now": [{"kind": k, "since": since_, "about": title or name} for k, since_, title, name in running],
        "waiting": waiting,
        "retrying": db.scalar(select(func.count()).where(Job.status == "queued", Job.attempts > 0)),
        "due": db.scalar(select(func.count()).where(due)),
        "oldest_due_minutes": round((now - oldest_due).total_seconds() / 60) if oldest_due else None,
        "running": db.scalar(select(func.count()).where(Job.status == "running")),
        "failed_24h": sum(f["count"] for f in failures),
        "failures_24h": failures,
        "dead_total": db.scalar(select(func.count()).where(Job.status == "dead")),
    }


def source_health(db: Session) -> list[dict]:
    now = utcnow()
    successful = SourceSyncRun.live & SourceSyncRun.error.is_(None)
    times = {
        sid: (last, discovery)
        for sid, last, discovery in db.execute(
            select(
                SourceSyncRun.source_id,
                func.max(SourceSyncRun.finished_at),
                func.max(SourceSyncRun.finished_at).filter(SourceSyncRun.new_urls > 0),
            )
            .where(successful)
            .group_by(SourceSyncRun.source_id)
        )
    }
    published = dict(
        db.execute(
            select(SourceDocument.source_id, func.count(func.distinct(Competition.id)))
            .join(Competition, Competition.id == SourceDocument.competition_id)
            .where(
                Competition.first_published_at >= now - timedelta(days=30),
                Competition.publication_state.in_(("published", "disputed")),
            )
            .group_by(SourceDocument.source_id)
        ).all()
    )
    rows = []
    for src in db.scalars(
        select(Source)
        .where(
            Source.access_method.in_(("rss", "html_list", "sitemap")),
            Source.status.in_(("active", "blocked")),
        )
        .order_by(Source.key)
    ):
        last, discovery = times.get(src.id, (None, None))
        rows.append(
            {
                "key": src.key,
                "name": src.name,
                "last_live": last,
                "last_discovery": discovery,
                "published_30d": published.get(src.id, 0),
                "interval_hours": src.effective_interval_hours,
                "next_run": (src.last_run_at or now) + timedelta(hours=src.effective_interval_hours),
                "overdue": now - (last or src.created_at) > timedelta(hours=2 * src.update_interval_hours),
                "blocked": src.status == "blocked",
                "failures": src.consecutive_failures,
            }
        )
    return rows


@router.get("/operations")
def operations(user: User = Depends(moderator), db: Session = Depends(get_db)):
    from conexus.ingestion.pipeline import CHANGE_LABELS_VI, _change_body, release_issue

    held = db.execute(
        select(CompetitionChange, Competition)
        .join(Competition, Competition.id == CompetitionChange.competition_id)
        .where(CompetitionChange.notification_review == "held")
        .order_by(CompetitionChange.detected_at)
    )
    return {
        "worker": worker_health(db),
        "queue": queue_health(db),
        "sources": source_health(db),
        "can_review": user.role == "admin",
        "held": [
            {
                "id": ch.id,
                "title": comp.title,
                "release_issue": release_issue(comp, ch),
                "kind": CHANGE_LABELS_VI.get(ch.kind, ch.kind),
                "detail": _change_body(ch),
                "at": ch.detected_at,
            }
            for ch, comp in held
        ],
    }


@router.post("/operations/changes/{change_id}/{decision}")
def decide_change(
    change_id: uuid.UUID,
    decision: Literal["release", "dismiss"],
    request: Request,
    user: User = Depends(admin_only),
    db: Session = Depends(get_db),
):
    change = db.get(CompetitionChange, change_id, with_for_update=True)
    if not change or change.notification_review != "held":
        raise AppError(409, "not_held", "Thay đổi không còn chờ duyệt.")
    if decision == "release":
        from conexus.ingestion.pipeline import release_issue

        comp = db.get(Competition, change.competition_id, with_for_update=True)
        if issue := release_issue(comp, change):
            raise AppError(409, "outdated_change", issue)
        newer = db.scalar(
            select(CompetitionChange.id)
            .where(
                CompetitionChange.competition_id == change.competition_id,
                CompetitionChange.field_name == change.field_name,
                CompetitionChange.detected_at > change.detected_at,
            )
            .limit(1)
        )
        if newer:
            raise AppError(409, "outdated_change", "Thông tin đã thay đổi hoặc cuộc thi không còn công khai.")
        jobs.enqueue(
            db, "notify.changes", {"change_ids": [str(change.id)], "approved": True}, dedupe_key=f"reviewed:{change.id}"
        )
        change.notification_review = "released"
    else:
        change.notification_review = "dismissed"
    audit(db, request, user, f"notification.{decision}", "competition_change", str(change.id))
    db.commit()
    return {"status": change.notification_review}


# ------------------------------------------------------------------------------------------------- dashboard
@router.get("/dashboard")
def dashboard(_: User = Depends(moderator), db: Session = Depends(get_db)):
    now = utcnow()
    status = status_sql()
    live = Competition.publication_state.in_(("published", "disputed"))
    open_review = ReviewItem.status == "open"
    by_kind = dict(db.execute(select(ReviewItem.kind, func.count()).where(open_review).group_by(ReviewItem.kind)).all())
    critical = db.scalar(
        select(func.count()).where(
            open_review,
            ReviewItem.kind == "field_conflict",
            ReviewItem.payload["field"].astext.in_(sorted(CRITICAL_FIELDS)),
        )
    )
    unreviewed_auto = select(Competition).where(
        Competition.publication_state == "published",
        Competition.data_origin == "ingested",
        Competition.verification == "unverified",
        status.not_in(("ended", "closed", "cancelled")),
    )
    failing = db.scalars(
        select(Source)
        .where(Source.status == "active", or_(Source.consecutive_failures > 0, Source.last_error.isnot(None)))
        .order_by(Source.consecutive_failures.desc())
    ).all()
    rights = func.coalesce(Competition.image_rights, "none")
    posters = dict(db.execute(select(rights, func.count()).where(live).group_by(rights)).all())
    week = now - timedelta(days=7)
    views = func.count().filter(analytics.AnalyticsEvent.name == "competition_view")
    traffic_now, traffic_prev = (
        db.scalar(
            select(views).where(
                analytics.AnalyticsEvent.internal.is_(False),
                analytics.AnalyticsEvent.occurred_at >= lo,
                analytics.AnalyticsEvent.occurred_at < hi,
            )
        )
        for lo, hi in ((week, now), (week - timedelta(days=7), week))
    )
    return {
        "competitions": {
            "published": db.scalar(select(func.count()).where(Competition.publication_state == "published")),
            "open": db.scalar(select(func.count()).where(live, status.in_(("open", "closing_soon")))),
            "upcoming": db.scalar(select(func.count()).where(live, status == "upcoming")),
            "awaiting_review": db.scalar(
                select(func.count()).where(Competition.publication_state.in_(("review", "draft")))
            ),
            "disputed": db.scalar(select(func.count()).where(Competition.publication_state == "disputed")),
            "stale": db.scalar(
                select(func.count()).where(
                    live,
                    status.not_in(("ended", "closed", "cancelled")),
                    or_(Competition.last_checked_at.is_(None), Competition.last_checked_at < now - STALE_AFTER),
                )
            ),
        },
        "review": {
            "open_by_kind": by_kind,
            "open_total": sum(by_kind.values()),
            "oldest_open_days": (
                (now - oldest).days
                if (oldest := db.scalar(select(func.min(ReviewItem.created_at)).where(open_review)))
                else None
            ),
            "critical_conflicts": critical,
            "reports_open": db.scalar(select(func.count()).select_from(Report).where(Report.status == "open")),
            "claims_pending": db.scalar(
                select(func.count()).select_from(OrganizerClaim).where(OrganizerClaim.status == "pending")
            ),
        },
        "auto_published_unreviewed": {
            "count": db.scalar(select(func.count()).select_from(unreviewed_auto.subquery())),
            "examples": [
                {"id": str(c.id), "slug": c.slug, "title": c.title}
                for c in db.scalars(unreviewed_auto.order_by(Competition.created_at.desc()).limit(5))
            ],
        },
        "sources_failing": [
            {"id": str(s.id), "name": s.name, "failures": s.consecutive_failures, "error": _first_line(s.last_error)}
            for s in failing
        ],
        "posters": posters,
        "worker": worker_health(db),
        "queue": queue_health(db),
        "users": {
            "total": db.scalar(select(func.count()).select_from(User)),
            "new_7d": db.scalar(select(func.count()).select_from(User).where(User.created_at >= week)),
        },
        "traffic": {"views_7d": traffic_now or 0, "views_prev_7d": traffic_prev or 0},
    }


PULSE_DAYS = 14
SYNCS_SHOWN = 12


@router.get("/pulse")
def pulse(_: User = Depends(moderator), db: Session = Depends(get_db)):
    """The dashboard's history and data quality, apart from /dashboard, which every admin page polls for its counts:
    work finished per day, the latest reads of each source, and what public competitions are still missing."""
    from conexus.competitions import completeness

    now = utcnow()
    today = (now + analytics.TZ_OFFSET).date()
    days = [today - timedelta(days=i) for i in range(PULSE_DAYS - 1, -1, -1)]
    since = now - timedelta(days=PULSE_DAYS)
    local_day = func.date(func.timezone("Asia/Ho_Chi_Minh", Job.finished_at))
    done: dict[date, dict[str, int]] = {}
    for day, state, n in db.execute(
        select(local_day, Job.status, func.count())
        .where(Job.finished_at >= since, Job.status.in_(("succeeded", "failed", "dead")))
        .group_by(local_day, Job.status)
    ):
        bucket = done.setdefault(day, {"succeeded": 0, "failed": 0})
        bucket["succeeded" if state == "succeeded" else "failed"] += n
    rank = func.row_number().over(partition_by=SourceSyncRun.source_id, order_by=SourceSyncRun.finished_at.desc())
    latest = (
        select(
            Source.key,
            SourceSyncRun.finished_at,
            SourceSyncRun.new_urls,
            SourceSyncRun.error,
            rank.label("n"),
        )
        .join(Source, Source.id == SourceSyncRun.source_id)
        .where(SourceSyncRun.live)
        .subquery()
    )
    syncs: dict[str, list[dict]] = {}
    for r in db.execute(select(latest).where(latest.c.n <= SYNCS_SHOWN).order_by(latest.c.finished_at)):
        syncs.setdefault(r.key, []).append(
            {"at": r.finished_at, "ok": r.error is None, "new_urls": r.new_urls, "error": _first_line(r.error) or None}
        )
    return {
        "jobs": [{"day": d.isoformat(), **done.get(d, {"succeeded": 0, "failed": 0})} for d in days],
        "sources": [{**s, "syncs": syncs.get(s["key"], [])} for s in source_health(db)],
        "completeness": completeness.summary(db),
    }


@router.get("/activity")
def activity_feed(_: User = Depends(moderator), db: Session = Depends(get_db)):
    """What the worker and the staff did lately, each source round with what came of the pages it found."""
    from conexus.ingestion import activity

    return {"events": activity.recent(db, utcnow())}


# ------------------------------------------------------------------------------------------------- analytics
@router.get("/analytics")
def analytics_summary(
    _: User = Depends(admin_only),
    db: Session = Depends(get_db),
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
):
    today = (utcnow() + analytics.TZ_OFFSET).date()
    end = end or today
    start = start or end - timedelta(days=29)
    if start > end or (end - start).days > 366:
        raise AppError(422, "invalid_range", "Khoảng thời gian không hợp lệ (tối đa 366 ngày).")
    return analytics.summary(db, start, end)
