"""In-app notifications (deduplicated) plus optional e-mail via the outbox."""

from __future__ import annotations

import uuid

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.models import Notification


def notify(
    db: Session,
    user_id: uuid.UUID,
    *,
    kind: str,
    title: str,
    dedupe_key: str,
    body: str | None = None,
    link: str | None = None,
    data: dict | None = None,
) -> bool:
    res = db.execute(
        insert(Notification)
        .values(
            id=uuid.uuid4(),
            user_id=user_id,
            kind=kind,
            title=title[:200],
            body=body,
            link=link,
            data=data or {},
            dedupe_key=dedupe_key[:200],
        )
        .on_conflict_do_nothing(constraint="uq_notifications_user_dedupe")
    )
    return bool(res.rowcount)
