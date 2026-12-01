"""Postgres-backed job queue: idempotent enqueue, SKIP LOCKED claiming, exponential backoff, stale-lock recovery."""

from __future__ import annotations

import random
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.db import utcnow
from conexus.models import Job

STALE_AFTER = timedelta(minutes=15)


class RetryableError(Exception):
    pass


class PermanentError(Exception):
    pass


Handler = Callable[[Session, dict], dict | None]
HANDLERS: dict[str, Handler] = {}


def handler(kind: str):
    def deco(fn: Handler) -> Handler:
        HANDLERS[kind] = fn
        return fn

    return deco


def enqueue(
    db: Session,
    kind: str,
    payload: dict | None = None,
    *,
    dedupe_key: str | None = None,
    run_after: datetime | None = None,
    priority: int = 100,
    max_attempts: int = 4,
) -> bool:
    """Insert a job unless an identical one (same dedupe key) is already queued or running."""
    stmt = insert(Job).values(
        kind=kind,
        payload=payload or {},
        dedupe_key=dedupe_key,
        run_after=run_after or utcnow(),
        priority=priority,
        max_attempts=max_attempts,
        status="queued",
    )
    if dedupe_key:
        stmt = stmt.on_conflict_do_nothing(
            index_elements=["dedupe_key"],
            index_where=text("status IN ('queued', 'running') AND dedupe_key IS NOT NULL"),
        )
    res = db.execute(stmt)
    return bool(res.rowcount)


def claim(db: Session, worker_id: str, kinds: list[str] | None = None) -> Job | None:
    kind_filter = "AND kind = ANY(:kinds)" if kinds else ""
    row = db.execute(
        text(f"""
            UPDATE jobs SET status = 'running', locked_at = now(), locked_by = :w, attempts = attempts + 1,
                   started_at = now()
            WHERE id = (
                SELECT id FROM jobs WHERE status = 'queued' AND run_after <= now() {kind_filter}
                ORDER BY priority, run_after FOR UPDATE SKIP LOCKED LIMIT 1
            )
            RETURNING id
        """),  # noqa: S608 - kind_filter is a fixed literal, values are bound
        {"w": worker_id, "kinds": kinds},
    ).first()
    db.commit()
    return db.get(Job, row[0]) if row else None


def complete(db: Session, job: Job, result: dict | None) -> None:
    job.status = "succeeded"
    job.result = result or {}
    job.finished_at = utcnow()
    job.locked_by = None
    db.commit()


def fail(db: Session, job: Job, error: str, *, permanent: bool = False) -> None:
    job.last_error = error[:4000]
    job.locked_by = None
    if permanent:
        job.status = "failed"
        job.finished_at = utcnow()
    elif job.attempts >= job.max_attempts:
        job.status = "dead"
        job.finished_at = utcnow()
    else:
        backoff = min(3600, 30 * 2**job.attempts) * (0.8 + 0.4 * random.random())
        job.status = "queued"
        job.run_after = utcnow() + timedelta(seconds=backoff)
    db.commit()


def recover_stale(db: Session) -> int:
    res = db.execute(
        update(Job)
        .where(Job.status == "running", Job.locked_at < utcnow() - STALE_AFTER)
        .values(status="queued", locked_by=None, last_error="lock expired; requeued")
    )
    db.commit()
    return res.rowcount or 0


def retry(db: Session, job: Job) -> bool:
    """Requeue a failed or dead job. Returns False when an equivalent job (same dedupe key) is already queued or
    running, in which case there is nothing to retry."""
    if job.dedupe_key and db.scalar(
        select(Job.id).where(Job.dedupe_key == job.dedupe_key, Job.status.in_(("queued", "running")), Job.id != job.id)
    ):
        return False
    job.status = "queued"
    job.run_after = utcnow()
    job.attempts = 0
    job.finished_at = None
    db.commit()
    return True
