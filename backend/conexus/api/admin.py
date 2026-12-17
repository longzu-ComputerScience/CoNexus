"""Moderation and operations. Every mutating action is authorised by role and written to the audit log."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, selectinload

from conexus import jobs
from conexus.api.deps import audit, require_role
from conexus.competitions import completeness, featured, image_relevance
from conexus.competitions.editing import CompetitionEdit, apply_edit
from conexus.competitions.service import CRITICAL_FIELDS, refresh_search
from conexus.competitions.views import card, detail, provenance
from conexus.db import get_db, utcnow
from conexus.errors import AppError, not_found
from conexus.ingestion.reconcile import record_human_value
from conexus.models import (
    AuditEvent,
    Competition,
    CompetitionChange,
    CompetitionInterest,
    FieldValue,
    Job,
    OrganizerClaim,
    Profile,
    Report,
    ReviewItem,
    Source,
    SourceDocument,
    Team,
    TeamMember,
    User,
    UserSession,
    Watch,
)
from conexus.models.competitions import PUBLIC_STATES
from conexus.notify import notify

router = APIRouter(prefix="/api/admin", tags=["admin"])
moderator = require_role("moderator")
admin_only = require_role("admin")


@router.get("/overview")
def overview(_: User = Depends(moderator), db: Session = Depends(get_db)):
    def grouped(col, model):
        return dict(db.execute(select(col, func.count()).select_from(model).group_by(col)).all())

    return {
        "competitions": grouped(Competition.publication_state, Competition),
        "review": dict(
            db.execute(
                select(ReviewItem.kind, func.count()).where(ReviewItem.status == "open").group_by(ReviewItem.kind)
            ).all()
        ),
        "jobs": grouped(Job.status, Job),
        "sources": grouped(Source.status, Source),
        "documents": grouped(SourceDocument.classification, SourceDocument),
        "reports_open": db.scalar(select(func.count()).select_from(Report).where(Report.status == "open")),
        "claims_pending": db.scalar(
            select(func.count()).select_from(OrganizerClaim).where(OrganizerClaim.status == "pending")
        ),
        "users": db.scalar(select(func.count()).select_from(User)),
    }


# ----------------------------------------------------------------------------------------------- sources & jobs
def _source_payload(s: Source) -> dict:
    return {
        "id": str(s.id),
        "key": s.key,
        "name": s.name,
        "homepage": s.homepage,
        "domain": s.domain,
        "source_type": s.source_type,
        "access_method": s.access_method,
        "reliability": s.reliability,
        "permission": s.permission,
        "permission_note": s.permission_note,
        "image_policy": s.image_policy,
        "image_policy_note": s.image_policy_note,
        "status": s.status,
        "crawl_delay_s": s.crawl_delay_s,
        "update_interval_hours": s.update_interval_hours,
        "last_run_at": s.last_run_at.isoformat() if s.last_run_at else None,
        "last_success_at": s.last_success_at.isoformat() if s.last_success_at else None,
        "last_error": s.last_error,
        "consecutive_failures": s.consecutive_failures,
        "total_documents": s.total_documents,
        "categories": s.categories,
    }


@router.get("/sources")
def list_sources(_: User = Depends(moderator), db: Session = Depends(get_db)):
    rows = db.scalars(select(Source).order_by(Source.name)).all()
    stats = dict(
        db.execute(
            select(SourceDocument.source_id, func.count())
            .where(SourceDocument.competition_id.is_not(None))
            .group_by(SourceDocument.source_id)
        ).all()
    )
    return {"sources": [{**_source_payload(s), "linked_competitions": stats.get(s.id, 0)} for s in rows]}


class SourcePatch(BaseModel):
    status: Literal["active", "paused", "blocked", "disabled"] | None = None
    crawl_delay_s: float | None = Field(default=None, ge=1, le=120)
    update_interval_hours: int | None = Field(default=None, ge=1, le=24 * 30)
    permission: (
        Literal["robots_allowed", "terms_allowed", "permission_granted", "manual_only", "prohibited", "unverified"]
        | None
    ) = None
    permission_note: str | None = Field(default=None, max_length=2000)
    # Reuse permission for the images on the organiser's own site, with the evidence (who granted it, when, where),
    # or no previews from this source at all (its terms forbid it, or the site asked).
    image_policy: Literal["none", "reuse_granted", "no_preview"] | None = None
    image_policy_note: str | None = Field(default=None, max_length=2000)


def _apply_image_policy(db: Session, src: Source) -> int:
    """Bring existing images in line with the source's policy: revoking returns images approved on its basis to
    review; granting approves candidates already found on that site (the same scope as for new pages)."""
    from conexus.competitions import posters
    from conexus.ingestion.pipeline import image_policy_granted

    basis = f"source_policy:{src.key}"
    changed = 0
    if src.image_policy == "no_preview":
        # Previews from this site stop at once; the images stay as candidates in case the policy changes.
        for comp in db.scalars(select(Competition).where(Competition.image_rights == "source_preview")):
            if posters.source_for(db, comp.image_source_url) is src:
                comp.image_rights, comp.image_rights_basis = "unreviewed", None
                posters.clear(db, comp)
                changed += 1
    elif src.image_policy == "none":
        # Previews refused earlier may be checked again.
        for comp in db.scalars(select(Competition).where(Competition.image_rights == "unreviewed")):
            if posters.source_for(db, comp.image_source_url) is src:
                posters.schedule(db, comp)
    if src.image_policy != "reuse_granted":
        for comp in db.scalars(select(Competition).where(Competition.image_rights_basis == basis)):
            comp.image_rights, comp.image_rights_basis = "unreviewed", None
            posters.schedule(db, comp)
            changed += 1
        return changed
    for comp in db.scalars(select(Competition).where(Competition.image_rights == "unreviewed")):
        if (
            comp.image_url
            and comp.image_source_url
            and image_policy_granted(src, comp.image_url, comp.image_source_url)
        ):
            comp.image_rights, comp.image_rights_basis = "permission_granted", basis
            comp.image_alt = comp.image_alt or f"Ảnh giới thiệu {comp.title}"[:300]
            posters.schedule(db, comp)
            changed += 1
    return changed


@router.patch("/sources/{source_id}")
def update_source(
    source_id: uuid.UUID,
    body: SourcePatch,
    request: Request,
    user: User = Depends(admin_only),
    db: Session = Depends(get_db),
):
    src = db.get(Source, source_id)
    if src is None:
        raise not_found()
    data = body.model_dump(exclude_unset=True)
    if data.get("image_policy") == "reuse_granted":
        if src.reliability != "official":
            raise AppError(
                422, "not_official", "Chỉ ghi nhận quyền dùng ảnh cho nguồn là website chính thức của ban tổ chức."
            )
        if len((data.get("image_policy_note") or src.image_policy_note or "").strip()) < 20:
            raise AppError(
                422,
                "evidence_required",
                "Ghi rõ căn cứ cấp quyền (ai cấp, khi nào, văn bản hoặc đường dẫn) trước khi bật.",
            )
    for k, v in data.items():
        setattr(src, k, v)
    if "image_policy" in data:
        data["images_changed"] = _apply_image_policy(db, src)
    audit(db, request, user, "source.updated", "source", str(src.id), data)
    db.commit()
    return _source_payload(src)


@router.post("/sources/{source_id}/sync")
def sync_now(source_id: uuid.UUID, request: Request, user: User = Depends(moderator), db: Session = Depends(get_db)):
    src = db.get(Source, source_id)
    if src is None:
        raise not_found()
    if src.status != "active" or src.access_method == "manual":
        raise AppError(422, "source_inactive", "Nguồn không ở trạng thái thu thập tự động.")
    queued = jobs.enqueue(db, "source.sync", {"source_id": str(src.id)}, dedupe_key=f"sync:{src.id}", priority=10)
    audit(db, request, user, "source.sync_requested", "source", str(src.id))
    db.commit()
    return {"queued": queued}


@router.get("/jobs")
def list_jobs(
    _: User = Depends(moderator),
    db: Session = Depends(get_db),
    status: str | None = None,
    kind: str | None = None,
    limit: int = Query(default=100, le=300),
):
    q = select(Job)
    if status:
        q = q.where(Job.status == status)
    if kind:
        q = q.where(Job.kind == kind)
    rows = db.scalars(q.order_by(Job.created_at.desc()).limit(limit)).all()
    return {
        "jobs": [
            {
                "id": str(j.id),
                "kind": j.kind,
                "status": j.status,
                "attempts": j.attempts,
                "max_attempts": j.max_attempts,
                "payload": j.payload,
                "last_error": (j.last_error or "")[:600],
                "result": j.result,
                "created_at": j.created_at.isoformat(),
                "finished_at": j.finished_at.isoformat() if j.finished_at else None,
                "run_after": j.run_after.isoformat(),
            }
            for j in rows
        ]
    }


@router.post("/jobs/{job_id}/retry")
def retry_job(job_id: uuid.UUID, request: Request, user: User = Depends(moderator), db: Session = Depends(get_db)):
    job = db.get(Job, job_id)
    if job is None or job.status not in ("failed", "dead"):
        raise AppError(422, "not_retryable", "Chỉ thử lại được tác vụ đã thất bại.")
    audit(db, request, user, "job.retried", "job", str(job.id))
    requeued = jobs.retry(db, job)
    db.commit()  # keep the audit record even when an equivalent job is already queued
    return {"ok": True, "requeued": requeued}


# ----------------------------------------------------------------------------------------------- review queue
def _review_payload(db: Session, r: ReviewItem) -> dict:
    doc = db.get(SourceDocument, r.document_id) if r.document_id else None
    comp = db.get(Competition, r.competition_id) if r.competition_id else None
    return {
        "id": str(r.id),
        "kind": r.kind,
        "status": r.status,
        "summary": r.summary,
        "payload": r.payload,
        "created_at": r.created_at.isoformat(),
        "document": {
            "id": str(doc.id),
            "url": doc.url,
            "title": doc.title,
            "classification": doc.classification,
            # What the queue shows; the stored reading also holds the model's raw answer, many times this size.
            "extraction": {"fields": (doc.extraction or {}).get("fields", {})},
            "source": doc.source.name if doc.source else None,
            "published_at": doc.published_at.isoformat() if doc.published_at else None,
        }
        if doc
        else None,
        "competition": {"id": str(comp.id), "slug": comp.slug, "title": comp.title} if comp else None,
        "resolution": r.resolution,
    }


def review_priority():
    """1 = a disputed deadline/eligibility/registration fact that students act on, 2 = decisions that change what is
    published (other conflicts, duplicates, contributions, claims, reports), 3 = is this page a competition at all."""
    critical = (ReviewItem.kind == "field_conflict") & ReviewItem.payload["field"].astext.in_(sorted(CRITICAL_FIELDS))
    return case(
        (critical, 1),
        (ReviewItem.kind.in_(("field_conflict", "duplicate_candidate", "submission", "organizer_claim", "report")), 2),
        else_=3,
    )


PRIORITY_NAME = {1: "high", 2: "normal", 3: "low"}


@router.get("/review")
def review_queue(
    _: User = Depends(moderator),
    db: Session = Depends(get_db),
    status: str = "open",
    kind: str | None = None,
    priority: Literal["high", "normal", "low"] | None = None,
    limit: int = Query(default=50, le=200),
    offset: int = Query(default=0, ge=0),
):
    """Highest priority first, then the item that has waited longest."""
    prio = review_priority()
    base = select(ReviewItem.id).where(ReviewItem.status == status)
    if kind:
        base = base.where(ReviewItem.kind == kind)
    counts = {
        PRIORITY_NAME[p]: n
        for p, n in db.execute(select(prio, func.count()).where(ReviewItem.id.in_(base)).group_by(prio)).all()
    }
    q = select(ReviewItem, prio).where(ReviewItem.id.in_(base))
    if priority:
        q = q.where(prio == {v: k for k, v in PRIORITY_NAME.items()}[priority])
    rows = db.execute(q.order_by(prio, ReviewItem.created_at.asc()).offset(offset).limit(limit)).all()
    # Loaded together: _review_payload then finds them in the session instead of asking for each one.
    doc_ids = {r.document_id for r, _ in rows if r.document_id}
    comp_ids = {r.competition_id for r, _ in rows if r.competition_id}
    loaded = (
        db.scalars(
            select(SourceDocument).options(selectinload(SourceDocument.source)).where(SourceDocument.id.in_(doc_ids))
        ).all(),
        db.scalars(select(Competition).where(Competition.id.in_(comp_ids))).all(),
    )
    items = [{**_review_payload(db, r), "priority": PRIORITY_NAME[p]} for r, p in rows]
    del loaded  # the session only keeps what something still refers to
    return {
        "items": items,
        "counts": counts,
        "total": sum(counts.values()) if not priority else counts.get(priority, 0),
    }


class ResolveIn(BaseModel):
    action: Literal["attach", "create_new", "approve_as_competition", "accept_value", "keep_current", "dismiss"]
    competition_id: uuid.UUID | None = None
    field_value_id: uuid.UUID | None = None
    note: str | None = Field(default=None, max_length=1000)


@router.post("/review/{item_id}/resolve")
def resolve_item(
    item_id: uuid.UUID,
    body: ResolveIn,
    request: Request,
    user: User = Depends(moderator),
    db: Session = Depends(get_db),
):
    item = db.get(ReviewItem, item_id)
    if item is None or item.status != "open":
        raise AppError(422, "not_open", "Mục này đã được xử lý.")
    doc = db.get(SourceDocument, item.document_id) if item.document_id else None
    if body.action in ("attach", "create_new", "approve_as_competition"):
        if doc is None:
            raise AppError(422, "no_document", "Mục này không gắn với tài liệu nguồn.")
        force: dict = {"as_competition": True}
        if body.action == "attach":
            if body.competition_id is None or db.get(Competition, body.competition_id) is None:
                raise AppError(422, "competition_required", "Chọn cuộc thi để gắn tài liệu.")
            force["competition_id"] = str(body.competition_id)
        elif body.action == "create_new":
            force["new"] = True
        jobs.enqueue(
            db, "document.process", {"document_id": str(doc.id), "force": force}, dedupe_key=f"doc:{doc.id}", priority=5
        )
    elif body.action == "accept_value":
        fv = db.get(FieldValue, body.field_value_id) if body.field_value_id else None
        if fv is None or fv.competition_id != item.competition_id:
            raise AppError(422, "value_required", "Chọn giá trị cần chấp nhận.")
        comp = db.get(Competition, fv.competition_id)
        record_human_value(db, comp, fv.field_name, fv.value, origin="moderator", user_id=user.id)
        _clear_dispute(db, comp)
    elif body.action == "keep_current":
        comp = db.get(Competition, item.competition_id) if item.competition_id else None
        if comp:
            field = item.payload.get("field")
            for fv in db.scalars(
                select(FieldValue).where(
                    FieldValue.competition_id == comp.id, FieldValue.field_name == field, FieldValue.state == "conflict"
                )
            ):
                fv.state = "rejected" if str(fv.source_document_id) == item.payload.get("document_id") else "accepted"
            _clear_dispute(db, comp)
    elif body.action == "dismiss" and doc is not None and doc.state == "needs_review":
        doc.state = "skipped"
    item.status = "dismissed" if body.action == "dismiss" else "resolved"
    item.resolved_at, item.resolved_by = utcnow(), user.id
    item.resolution = {
        "action": body.action,
        "note": body.note,
        "competition_id": str(body.competition_id) if body.competition_id else None,
    }
    audit(db, request, user, f"review.{body.action}", "review_item", str(item.id), item.resolution)
    db.commit()
    return _review_payload(db, item)


def _clear_dispute(db: Session, comp: Competition) -> None:
    open_conflicts = db.scalar(
        select(func.count())
        .select_from(FieldValue)
        .where(FieldValue.competition_id == comp.id, FieldValue.state == "conflict")
    )
    if not open_conflicts and comp.publication_state == "disputed":
        comp.publication_state = "published"


# ----------------------------------------------------------------------------------------------- competitions
@router.get("/competitions")
def admin_competitions(
    _: User = Depends(moderator),
    db: Session = Depends(get_db),
    state: str | None = None,
    verification: str | None = None,
    origin: str | None = None,
    image_rights: str | None = None,
    pinned: bool | None = None,
    missing: str | None = Query(default=None, max_length=32),
    q: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=100, le=300),
):
    stmt = select(Competition)
    if pinned is not None:
        stmt = stmt.where(Competition.pinned_at.is_not(None) if pinned else Competition.pinned_at.is_(None))
    if state:
        stmt = stmt.where(Competition.publication_state == state)
    if verification:
        stmt = stmt.where(Competition.verification == verification)
    if origin:
        stmt = stmt.where(Competition.data_origin == origin)
    if image_rights:
        stmt = stmt.where(Competition.image_rights == image_rights)
    if missing:
        if missing not in completeness.LABELS:
            raise AppError(422, "unknown_field", "Không có thông tin này.")
        stmt = stmt.where(completeness.actionable(), completeness.missing(missing))
    if q:
        stmt = stmt.where(func.lower(func.unaccent(Competition.title)).contains(func.lower(func.unaccent(q))))
    rows = db.scalars(stmt.order_by(Competition.updated_at.desc()).limit(limit)).all()
    return {
        "items": [
            {
                **card(c),
                "verification": c.verification,
                "image_rights": c.image_rights,
                "pinned_at": c.pinned_at.isoformat() if c.pinned_at else None,
            }
            for c in rows
        ]
    }


@router.get("/competitions/{comp_id}")
def admin_competition(comp_id: uuid.UUID, _: User = Depends(moderator), db: Session = Depends(get_db)):
    comp = db.get(Competition, comp_id)
    if comp is None:
        raise not_found()
    docs = db.scalars(select(SourceDocument).where(SourceDocument.competition_id == comp.id)).all()
    return {
        **detail(db, comp),
        "pinned_at": comp.pinned_at.isoformat() if comp.pinned_at else None,
        "provenance": provenance(db, comp, include_candidates=True),
        # Including an unreviewed candidate found on a source page, which the public API never returns.
        "image_record": {
            "url": comp.image_url,
            "alt": comp.image_alt,
            "source_url": comp.image_source_url,
            "origin": comp.image_origin,
            "rights": comp.image_rights,
            "rights_basis": comp.image_rights_basis,
            "updated_at": comp.image_updated_at.isoformat() if comp.image_updated_at else None,
            "assessment": image_relevance.assess(
                comp.image_url,
                title=comp.title,
                edition_year=comp.edition_year,
                shared_by=db.scalar(select(func.count()).where(Competition.image_url == comp.image_url)) or 1,
                series=image_relevance.series_size(
                    comp.image_url,
                    list(db.scalars(select(Competition.image_url).where(Competition.image_url.is_not(None)))),
                ),
            ).as_dict(),
        }
        if comp.image_url
        else None,
        "documents": [
            {
                "id": str(d.id),
                "url": d.url,
                "title": d.title,
                "state": d.state,
                "classification": d.classification,
                "match_score": d.match_score,
                "match_method": d.match_method,
            }
            for d in docs
        ],
    }


class StateIn(BaseModel):
    publication_state: Literal["draft", "review", "published", "disputed", "archived"] | None = None
    verification: Literal["unverified", "source_verified", "organizer_verified"] | None = None
    lifecycle_flag: Literal["none", "cancelled", "postponed"] | None = None


@router.post("/competitions/{comp_id}/state")
def set_state(
    comp_id: uuid.UUID, body: StateIn, request: Request, user: User = Depends(moderator), db: Session = Depends(get_db)
):
    comp = db.get(Competition, comp_id)
    if comp is None:
        raise not_found()
    data = body.model_dump(exclude_unset=True, exclude_none=True)
    before = {k: getattr(comp, k) for k in data}
    for k, v in data.items():
        setattr(comp, k, v)
    if (
        "lifecycle_flag" in data
        and data["lifecycle_flag"] != "none"
        and before.get("lifecycle_flag") != data["lifecycle_flag"]
    ):
        ch = CompetitionChange(
            competition_id=comp.id,
            field_name="lifecycle_flag",
            kind=data["lifecycle_flag"],
            old_value=before.get("lifecycle_flag"),
            new_value=data["lifecycle_flag"],
        )
        db.add(ch)
        db.flush()
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(ch.id)]})
    audit(
        db, request, user, "competition.state_changed", "competition", str(comp.id), {"before": before, "after": data}
    )
    db.commit()
    return card(comp)


class PinIn(BaseModel):
    pinned: bool


@router.post("/competitions/{comp_id}/pin")
def set_pin(
    comp_id: uuid.UUID, body: PinIn, request: Request, user: User = Depends(admin_only), db: Session = Depends(get_db)
):
    """Pin to, or unpin from, Discover's featured row (admins only). Only a public competition can be pinned; one that
    later leaves the public states keeps its pin but is not shown (see competitions.featured)."""
    comp = db.get(Competition, comp_id)
    if comp is None:
        raise not_found()
    if body.pinned and comp.pinned_at is None:
        if comp.publication_state not in PUBLIC_STATES:
            raise AppError(422, "not_public", "Chỉ ghim được cuộc thi đang công khai.")
        if len(featured.pinned(db)) >= featured.MAX_PINNED:
            raise AppError(
                422,
                "too_many_pins",
                f"Đã ghim {featured.MAX_PINNED} cuộc thi. Bỏ ghim một cuộc thi trước khi ghim thêm.",
            )
        comp.pinned_at, comp.pinned_by_user_id = utcnow(), user.id
        audit(db, request, user, "competition.pinned", "competition", str(comp.id), {"title": comp.title})
    elif not body.pinned and comp.pinned_at is not None:
        before = comp.pinned_at.isoformat()
        comp.pinned_at = comp.pinned_by_user_id = None
        audit(db, request, user, "competition.unpinned", "competition", str(comp.id), {"pinned_at": before})
    db.commit()
    return {**card(comp), "pinned_at": comp.pinned_at.isoformat() if comp.pinned_at else None}


@router.patch("/competitions/{comp_id}")
def edit_competition(
    comp_id: uuid.UUID,
    body: CompetitionEdit,
    request: Request,
    user: User = Depends(moderator),
    db: Session = Depends(get_db),
):
    comp = db.get(Competition, comp_id)
    if comp is None:
        raise not_found()
    changes = apply_edit(db, comp, body, origin="moderator", user_id=user.id)
    significant = [c for c in changes if c.is_significant]
    if significant and comp.publication_state in ("published", "disputed"):
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(c.id) for c in significant]})
    audit(
        db,
        request,
        user,
        "competition.edited",
        "competition",
        str(comp.id),
        {"fields": sorted(body.model_dump(exclude_unset=True))},
    )
    db.commit()
    return detail(db, comp)


class MergeIn(BaseModel):
    target_id: uuid.UUID


@router.post("/competitions/{comp_id}/merge")
def merge(
    comp_id: uuid.UUID, body: MergeIn, request: Request, user: User = Depends(moderator), db: Session = Depends(get_db)
):
    """Merge `comp_id` into `target_id`: documents, field history, interests, watches and teams move over."""
    src, dst = db.get(Competition, comp_id), db.get(Competition, body.target_id)
    if src is None or dst is None or src.id == dst.id:
        raise AppError(422, "invalid_merge", "Chọn hai cuộc thi khác nhau.")
    db.execute(
        update(SourceDocument)
        .where(SourceDocument.competition_id == src.id)
        .values(competition_id=dst.id, match_method="moderator:merge")
    )
    db.execute(
        update(FieldValue)
        .where(FieldValue.competition_id == src.id, FieldValue.state == "accepted")
        .values(state="candidate")
    )
    db.execute(update(FieldValue).where(FieldValue.competition_id == src.id).values(competition_id=dst.id))
    db.execute(
        update(CompetitionChange).where(CompetitionChange.competition_id == src.id).values(competition_id=dst.id)
    )
    for i in db.scalars(select(CompetitionInterest).where(CompetitionInterest.competition_id == src.id)).all():
        db.execute(
            insert(CompetitionInterest)
            .values(
                user_id=i.user_id,
                competition_id=dst.id,
                status=i.status,
                visible_in_pool=i.visible_in_pool,
                desired_roles=i.desired_roles,
                note=i.note,
            )
            .on_conflict_do_nothing()
        )
    for w in db.scalars(select(Watch).where(Watch.competition_id == src.id)).all():
        db.execute(
            insert(Watch)
            .values(
                user_id=w.user_id,
                competition_id=dst.id,
                notify_deadline=w.notify_deadline,
                notify_changes=w.notify_changes,
            )
            .on_conflict_do_nothing()
        )
    db.execute(update(Team).where(Team.competition_id == src.id).values(competition_id=dst.id))
    db.execute(update(TeamMember).where(TeamMember.competition_id == src.id).values(competition_id=dst.id))
    dst.aliases = list(dict.fromkeys([*(dst.aliases or []), src.title, *(src.aliases or [])]))[:15]
    audit(
        db,
        request,
        user,
        "competition.merged",
        "competition",
        str(dst.id),
        {"merged_id": str(src.id), "merged_title": src.title},
    )
    db.delete(src)
    db.flush()
    refresh_search(db, dst, with_embedding=False)
    db.commit()
    return detail(db, dst)


class SplitIn(BaseModel):
    document_ids: list[uuid.UUID] = Field(min_length=1, max_length=20)


@router.post("/competitions/{comp_id}/split")
def split(
    comp_id: uuid.UUID, body: SplitIn, request: Request, user: User = Depends(moderator), db: Session = Depends(get_db)
):
    """Detach documents that were wrongly merged; each is re-processed into a new competition."""
    comp = db.get(Competition, comp_id)
    if comp is None:
        raise not_found()
    docs = db.scalars(
        select(SourceDocument).where(SourceDocument.id.in_(body.document_ids), SourceDocument.competition_id == comp.id)
    ).all()
    if len(docs) != len(body.document_ids):
        raise AppError(422, "invalid_documents", "Tài liệu không thuộc cuộc thi này.")
    for d in docs:
        db.execute(
            update(FieldValue)
            .where(FieldValue.source_document_id == d.id, FieldValue.competition_id == comp.id)
            .values(state="rejected")
        )
        d.competition_id, d.state = None, "fetched"
        jobs.enqueue(
            db,
            "document.process",
            {"document_id": str(d.id), "force": {"new": True}},
            dedupe_key=f"doc:{d.id}",
            priority=5,
        )
    audit(db, request, user, "competition.split", "competition", str(comp.id), {"documents": [str(d.id) for d in docs]})
    db.commit()
    return {"queued": len(docs)}


# ----------------------------------------------------------------------------------------------- claims & reports
@router.get("/claims")
def claims(_: User = Depends(moderator), db: Session = Depends(get_db), status: str = "pending"):
    rows = db.execute(
        select(OrganizerClaim, Competition, Profile)
        .join(Competition, Competition.id == OrganizerClaim.competition_id)
        .join(Profile, Profile.user_id == OrganizerClaim.user_id)
        .where(OrganizerClaim.status == status)
        .order_by(OrganizerClaim.created_at)
    ).all()
    return {
        "claims": [
            {
                "id": str(c.id),
                "status": c.status,
                "organization_name": c.organization_name,
                "position": c.position,
                "work_email": c.work_email,
                "evidence": c.evidence,
                "created_at": c.created_at.isoformat(),
                "competition": card(comp),
                "user": {"user_id": str(p.user_id), "display_name": p.display_name, "handle": p.handle},
            }
            for c, comp, p in rows
        ]
    }


class ClaimDecision(BaseModel):
    approve: bool
    note: str | None = Field(default=None, max_length=1000)


@router.post("/claims/{claim_id}/decide")
def decide_claim(
    claim_id: uuid.UUID,
    body: ClaimDecision,
    request: Request,
    user: User = Depends(moderator),
    db: Session = Depends(get_db),
):
    claim = db.get(OrganizerClaim, claim_id)
    if claim is None or claim.status != "pending":
        raise AppError(422, "not_pending", "Yêu cầu đã được xử lý.")
    claim.status = "approved" if body.approve else "rejected"
    claim.reviewed_by, claim.review_note, claim.reviewed_at = user.id, body.note, utcnow()
    comp = db.get(Competition, claim.competition_id)
    if body.approve:
        comp.managed_by_user_id = claim.user_id
        comp.verification = "organizer_verified"
        claimant = db.get(User, claim.user_id)
        if claimant.role == "student":
            claimant.role = "organizer"
    notify(
        db,
        claim.user_id,
        kind="organizer_claim",
        link="/organizer",
        title=("Đã xác nhận quyền quản lý " if body.approve else "Chưa thể xác nhận quyền quản lý ") + comp.title,
        body=body.note,
        dedupe_key=f"claim:{claim.id}",
    )
    audit(
        db,
        request,
        user,
        "organizer_claim." + claim.status,
        "competition",
        str(comp.id),
        {"claim_id": str(claim.id), "user_id": str(claim.user_id)},
    )
    db.commit()
    return {"status": claim.status}


@router.get("/reports")
def reports(_: User = Depends(moderator), db: Session = Depends(get_db), status: str = "open"):
    rows = db.scalars(select(Report).where(Report.status == status).order_by(Report.created_at)).all()
    out = []
    for r in rows:
        reporter = db.get(Profile, r.reporter_id)
        target = None
        if r.target_type == "user":
            p = db.get(Profile, r.target_id)
            target = {"display_name": p.display_name, "handle": p.handle} if p else None
        elif r.target_type == "team":
            t = db.get(Team, r.target_id)
            target = {"name": t.name, "slug": t.slug} if t else None
        elif r.target_type == "competition":
            c = db.get(Competition, r.target_id)
            target = {"title": c.title, "slug": c.slug} if c else None
        out.append(
            {
                "id": str(r.id),
                "target_type": r.target_type,
                "target_id": str(r.target_id),
                "target": target,
                "reason": r.reason,
                "details": r.details,
                "created_at": r.created_at.isoformat(),
                "reporter": reporter.display_name if reporter else None,
            }
        )
    return {"reports": out}


class ReportDecision(BaseModel):
    action: Literal["dismiss", "actioned"]
    suspend_user: bool = False
    note: str | None = Field(default=None, max_length=1000)


@router.post("/reports/{report_id}/decide")
def decide_report(
    report_id: uuid.UUID,
    body: ReportDecision,
    request: Request,
    user: User = Depends(moderator),
    db: Session = Depends(get_db),
):
    r = db.get(Report, report_id)
    if r is None or r.status != "open":
        raise AppError(422, "not_open", "Báo cáo đã được xử lý.")
    r.status = "dismissed" if body.action == "dismiss" else "actioned"
    r.handled_by, r.handled_note, r.handled_at = user.id, body.note, utcnow()
    if body.suspend_user and r.target_type == "user":
        target = db.get(User, r.target_id)
        if target and target.role not in ("admin", "moderator"):
            target.status = "suspended"
            db.execute(UserSession.__table__.delete().where(UserSession.user_id == target.id))
    audit(
        db,
        request,
        user,
        f"report.{r.status}",
        r.target_type,
        str(r.target_id),
        {"report_id": str(r.id), "suspend": body.suspend_user},
    )
    db.commit()
    return {"status": r.status}


# ----------------------------------------------------------------------------------------------- users & audit
@router.get("/users")
def users(_: User = Depends(admin_only), db: Session = Depends(get_db), q: str | None = None, limit: int = 100):
    stmt = select(User, Profile).join(Profile, Profile.user_id == User.id)
    if q:
        stmt = stmt.where(or_(User.email.contains(q.lower()), func.lower(Profile.display_name).contains(q.lower())))
    rows = db.execute(stmt.order_by(User.created_at.desc()).limit(min(limit, 300))).all()
    return {
        "users": [
            {
                "id": str(u.id),
                "email": u.email,
                "role": u.role,
                "status": u.status,
                "display_name": p.display_name,
                "handle": p.handle,
                "created_at": u.created_at.isoformat(),
                "email_verified": u.email_verified_at is not None,
            }
            for u, p in rows
        ]
    }


class UserPatch(BaseModel):
    role: Literal["student", "organizer", "moderator", "admin"] | None = None
    status: Literal["active", "suspended"] | None = None


@router.patch("/users/{user_id}")
def update_user(
    user_id: uuid.UUID,
    body: UserPatch,
    request: Request,
    user: User = Depends(admin_only),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise not_found()
    if target.id == user.id:
        raise AppError(422, "self_change", "Không thể tự thay đổi quyền của chính mình.")
    data = body.model_dump(exclude_none=True)
    for k, v in data.items():
        setattr(target, k, v)
    if data.get("status") == "suspended":
        db.execute(UserSession.__table__.delete().where(UserSession.user_id == target.id))
    elif "role" in data:
        # Portal access follows the role at sign-in; any role change ends the portal sessions, the site ones stay.
        db.execute(UserSession.__table__.delete().where(UserSession.user_id == target.id, UserSession.realm == "staff"))
    audit(db, request, user, "user.updated", "user", str(target.id), data)
    db.commit()
    return {"ok": True}


@router.get("/audit")
def audit_log(_: User = Depends(admin_only), db: Session = Depends(get_db), limit: int = 200):
    rows = db.scalars(select(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(min(limit, 500))).all()
    return {
        "events": [
            {
                "id": str(e.id),
                "actor_id": str(e.actor_id) if e.actor_id else None,
                "action": e.action,
                "target_type": e.target_type,
                "target_id": e.target_id,
                "data": e.data,
                "created_at": e.created_at.isoformat(),
            }
            for e in rows
        ]
    }
