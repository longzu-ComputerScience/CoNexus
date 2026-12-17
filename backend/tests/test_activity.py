"""What a source read led to is followed through its own jobs, never guessed; changed rules reach the catalog alone."""

import uuid
from datetime import timedelta

import httpx
from sqlalchemy import select

from conexus import jobs, worker
from conexus.db import utcnow
from conexus.ingestion import activity, pipeline, reread
from conexus.models import Job, SourceDocument
from conexus.models.ops import SourceSyncRun
from tests.test_live_ingestion import http, listing  # noqa: F401  (fixture)


def _read(db, http, src, *paths):  # noqa: F811
    items = "".join(f"<item><title>{p}</title><link>{src.homepage}{p}</link></item>" for p in paths)
    body = f'<rss version="2.0"><channel>{items}</channel></rss>'
    f = http(lambda r: httpx.Response(404) if r.url.path == "/robots.txt" else httpx.Response(200, text=body))
    pipeline.sync_source(db, src, f)
    run = db.scalar(
        select(SourceSyncRun).where(SourceSyncRun.source_id == src.id).order_by(SourceSyncRun.finished_at.desc())
    )
    docs = select(SourceDocument.id).where(SourceDocument.source_id == src.id)
    found = db.scalars(select(Job).where(Job.kind == "document.process")).all()
    mine = {str(i) for i in db.scalars(docs)}
    return run, [j for j in found if j.payload["document_id"] in mine]


def _finish(job, **result):
    job.status, job.result, job.finished_at = "succeeded", result, utcnow()


def test_a_new_page_is_not_yet_a_new_competition(db, http):  # noqa: F811
    src = listing(db)
    run, made = _read(db, http, src, "a", "b", "c", "d")
    assert len(made) == 4 and {j.payload["run_id"] for j in made} == {str(run.id)}
    traced = activity._jobs_of(db, [run])[run.id]
    assert [activity.outcome(j) for j in traced] == ["waiting"] * 4
    _finish(made[0], state="resolved", decision="new", publication="published", changes=[])
    _finish(made[1], state="resolved", decision="new", publication="review", changes=[])
    _finish(made[2], state="skipped", classification="other")
    _finish(made[3], state="resolved", decision="existing", publication="published", changes=["deadline_extended"])
    # Someone's own submission from the same site at the same moment is not part of the read.
    doc = SourceDocument(source_id=src.id, url=f"{src.homepage}sent-{uuid.uuid4().hex}")
    db.add(doc)
    db.flush()
    jobs.enqueue(db, "document.process", {"document_id": str(doc.id)})
    db.commit()
    r = activity._round([(run, src.key, src.name)], activity._jobs_of(db, [run]), {}, {})
    assert r["new_urls"] == 4 and r["traced"]
    assert {k: v for k, v in r["counts"].items() if v} == {
        "published": 1,
        "held": 1,
        "not_competition": 1,
        "updated": 1,
    }


def test_a_read_whose_jobs_are_gone_says_unknown_instead_of_zero(db, http):  # noqa: F811
    src = listing(db)
    run, made = _read(db, http, src, "a", "b")
    for j in made:  # the way reads before run_id were recorded
        j.payload = {k: v for k, v in j.payload.items() if k != "run_id"}
    db.commit()
    assert len(activity._jobs_of(db, [run])[run.id]) == 2
    db.delete(made[0])
    db.commit()
    r = activity._round([(run, src.key, src.name)], activity._jobs_of(db, [run]), {}, {})
    assert r["new_urls"] == 2 and r["traced"] is False and r["counts"] is None


def test_the_feed_is_for_staff(make_user):
    assert make_user().get("/api/admin/activity").status_code == 401
    events = make_user(role="moderator").get("/api/admin/activity").json()["events"]
    assert [e["at"] for e in events] == sorted((e["at"] for e in events), reverse=True)


def test_rereading_continues_batch_by_batch_and_passes_a_dead_page_once(db, monkeypatch):
    ids = sorted((uuid.uuid4() for _ in range(5)), key=str)
    monkeypatch.setattr(reread, "stale", lambda _: {i: {"team_size"} for i in ids})  # none ever gets its mark
    monkeypatch.setattr(reread, "refresh_derived", lambda _: {})
    monkeypatch.setattr(reread, "PER_RUN", 2)
    seen, after = [], ""
    for left in (3, 1, 0):
        out = reread.plan(db, after)
        assert out["left"] == left
        follow = db.scalar(select(Job).where(Job.kind == "catalog.reread", Job.dedupe_key.like("%:after:%")))
        assert (follow is not None) == (left > 0)
        if follow:
            assert follow.run_after > utcnow() + timedelta(minutes=5)
            after = follow.payload["after"]
            db.delete(follow)
            db.commit()
        seen.append(out["queued"])
    assert seen == [2, 2, 1]


def test_new_rules_do_not_wait_for_the_next_day(db, monkeypatch):
    from conexus.config import get_settings

    monkeypatch.setattr(get_settings(), "notify_changes_hold", False)
    planned = lambda: set(  # noqa: E731
        db.scalars(select(Job.dedupe_key).where(Job.kind == "catalog.reread", Job.dedupe_key.not_like("%after%")))
    )
    worker.schedule(db)
    first = planned()
    worker.schedule(db)
    assert planned() == first
    monkeypatch.setitem(reread.CURRENT_METHODS, "team_size", "rules:next")
    worker.schedule(db)
    assert len(planned()) == len(first) + 1
