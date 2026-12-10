"""Team chat: one room per team, readable only by its active members.

Access follows team membership (`services.teams`), never a separate invitation: accepting an invitation or a join
request is what grants access, and leaving or being removed is what revokes it, on the next request.

History policy: a member sees the messages posted since they joined. Earlier conversation among the other members
was not written for them, and a small team chat may contain personal details. Rejoining starts a new membership.

Delivery is by polling with a sequence cursor (`after`): stateless, works with several API processes and needs no
extra service. Sends are idempotent on (team, sender, client_id), so a retry after a lost response does not post
twice. Bodies are stored as plain text and rendered as text (no HTML), so there is nothing to sanitise into markup.
"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.errors import AppError
from conexus.models import Profile, Team, TeamChatRead, TeamMember, TeamMessage, User
from conexus.security import rate_limit
from conexus.services.teams import require_member

PAGE = 50


def system_message(db: Session, team: Team, body: str) -> None:
    db.add(TeamMessage(team_id=team.id, kind="system", body=body[:2000]))


def _visible(team_id: uuid.UUID, m: TeamMember):
    return (TeamMessage.team_id == team_id) & (TeamMessage.created_at >= m.joined_at)


def payload(db: Session, msgs: list[TeamMessage], viewer: uuid.UUID) -> list[dict]:
    senders = {x.sender_id for x in msgs if x.sender_id}
    names = (
        dict(db.execute(select(Profile.user_id, Profile.display_name).where(Profile.user_id.in_(senders))).all())
        if senders
        else {}
    )
    return [
        {
            "id": str(x.id),
            "seq": x.seq,
            "kind": x.kind,
            "body": x.body,
            "sender": {"id": str(x.sender_id), "name": names.get(x.sender_id, "Thành viên cũ")}
            if x.sender_id
            else None,
            "mine": x.sender_id == viewer,
            "created_at": x.created_at.isoformat(),
        }
        for x in msgs
    ]


def list_messages(
    db: Session, team: Team, user: User, *, after: int | None = None, before: int | None = None, limit: int = PAGE
) -> dict:
    m = require_member(db, team, user)
    q = select(TeamMessage).where(_visible(team.id, m))
    if after is not None:
        rows = db.scalars(q.where(TeamMessage.seq > after).order_by(TeamMessage.seq).limit(limit + 1)).all()
        has_more = len(rows) > limit
        rows = rows[:limit]
    else:
        if before is not None:
            q = q.where(TeamMessage.seq < before)
        rows = db.scalars(q.order_by(TeamMessage.seq.desc()).limit(limit + 1)).all()
        has_more = len(rows) > limit
        rows = list(reversed(rows[:limit]))
    if after is not None:
        # A poll for newer messages: the open chat marks them read itself, so no unread bookkeeping here.
        return {"messages": payload(db, rows, user.id) if rows else [], "has_more": has_more}
    read = db.get(TeamChatRead, (team.id, user.id))
    return {
        "messages": payload(db, rows, user.id),
        "has_more": has_more,
        "last_read_seq": read.last_read_seq if read else 0,
        "unread": unread_count(db, team.id, user.id, m),
    }


def post(db: Session, team: Team, user: User, body: str, client_id: uuid.UUID) -> dict:
    require_member(db, team, user)
    text = body.strip()
    if not text:
        raise AppError(422, "empty_message", "Tin nhắn trống.")
    existing = db.scalar(
        select(TeamMessage).where(
            TeamMessage.team_id == team.id, TeamMessage.sender_id == user.id, TeamMessage.client_id == client_id
        )
    )
    if existing is None:
        rate_limit(db, f"chat:{user.id}", limit=30, window_s=60)
        stmt = (
            insert(TeamMessage)
            .values(id=uuid.uuid4(), team_id=team.id, sender_id=user.id, kind="text", body=text, client_id=client_id)
            .on_conflict_do_nothing(constraint="uq_team_messages_client")
            .returning(TeamMessage.id)
        )
        new_id = db.execute(stmt).scalar()
        existing = (
            db.get(TeamMessage, new_id)
            if new_id
            else db.scalar(
                select(TeamMessage).where(
                    TeamMessage.team_id == team.id, TeamMessage.sender_id == user.id, TeamMessage.client_id == client_id
                )
            )
        )
        mark_read(db, team, user, existing.seq)
    db.commit()
    return payload(db, [existing], user.id)[0]


def mark_read(db: Session, team: Team, user: User, seq: int) -> None:
    require_member(db, team, user)
    db.execute(
        insert(TeamChatRead)
        .values(team_id=team.id, user_id=user.id, last_read_seq=seq)
        .on_conflict_do_update(
            index_elements=["team_id", "user_id"],
            set_={"last_read_seq": func.greatest(TeamChatRead.last_read_seq, seq)},
        )
    )


def unread_counts(db: Session, user_id: uuid.UUID, team_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    """`unread_count` for several of the user's teams in one query (same visibility and read-cursor rules)."""
    if not team_ids:
        return {}
    rows = db.execute(
        select(TeamMessage.team_id, func.count())
        .join(
            TeamMember,
            (TeamMember.team_id == TeamMessage.team_id)
            & (TeamMember.user_id == user_id)
            & (TeamMember.status == "active"),
        )
        .outerjoin(TeamChatRead, (TeamChatRead.team_id == TeamMessage.team_id) & (TeamChatRead.user_id == user_id))
        .where(
            TeamMessage.team_id.in_(team_ids),
            TeamMessage.created_at >= TeamMember.joined_at,
            TeamMessage.seq > func.coalesce(TeamChatRead.last_read_seq, 0),
            (TeamMessage.sender_id.is_(None)) | (TeamMessage.sender_id != user_id),
        )
        .group_by(TeamMessage.team_id)
    )
    return dict(rows.all())


def unread_count(db: Session, team_id: uuid.UUID, user_id: uuid.UUID, m: TeamMember) -> int:
    read = db.get(TeamChatRead, (team_id, user_id))
    return db.scalar(
        select(func.count())
        .select_from(TeamMessage)
        .where(
            _visible(team_id, m),
            TeamMessage.seq > (read.last_read_seq if read else 0),
            (TeamMessage.sender_id.is_(None)) | (TeamMessage.sender_id != user_id),
        )
    )
