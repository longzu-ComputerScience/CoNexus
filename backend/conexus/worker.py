"""Background worker: runs queued jobs and a lightweight scheduler (source syncs, reminders, housekeeping).

Run with `python -m conexus.worker`. Several workers may run concurrently; claiming uses SKIP LOCKED.
"""

from __future__ import annotations

import logging
import os
import signal
import socket
import time
import traceback
from datetime import timedelta

from sqlalchemy import select

import conexus.competitions.posters  # noqa: F401  (registers the poster rendition job)
import conexus.ingestion.pipeline  # noqa: F401  (registers ingestion job handlers)
import conexus.tasks  # noqa: F401  (registers remaining job handlers)
from conexus import jobs
from conexus.config import get_settings
from conexus.db import session_factory, utcnow
from conexus.models import Source

log = logging.getLogger("conexus.worker")
_running = True


def _stop(*_):
    global _running
    _running = False


def schedule(db) -> int:
    """Enqueue periodic work. Dedupe keys make this safe to call from every worker on every tick."""
    n = 0
    now = utcnow()
    for src in db.scalars(
        select(Source).where(Source.status == "active", Source.access_method.in_(("rss", "html_list", "sitemap")))
    ):
        due = src.last_run_at is None or now - src.last_run_at >= timedelta(hours=src.update_interval_hours)
        if due and jobs.enqueue(db, "source.sync", {"source_id": str(src.id)}, dedupe_key=f"sync:{src.id}"):
            n += 1
    hour_key = now.strftime("%Y%m%d")
    n += jobs.enqueue(db, "reminders.deadlines", {}, dedupe_key=f"reminders:{hour_key}")
    n += jobs.enqueue(db, "housekeeping", {}, dedupe_key=f"housekeeping:{hour_key}")
    db.commit()
    return n


def run_one(db, job) -> None:
    fn = jobs.HANDLERS.get(job.kind)
    if fn is None:
        jobs.fail(db, job, f"no handler for {job.kind}", permanent=True)
        return
    try:
        result = fn(db, job.payload)
        jobs.complete(db, job, result)
        log.info("job %s %s ok %s", job.kind, job.id, result)
    except jobs.PermanentError as exc:
        db.rollback()
        jobs.fail(db, db.merge(job), str(exc), permanent=True)
        log.warning("job %s %s failed permanently: %s", job.kind, job.id, exc)
    except Exception as exc:
        db.rollback()
        jobs.fail(db, db.merge(job), f"{exc.__class__.__name__}: {exc}\n{traceback.format_exc()[-1500:]}")
        log.warning("job %s %s failed (attempt %s): %s", job.kind, job.id, job.attempts, exc)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)
    settings = get_settings()
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    Session = session_factory()
    last_schedule = 0.0
    log.info("worker %s started", worker_id)
    while _running:
        with Session() as db:
            if settings.scheduler_enabled and time.monotonic() - last_schedule > 60:
                jobs.recover_stale(db)
                schedule(db)
                last_schedule = time.monotonic()
            job = jobs.claim(db, worker_id)
            if job is None:
                time.sleep(settings.worker_poll_interval_s)
                continue
            run_one(db, job)
    log.info("worker %s stopped", worker_id)


if __name__ == "__main__":
    main()
