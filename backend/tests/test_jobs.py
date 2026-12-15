"""Job queue and scheduler: enqueue/dedupe, SKIP LOCKED claiming, retry/backoff, dead letters, stale-lock
recovery, once-per-period scheduling and pruning. Runs against the isolated test database."""

from datetime import timedelta

import pytest
from sqlalchemy import delete, func, select, update

from conexus import jobs
from conexus.db import session_factory, utcnow
from conexus.models import Job


@pytest.fixture
def q(db):
    db.execute(delete(Job))
    db.commit()
    yield db
    db.rollback()
    db.execute(delete(Job))
    db.commit()


@pytest.fixture
def test_handlers():
    calls = []

    @jobs.handler("test.ok")
    def ok(db, payload):
        calls.append(payload)
        return {"echo": payload.get("n")}

    @jobs.handler("test.flaky")
    def flaky(db, payload):
        raise RuntimeError("temporary")

    @jobs.handler("test.broken")
    def broken(db, payload):
        raise jobs.PermanentError("bad input")

    yield calls
    for k in ("test.ok", "test.flaky", "test.broken"):
        jobs.HANDLERS.pop(k, None)


def count(db, **where) -> int:
    stmt = select(func.count()).select_from(Job)
    for k, v in where.items():
        stmt = stmt.where(getattr(Job, k) == v)
    return db.scalar(stmt)


def test_enqueue_dedupes_only_while_active(q):
    assert jobs.enqueue(q, "test.ok", {}, dedupe_key="k1")
    assert not jobs.enqueue(q, "test.ok", {}, dedupe_key="k1")
    q.commit()
    job = jobs.claim(q, "w1")
    assert not jobs.enqueue(q, "test.ok", {}, dedupe_key="k1")  # running still counts
    jobs.complete(q, job, {})
    # A finished job does not block new work with the same key (e.g. re-processing a document later).
    assert jobs.enqueue(q, "test.ok", {}, dedupe_key="k1")


def test_immediate_jobs_use_the_same_clock_for_enqueue_and_claim(q, monkeypatch):
    future = utcnow() + timedelta(minutes=10)
    monkeypatch.setattr(jobs, "utcnow", lambda: future)
    assert jobs.enqueue(q, "test.ok", {}, dedupe_key="db-clock")
    q.commit()
    job = jobs.claim(q, "w1")
    assert job is not None and job.dedupe_key == "db-clock"


def test_periodic_job_runs_once_per_period(q):
    assert jobs.enqueue_periodic(q, "test.ok", "2026120510")
    q.commit()
    jobs.complete(q, jobs.claim(q, "w1"), {})
    # Regression: the scheduler used to re-enqueue a finished periodic job on every tick (once a minute).
    assert not jobs.enqueue_periodic(q, "test.ok", "2026120510")
    assert jobs.enqueue_periodic(q, "test.ok", "2026120511")


def test_schedule_tick_is_idempotent_within_an_hour(q):
    from conexus.worker import schedule

    schedule(q)
    for job in q.scalars(select(Job).where(Job.kind.in_(("reminders.deadlines", "housekeeping")))):
        job.status, job.finished_at = "succeeded", utcnow()
    q.commit()
    schedule(q)
    assert count(q, kind="reminders.deadlines") == 1
    assert count(q, kind="housekeeping") == 1
    syncs = count(q, kind="source.sync")
    schedule(q)  # active source syncs are not duplicated either
    assert count(q, kind="source.sync") == syncs


def test_concurrent_claims_never_take_the_same_job(q):
    for n in range(3):
        jobs.enqueue(q, "test.ok", {"n": n})
    q.commit()
    other = session_factory()()
    try:
        a, b = jobs.claim(q, "w1"), jobs.claim(other, "w2")
        assert a and b and a.id != b.id
        assert {a.locked_by, b.locked_by} == {"w1", "w2"}
    finally:
        other.close()


def test_success_retry_dead_and_permanent_failure(q, test_handlers):
    from conexus.worker import run_one

    jobs.enqueue(q, "test.ok", {"n": 7})
    jobs.enqueue(q, "test.flaky", {}, max_attempts=2)
    jobs.enqueue(q, "test.broken", {})
    jobs.enqueue(q, "test.unknown", {})
    q.commit()
    for _ in range(4):
        run_one(q, jobs.claim(q, "w1"))

    ok = q.scalar(select(Job).where(Job.kind == "test.ok"))
    assert ok.status == "succeeded" and ok.result == {"echo": 7} and test_handlers == [{"n": 7}]
    assert q.scalar(select(Job.status).where(Job.kind == "test.broken")) == "failed"
    assert q.scalar(select(Job.status).where(Job.kind == "test.unknown")) == "failed"

    flaky = q.scalar(select(Job).where(Job.kind == "test.flaky"))
    assert flaky.status == "queued" and flaky.run_after > utcnow()  # backed off, not retried at once
    assert "temporary" in flaky.last_error
    flaky.run_after = utcnow() - timedelta(seconds=1)
    q.commit()
    run_one(q, jobs.claim(q, "w1"))
    q.refresh(flaky)
    assert flaky.status == "dead" and flaky.attempts == 2

    assert jobs.retry(q, flaky)  # an operator can requeue a dead job
    assert flaky.status == "queued" and flaky.attempts == 0


def test_stale_locks_are_requeued_or_buried(q):
    jobs.enqueue(q, "test.ok", {}, max_attempts=3)
    jobs.enqueue(q, "test.ok", {}, max_attempts=1)
    q.commit()
    first, second = jobs.claim(q, "gone"), jobs.claim(q, "gone")
    q.execute(update(Job).values(locked_at=utcnow() - jobs.STALE_AFTER - timedelta(minutes=1)))
    q.commit()
    assert jobs.recover_stale(q) == 2
    q.refresh(first)
    q.refresh(second)
    by_max = {j.max_attempts: j for j in (first, second)}
    assert by_max[3].status == "queued" and by_max[3].locked_by is None
    # Its single attempt was used by the worker that disappeared: it must not loop forever.
    assert by_max[1].status == "dead" and by_max[1].finished_at is not None


def test_housekeeping_prunes_old_finished_jobs(q):
    from conexus.tasks import housekeeping

    long_ago = utcnow() - timedelta(days=30)
    for status in ("succeeded", "dead", "queued"):
        q.add(Job(kind="test.ok", payload={}, status=status, finished_at=long_ago, result={}))
    q.add(Job(kind="test.ok", payload={}, status="succeeded", finished_at=utcnow(), result={}))
    q.commit()
    assert housekeeping(q, {})["old_jobs"] == 1
    # Recent successes, failures still worth inspecting, and pending work stay.
    assert count(q, status="succeeded") == 1
    assert count(q, status="dead") == 1
    assert count(q, status="queued") == 1


def test_transaction_pooler_settings_disable_server_side_prepares():
    """Behind a transaction-mode pooler (Supavisor port 6543, PgBouncer) a server-side prepared statement can be
    routed to another backend. With db_prepared_statements off, psycopg never prepares one."""
    from sqlalchemy import create_engine, text

    from conexus.config import Settings
    from conexus.db import engine_options

    url = Settings().database_url
    for prepared, expect_any in ((True, True), (False, False)):
        s = Settings(db_pool_size=1, db_max_overflow=0, db_prepared_statements=prepared)
        engine = create_engine(url, **engine_options(s))
        try:
            with engine.connect() as conn:
                for _ in range(8):  # psycopg prepares after 5 executions by default
                    conn.execute(text("SELECT count(*) FROM jobs WHERE status = :s"), {"s": "queued"})
                n = conn.scalar(text("SELECT count(*) FROM pg_prepared_statements"))
            assert (n > 0) is expect_any
        finally:
            engine.dispose()

    from sqlalchemy.pool import NullPool

    assert engine_options(Settings(db_pool_size=0))["poolclass"] is NullPool


def test_drain_mode_processes_due_jobs_then_exits(q, test_handlers, monkeypatch):
    """A scheduled run (no always-on worker) empties the queue and returns instead of polling forever."""
    from conexus import worker

    monkeypatch.setattr(worker.get_settings(), "scheduler_enabled", False)
    for n in range(3):
        jobs.enqueue(q, "test.ok", {"n": n})
    jobs.enqueue(q, "test.ok", {"n": 99}, run_after=utcnow() + timedelta(hours=1))  # not due yet
    q.commit()
    worker.main(["--drain", "--max-seconds", "30"])
    assert sorted(p["n"] for p in test_handlers) == [0, 1, 2]
    assert count(q, status="succeeded") == 3 and count(q, status="queued") == 1


def test_pooled_connections_are_pinged_only_after_sitting_idle(monkeypatch):
    """A connection used a moment ago is not pinged (a round trip per request); one idle past the threshold is, and a
    dead one is replaced instead of failing the request."""
    from sqlalchemy import create_engine, text
    from sqlalchemy.pool import NullPool

    from conexus import db as dbmod
    from conexus.config import Settings

    engine = create_engine(Settings().database_url, **dbmod.engine_options(Settings(db_pool_size=1, db_max_overflow=0)))
    dbmod.ping_when_idle(engine)
    pings = []
    real_ping = engine.dialect.do_ping
    monkeypatch.setattr(engine.dialect, "do_ping", lambda c: pings.append(1) or real_ping(c))
    try:
        with engine.connect() as conn:
            pid = conn.scalar(text("SELECT pg_backend_pid()"))
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT pg_backend_pid()")) == pid
        assert pings == []
        # The server drops the connection while it sits idle in the pool.
        killer = create_engine(Settings().database_url, poolclass=NullPool)
        with killer.connect() as other:
            other.execute(text("SELECT pg_terminate_backend(:p)"), {"p": pid})
        killer.dispose()
        monkeypatch.setattr(dbmod, "PING_AFTER_IDLE_S", 0.0)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT pg_backend_pid()")) != pid
        assert pings
    finally:
        engine.dispose()


def test_drain_recovers_same_job_without_erasing_failed_attempt(q, test_handlers, monkeypatch, caplog):
    from conexus import worker

    # Collapse the retry delay, keeping the real claim/fail/complete transitions.
    monkeypatch.setattr(jobs, "utcnow", lambda: utcnow() - timedelta(minutes=5))
    calls = []

    def once(db, payload):
        calls.append(1)
        if len(calls) == 1:
            raise jobs.RetryableError("temporary")

    monkeypatch.setitem(jobs.HANDLERS, "test.flaky", once)
    jobs.enqueue(q, "test.flaky")
    q.commit()
    with caplog.at_level("INFO", logger="conexus.worker"):
        worker.main(["--drain"])
    job = q.scalars(select(Job)).one()
    assert (job.status, job.attempts) == ("succeeded", 2)
    assert "failed_attempts=1" in caplog.text and "retry_pending=0" in caplog.text


@pytest.mark.parametrize(
    "kind,limit,expected",
    [("test.broken", 4, "failed"), ("test.flaky", 1, "dead"), ("test.flaky", 3, "queued")],
)
def test_drain_reports_unresolved_failure_despite_other_success(q, test_handlers, kind, limit, expected):
    from conexus import worker

    jobs.enqueue(q, kind, max_attempts=limit)
    jobs.enqueue(q, "test.ok")
    q.commit()
    with pytest.raises(SystemExit) as exc:
        worker.main(["--drain"])
    assert exc.value.code == 1
    assert count(q, status=expected) == 1 and count(q, status="succeeded") == 1


def test_drain_reports_due_backlog_and_ignores_excluded_work(q, test_handlers, monkeypatch):
    from conexus import worker

    jobs.enqueue(q, "test.ok")
    q.commit()
    with pytest.raises(SystemExit) as exc:
        worker.main(["--drain", "--max-seconds", "0"])
    assert exc.value.code == 1 and count(q, status="queued") == 1
    monkeypatch.setattr(worker.get_settings(), "notify_changes_hold", True)
    worker.main(["--drain"])
    assert count(q, status="queued") == 1


def test_drain_fails_for_newly_dead_stale_job_only(q, test_handlers):
    from conexus import worker

    jobs.enqueue(q, "test.ok", max_attempts=1)
    job = jobs.claim(q, "crashed")
    job.locked_at = utcnow() - timedelta(hours=1)
    q.commit()
    with pytest.raises(SystemExit) as exc:
        worker.main(["--drain"])
    assert exc.value.code == 1 and count(q, status="dead") == 1
    worker.main(["--drain"])  # historical failure is still recorded, not a new drain failure
    assert count(q, status="dead") == 1
