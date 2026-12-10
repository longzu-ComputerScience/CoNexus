"""People, connections, blocks, reports and notifications."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.api.deps import current_user, optional_user, verified_user
from conexus.api.me import profile_payload
from conexus.db import get_db, utcnow
from conexus.errors import AppError, conflict, not_found
from conexus.models import Block, Connection, Notification, Profile, Project, Report, User
from conexus.models.community import REPORT_TARGETS
from conexus.notify import notify
from conexus.security import outreach_limit, rate_limit
from conexus.services.privacy import can_view_contact, can_view_profile, connected, is_blocked
from conexus.skills.profile import build_graph, evidence_payload, skill_payload, summarize

router = APIRouter(prefix="/api", tags=["people"])


def _profile_by_handle(db: Session, handle: str) -> Profile:
    prof = db.scalar(select(Profile).where(func.lower(Profile.handle) == handle.lower()))
    if prof is None:
        raise not_found("Không tìm thấy người dùng")
    user = db.get(User, prof.user_id)
    if user is None or user.status != "active":
        raise not_found("Không tìm thấy người dùng")
    return prof


def _viewable(db: Session, handle: str, viewer: User | None) -> Profile:
    prof = _profile_by_handle(db, handle)
    if not can_view_profile(db, viewer, prof):
        # Same response as a missing profile, so visibility settings cannot be probed.
        raise not_found("Không tìm thấy người dùng")
    return prof


@router.get("/users/{handle}")
def public_profile(handle: str, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)):
    prof = _viewable(db, handle, viewer)
    out = profile_payload(db, prof, full=False)
    out["contact_info"] = prof.contact_info if can_view_contact(db, viewer, prof.user_id) else None
    out["skills"] = [skill_payload(s) for s in summarize(db, prof.user_id, include_hidden=False)]
    out["projects"] = [
        {
            "id": str(p.id),
            "title": p.title,
            "description": p.description,
            "url": p.url,
            "user_role": p.user_role,
            "source": p.source,
        }
        for p in db.scalars(select(Project).where(Project.user_id == prof.user_id, Project.is_hidden.is_(False)))
    ]
    if viewer and viewer.id != prof.user_id:
        out["relationship"] = {
            "connected": connected(db, viewer.id, prof.user_id),
            "pending": db.scalar(
                select(Connection.status).where(
                    or_(
                        and_(Connection.requester_id == viewer.id, Connection.addressee_id == prof.user_id),
                        and_(Connection.requester_id == prof.user_id, Connection.addressee_id == viewer.id),
                    )
                )
            ),
            "blocked": db.get(Block, (viewer.id, prof.user_id)) is not None,
        }
    return out


@router.get("/users/{handle}/graph")
def public_graph(handle: str, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)):
    prof = _viewable(db, handle, viewer)
    return build_graph(
        db, prof.user_id, prof.display_name, include_hidden=viewer is not None and viewer.id == prof.user_id
    )


@router.get("/users/{handle}/skills/{skill_id}/evidence")
def skill_evidence(
    handle: str, skill_id: int, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)
):
    prof = _viewable(db, handle, viewer)
    own = viewer is not None and viewer.id == prof.user_id
    for s in summarize(db, prof.user_id, include_hidden=own):
        if s.skill.id == skill_id:
            return {**skill_payload(s), "evidence": [evidence_payload(e) for e in s.evidence]}
    raise not_found("Không có bằng chứng cho kỹ năng này")


# ----------------------------------------------------------------------------------------------- connections
class ConnectIn(BaseModel):
    user_id: uuid.UUID
    competition_slug: str | None = None
    message: str | None = Field(default=None, max_length=500)


@router.post("/connections", status_code=201)
def request_connection(body: ConnectIn, user: User = Depends(verified_user), db: Session = Depends(get_db)):
    rate_limit(db, f"connect:{user.id}", limit=outreach_limit(user, 30, 10), window_s=86400)
    if body.user_id == user.id:
        raise AppError(422, "invalid_target", "Không thể kết nối với chính mình.")
    prof = db.get(Profile, body.user_id)
    if prof is None or is_blocked(db, user.id, body.user_id) or not can_view_profile(db, user, prof):
        raise not_found("Không tìm thấy người dùng")
    existing = db.scalar(
        select(Connection).where(
            or_(
                and_(Connection.requester_id == user.id, Connection.addressee_id == body.user_id),
                and_(Connection.requester_id == body.user_id, Connection.addressee_id == user.id),
            )
        )
    )
    if existing:
        if existing.status == "declined" and existing.requester_id == user.id:
            raise conflict("declined", "Người này đã từ chối kết nối.")
        raise conflict("exists", "Đã có yêu cầu kết nối giữa hai bạn.")
    comp_id = None
    if body.competition_slug:
        from conexus.api.competitions import get_competition

        comp_id = get_competition(db, body.competition_slug, user).id
    c = Connection(requester_id=user.id, addressee_id=body.user_id, competition_id=comp_id, message=body.message)
    db.add(c)
    db.flush()
    me = db.get(Profile, user.id)
    notify(
        db,
        body.user_id,
        kind="connection_request",
        title=f"{me.display_name} muốn kết nối với bạn",
        body=body.message,
        link="/me/invitations",
        dedupe_key=f"conn:{c.id}",
    )
    db.commit()
    return {"id": str(c.id), "status": c.status}


@router.post("/connections/{conn_id}/{action}")
def respond_connection(
    conn_id: uuid.UUID,
    action: Literal["accept", "decline"],
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    c = db.get(Connection, conn_id)
    if c is None or c.addressee_id != user.id:
        raise not_found("Không tìm thấy yêu cầu")
    if c.status != "pending":
        raise conflict("not_pending", "Yêu cầu đã được xử lý.")
    c.status, c.responded_at = ("accepted" if action == "accept" else "declined"), utcnow()
    if action == "accept":
        me = db.get(Profile, user.id)
        notify(
            db,
            c.requester_id,
            kind="connection_accepted",
            title=f"{me.display_name} đã đồng ý kết nối",
            link=f"/u/{me.handle}",
            dedupe_key=f"conn-ok:{c.id}",
        )
    db.commit()
    return {"id": str(c.id), "status": c.status}


@router.get("/me/connections")
def my_connections(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Connection)
        .where(or_(Connection.requester_id == user.id, Connection.addressee_id == user.id))
        .order_by(Connection.created_at.desc())
        .limit(200)
    ).all()
    out = []
    for c in rows:
        other_id = c.addressee_id if c.requester_id == user.id else c.requester_id
        prof = db.get(Profile, other_id)
        if prof is None:
            continue
        out.append(
            {
                "id": str(c.id),
                "status": c.status,
                "incoming": c.addressee_id == user.id,
                "message": c.message,
                "created_at": c.created_at.isoformat(),
                "user": {
                    "user_id": str(other_id),
                    "handle": prof.handle,
                    "display_name": prof.display_name,
                    "contact": prof.contact_info if c.status == "accepted" else None,
                },
            }
        )
    return {"connections": out}


# ----------------------------------------------------------------------------------------------- safety
class BlockIn(BaseModel):
    user_id: uuid.UUID


@router.post("/blocks", status_code=201)
def block(body: BlockIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.user_id == user.id or db.get(User, body.user_id) is None:
        raise AppError(422, "invalid_target", "Không thể chặn người dùng này.")
    db.execute(insert(Block).values(blocker_id=user.id, blocked_id=body.user_id).on_conflict_do_nothing())
    # Blocking cancels pending connection requests in both directions.
    db.execute(
        update(Connection)
        .where(
            Connection.status == "pending",
            or_(
                and_(Connection.requester_id == user.id, Connection.addressee_id == body.user_id),
                and_(Connection.requester_id == body.user_id, Connection.addressee_id == user.id),
            ),
        )
        .values(status="declined")
    )
    db.commit()
    return {"blocked": True}


@router.delete("/blocks/{user_id}", status_code=204)
def unblock(user_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(Block, (user.id, user_id))
    if row:
        db.delete(row)
        db.commit()
    return Response(status_code=204)


@router.get("/me/blocks")
def my_blocks(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Block, Profile).join(Profile, Profile.user_id == Block.blocked_id).where(Block.blocker_id == user.id)
    ).all()
    return {
        "blocked": [{"user_id": str(p.user_id), "display_name": p.display_name, "handle": p.handle} for _, p in rows]
    }


class ReportIn(BaseModel):
    target_type: str
    target_id: uuid.UUID
    reason: Literal["spam", "harassment", "fake_profile", "inaccurate_information", "inappropriate", "other"]
    details: str | None = Field(default=None, max_length=2000)


@router.post("/reports", status_code=201)
def report(body: ReportIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.target_type not in REPORT_TARGETS:
        raise AppError(422, "invalid_target", "Loại báo cáo không hợp lệ.")
    rate_limit(db, f"report:{user.id}", limit=20, window_s=86400)
    details = body.details
    if body.target_type == "message":
        # Only someone who can read the message may report it; moderators get the text as it was at that time.
        from conexus.models import TeamMessage
        from conexus.services.teams import membership

        msg = db.get(TeamMessage, body.target_id)
        m = membership(db, msg.team_id, user.id) if msg else None
        if msg is None or m is None or msg.created_at < m.joined_at:
            raise AppError(404, "not_found", "Không tìm thấy tin nhắn.")
        details = " | ".join(x for x in (details, f"Nội dung tin nhắn: {msg.body}") if x)[:2000]
    r = Report(
        reporter_id=user.id,
        target_type=body.target_type,
        target_id=body.target_id,
        reason=body.reason,
        details=details,
    )
    db.add(r)
    db.commit()
    return {"id": str(r.id)}


# ----------------------------------------------------------------------------------------------- notifications
@router.get("/me/notifications")
def notifications(
    user: User = Depends(current_user), db: Session = Depends(get_db), unread: bool = False, limit: int = 50
):
    q = select(Notification).where(Notification.user_id == user.id)
    if unread:
        q = q.where(Notification.read_at.is_(None))
    rows = db.scalars(q.order_by(Notification.created_at.desc()).limit(min(limit, 100))).all()
    count = db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
    )
    return {
        "unread": count,
        "items": [
            {
                "id": str(n.id),
                "kind": n.kind,
                "title": n.title,
                "body": n.body,
                "link": n.link,
                "read": n.read_at is not None,
                "created_at": n.created_at.isoformat(),
            }
            for n in rows
        ],
    }


class ReadIn(BaseModel):
    ids: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    all: bool = False


@router.post("/me/notifications/read")
def mark_read(body: ReadIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))
    if not body.all:
        if not body.ids:
            return {"updated": 0}
        q = q.where(Notification.id.in_(body.ids))
    res = db.execute(q.values(read_at=utcnow()))
    db.commit()
    return {"updated": res.rowcount}
