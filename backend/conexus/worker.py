"""Background worker: runs queued jobs and a lightweight scheduler (source syncs, reminders, housekeeping).

Run with `python -m conexus.worker`. Keep one crawler per catalog.
SKIP LOCKED coordinates claims but host delays are process-local.
"""

from __future__ import annotations

import logging
import os
import signal
import socket
import time
import traceback
from datetime import timedelta

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert

import conexus.competitions.posters  # noqa: F401  (registers the poster rendition job)
import conexus.ingestion.detail_job  # noqa: F401
import conexus.ingestion.discovery  # noqa: F401
import conexus.ingestion.enrich  # noqa: F401  (registers the catalog enrichment job)
import conexus.ingestion.pipeline  # noqa: F401  (registers ingestion job handlers)
import conexus.ingestion.refresh  # noqa: F401
import conexus.ingestion.reread  # noqa: F401  (registers the field re-read jobs)
import conexus.tasks  # noqa: F401  (registers remaining job handlers)
from conexus import jobs
from conexus.config import get_settings
from conexus.db import session_factory, utcnow
from conexus.ingestion.reread import rules_version
from conexus.models import Source, WorkerHeartbeat

log = logging.getLogger("conexus.worker")
_running = True


def _stop(*_):
    global _running
    _running = False


SCHEDULE_LOCK = 0x0C0E_5C4E  # pg advisory lock id: one scheduler tick at a time across workers


def queue_pilot(db, key: str) -> str:
    """One explicitly requested listing, independent of the automatic scheduler."""
    src = db.scalar(select(Source).where(Source.key == key))
    if (
        not get_settings().notify_changes_hold
        or not src
        or src.status != "active"
        or src.permission in ("prohibited", "manual_only")
        or src.access_method not in ("rss", "html_list", "sitemap")
    ):
        raise ValueError("pilot requires delivery hold and an active, crawlable source")
    jobs.enqueue(
        db, "source.sync", {"source_id": str(src.id)}, dedupe_key=f"sync:{src.id}", priority=jobs.SOURCE_SYNC_PRIORITY
    )
    db.commit()
    return str(src.id)


def schedule(db) -> int:
    """Enqueue periodic work. Safe to call from every worker on every tick: one tick runs at a time (advisory
    lock), a source sync is deduped while active, and reminders/housekeeping run once per hour."""
    if not db.scalar(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": SCHEDULE_LOCK}):
        db.rollback()
        return 0
    n = 0
    now = utcnow()
    for src in db.scalars(
        select(Source).where(Source.status == "active", Source.access_method.in_(("rss", "html_list", "sitemap")))
    ):
        if src.permission in ("prohibited", "manual_only"):
            continue
        due = src.last_run_at is None or now - src.last_run_at >= timedelta(hours=src.effective_interval_hours)
        if due and jobs.enqueue(
            db,
            "source.sync",
            {"source_id": str(src.id)},
            dedupe_key=f"sync:{src.id}",
            priority=jobs.SOURCE_SYNC_PRIORITY,
        ):
            n += 1
    n += jobs.enqueue_periodic(db, "catalog.refresh", now.strftime("%Y%m%d"), priority=45)
    if get_settings().notify_changes_hold:
        db.commit()
        return n
    hour = now.strftime("%Y%m%d%H")
    n += jobs.enqueue_periodic(db, "reminders.deadlines", hour)
    n += jobs.enqueue_periodic(db, "housekeeping", hour)
    # Daily and model-free: values an older version of a field's rule produced are read again with the current rule.
    # New rules do not wait for tomorrow: their version is part of the key.
    n += jobs.enqueue_periodic(db, "catalog.reread", f"{now:%Y%m%d}:{rules_version()}")
    if get_settings().discovery_rss_sources:
        n += jobs.enqueue_periodic(db, "source.discover", now.strftime("%Y%m%d"), priority=90)
    if get_settings().detail_sources:
        n += jobs.enqueue_periodic(db, "catalog.details", now.strftime("%Y%m%d"), priority=110)
    if get_settings().semantic_reading == "on":
        # Daily, after the morning source syncs; bounded by its own limit and the reader's daily call budget.
        n += jobs.enqueue_periodic(db, "catalog.enrich", now.strftime("%Y%m%d"), {"limit": 10})
    db.commit()
    return n


HEARTBEAT_EVERY_S = 30


def beat(db, worker_id: str, mode: str, started_at, ok: int, failed: int, *, stopped: bool = False) -> None:
    """Record that this worker is alive (or has stopped). The admin dashboard reads worker health from these rows."""
    now = utcnow()
    host, _, pid = worker_id.rpartition(":")
    values = {
        "worker_id": worker_id,
        "hostname": host[:120],
        "pid": int(pid or 0),
        "mode": mode,
        "started_at": started_at,
        "last_seen_at": now,
        "stopped_at": now if stopped else None,
        "jobs_succeeded": ok,
        "jobs_failed": failed,
    }
    stmt = insert(WorkerHeartbeat).values(**values)
    db.execute(stmt.on_conflict_do_update(index_elements=["worker_id"], set_={k: stmt.excluded[k] for k in values}))
    db.commit()


def run_one(db, job) -> bool:
    """Run a claimed job; True if it succeeded."""
    fn = jobs.HANDLERS.get(job.kind)
    if fn is None:
        jobs.fail(db, job, f"no handler for {job.kind}", permanent=True)
        return False
    try:
        result = fn(db, job.payload)
        jobs.complete(db, job, result)
        log.info("job %s %s succeeded", job.kind, job.id)
        return True
    except jobs.PermanentError as exc:
        db.rollback()
        jobs.fail(db, db.merge(job), str(exc), permanent=True)
        log.warning("job %s %s failed permanently: %s", job.kind, job.id, exc)
    except Exception as exc:
        db.rollback()
        retry = getattr(exc.__cause__, "retry_after", 0) or getattr(exc, "retry_after", 0)
        jobs.fail(
            db, db.merge(job), f"{exc.__class__.__name__}: {exc}\n{traceback.format_exc()[-1500:]}", retry_after=retry
        )
        log.warning("job %s %s failed (attempt %s): %s", job.kind, job.id, job.attempts, exc)
    return False


def main(argv: list[str] | None = None) -> None:
    import argparse

    parser = argparse.ArgumentParser(prog="python -m conexus.worker")
    parser.add_argument(
        "--drain",
        action="store_true",
        help="run the scheduler once, process due jobs until the queue is empty or --max-seconds is reached, "
        "then exit (for a scheduled job instead of an always-on worker)",
    )
    parser.add_argument("--max-seconds", type=float, default=540.0, help="with --drain: stop claiming after this")
    parser.add_argument(
        "--pilot-source", help="only sync this source and process its discovered documents (requires --drain and hold)"
    )
    args = parser.parse_args(argv)
    if args.pilot_source is not None and (not args.drain or not args.pilot_source.strip()):
        parser.error("--pilot-source requires --drain and a source key")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # avoid logging URLs from submitted documents
    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)
    settings = get_settings()
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    Session = session_factory()
    pilot_source_id = None
    if args.pilot_source is not None:
        with Session() as db:
            pilot_source_id = queue_pilot(db, args.pilot_source)
    last_schedule = None
    deadline = time.monotonic() + args.max_seconds if args.drain else None
    processed = failed = 0
    mode = "drain" if args.drain else "loop"
    started_at = utcnow()
    last_beat = 0.0
    log.info("worker %s started%s", worker_id, f" (drain, at most {args.max_seconds:.0f}s)" if args.drain else "")
    while _running:
        if deadline is not None and time.monotonic() >= deadline:
            log.info("drain time limit reached")
            break
        with Session() as db:
            if time.monotonic() - last_beat > HEARTBEAT_EVERY_S:
                try:
                    beat(db, worker_id, mode, started_at, processed - failed, failed)
                except Exception as exc:  # noqa: BLE001 - a missing heartbeat must not stop the worker
                    db.rollback()
                    log.warning("heartbeat failed: %s", exc)
                last_beat = time.monotonic()
            if last_schedule is None or (not args.drain and time.monotonic() - last_schedule > 60):
                if recovered := jobs.recover_stale(db, pilot_source_id=pilot_source_id):
                    log.warning("recovered %s stale job(s)", recovered)
                if pilot_source_id is None and settings.scheduler_enabled:
                    schedule(db)
                last_schedule = time.monotonic()
            job = jobs.claim(db, worker_id, pilot_source_id=pilot_source_id)
            if job is None:
                if args.drain:
                    break
                time.sleep(settings.worker_poll_interval_s)
                continue
            if not run_one(db, job):
                failed += 1
            processed += 1
    with Session() as db:
        try:
            beat(db, worker_id, mode, started_at, processed - failed, failed, stopped=True)
        except Exception as exc:  # noqa: BLE001
            log.warning("final heartbeat failed: %s", exc)
        if args.drain:
            outcome = jobs.drain_outcome(db, started_at, pilot_source_id=pilot_source_id)
    log.info("worker %s stopped attempts=%s failed_attempts=%s", worker_id, processed, failed)
    if args.drain:
        log.info("drain outcome %s", " ".join(f"{key}={n}" for key, n in outcome.items()))
        if any(outcome.values()):
            raise SystemExit(1)


if __name__ == "__main__":
    main()
