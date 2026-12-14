"""Postgres-backed job queue: idempotent enqueue, SKIP LOCKED claiming, exponential backoff, stale-lock recovery."""

from __future__ import annotations

import random
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import CompetitionChange, Job

STALE_AFTER = timedelta(minutes=15)
SOURCE_SYNC_PRIORITY = 40  # Ahead of refresh (45) and the documents a listing queues (50).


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
    if kind == "notify.changes" and get_settings().notify_changes_hold and not (payload or {}).get("approved"):
        hold_changes(db, payload or {})
        return False
    stmt = insert(Job).values(
        kind=kind,
        payload=payload or {},
        dedupe_key=dedupe_key,
        run_after=run_after if run_after is not None else func.now(),
        priority=priority,
        max_attempts=max_attempts,
        status="queued",
    )
    if dedupe_key:
        stmt = stmt.on_conflict_do_nothing(
            index_elements=["dedupe_key"],
            index_where=text("status IN ('queued', 'running') AND dedupe_key IS NOT NULL"),
        )
    # rowcount is -1 for this statement under psycopg 3, so ask for the inserted id instead.
    return db.execute(stmt.returning(Job.id)).first() is not None


def enqueue_periodic(db: Session, kind: str, period: str, payload: dict | None = None, *, priority: int = 100) -> bool:
    """Enqueue `kind` at most once for `period` (for example an hour stamp), whatever happened to earlier runs.

    `enqueue` alone only dedupes while a job is queued or running, so a finished periodic job would be enqueued
    again on the next scheduler tick."""
    key = f"{kind}:{period}"
    if db.scalar(select(Job.id).where(Job.dedupe_key == key).limit(1)) is not None:
        return False
    return enqueue(db, kind, payload, dedupe_key=key, priority=priority)


def hold_changes(db: Session, payload: dict) -> int:
    """Record the decision with the change itself. A later normal drain cannot implicitly release it."""
    import uuid

    ids = [uuid.UUID(cid) for cid in payload["change_ids"]]
    db.flush()
    return db.execute(
        update(CompetitionChange)
        .where(
            CompetitionChange.id.in_(ids),
            CompetitionChange.is_significant,
            CompetitionChange.notification_review.is_(None),
        )
        .values(notification_review="held")
    ).rowcount


# First live run is an allowlist. Existing e-mail, GitHub, moderation, submissions, poster, semantic and
# maintenance jobs keep their exact queued state, including attempt count. Unknown job kinds stay out.
PILOT_FILTER = """AND (
    kind IN ('source.sync', 'catalog.refresh')
    OR (kind='notify.changes' AND (payload->>'approved') IS DISTINCT FROM 'true')
    OR (kind='document.process' AND payload->>'origin' IN ('source.sync','catalog.refresh'))
)"""


# A manual source pilot must not inherit other discovery, refresh, submission or forced moderation work.
# Resolve document ownership in the DB rather than trusting the origin string alone.
SOURCE_PILOT_FILTER = """AND (
    (kind = 'source.sync' AND payload->>'source_id' = :pilot_source_id)
    OR (kind = 'document.process' AND payload->>'origin' = 'source.sync'
        AND payload - 'origin' - 'document_id' = '{}'::jsonb
        AND EXISTS (SELECT 1 FROM source_documents d
                    WHERE d.id::text = jobs.payload->>'document_id' AND d.source_id = CAST(:pilot_source_id AS uuid)
                      AND d.submitted_by IS NULL AND d.superseded_at IS NULL))
)"""


def _pilot_filter(pilot_source_id: str | None) -> str:
    if pilot_source_id is not None:
        if not get_settings().notify_changes_hold:
            raise ValueError("a source pilot requires delivery hold")
        return SOURCE_PILOT_FILTER
    return PILOT_FILTER if get_settings().notify_changes_hold else ""


def claim(
    db: Session, worker_id: str, kinds: list[str] | None = None, *, pilot_source_id: str | None = None
) -> Job | None:
    kind_filter = "AND kind = ANY(:kinds)" if kinds else ""
    kind_filter += _pilot_filter(pilot_source_id)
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
        {"w": worker_id, "kinds": kinds, "pilot_source_id": pilot_source_id},
    ).first()
    db.commit()
    # populate_existing: the session may already hold this job with values from before the UPDATE.
    return db.get(Job, row[0], populate_existing=True) if row else None


def drain_outcome(db: Session, started_at: datetime, *, pilot_source_id: str | None = None) -> dict[str, int]:
    """Inspect the claim scope, excluding future first runs and historical dead letters."""
    scope = _pilot_filter(pilot_source_id)
    row = (
        db.execute(
            text(f"""
            SELECT
              count(*) FILTER (WHERE status IN ('failed', 'dead')) AS terminal,
              count(*) FILTER (WHERE status = 'queued' AND run_after <= now()) AS due,
              count(*) FILTER (WHERE status = 'queued' AND run_after > now()) AS retry_pending,
              count(*) FILTER (WHERE status = 'running') AS running
            FROM jobs
            WHERE ((status IN ('failed', 'dead') AND finished_at >= :started_at)
               OR (status = 'queued' AND (run_after <= now() OR attempts > 0))
               OR status = 'running') {scope}
        """),  # noqa: S608 - same fixed fragments as claim, with bound values
            {"started_at": started_at, "pilot_source_id": pilot_source_id},
        )
        .mappings()
        .one()
    )
    return dict(row)


def complete(db: Session, job: Job, result: dict | None) -> None:
    job.status = "succeeded"
    job.result = result or {}
    job.finished_at = utcnow()
    job.locked_by = None
    db.commit()


def fail(db: Session, job: Job, error: str, *, permanent: bool = False, retry_after: float = 0) -> None:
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
        job.run_after = utcnow() + timedelta(seconds=max(backoff, retry_after))
    db.commit()


def recover_stale(db: Session, *, pilot_source_id: str | None = None) -> int:
    """Requeue jobs whose worker vanished (crash, kill, sleep). A job that has already used all its attempts is
    marked dead instead, so a job that keeps killing its worker does not loop forever."""
    stale = (Job.status == "running", Job.locked_at < utcnow() - STALE_AFTER)
    if scope := _pilot_filter(pilot_source_id):
        clause = text("TRUE " + scope)
        if pilot_source_id is not None:
            clause = clause.bindparams(pilot_source_id=pilot_source_id)
        stale += (clause,)
    dead = db.execute(
        update(Job)
        .where(*stale, Job.attempts >= Job.max_attempts)
        .values(status="dead", locked_by=None, finished_at=utcnow(), last_error="lock expired after the last attempt")
    ).rowcount
    requeued = db.execute(
        update(Job).where(*stale).values(status="queued", locked_by=None, last_error="lock expired; requeued")
    ).rowcount
    db.commit()
    return (dead or 0) + (requeued or 0)


FINISHED_RETENTION = {"succeeded": timedelta(days=14), "failed": timedelta(days=60), "dead": timedelta(days=60)}


def prune_finished(db: Session) -> int:
    """Delete old finished jobs. Failures are kept longer so operators can still inspect and retry them."""
    n = 0
    for status, keep in FINISHED_RETENTION.items():
        n += db.execute(delete(Job).where(Job.status == status, Job.finished_at < utcnow() - keep)).rowcount or 0
    return n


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
