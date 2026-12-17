"""Contract tests for discovery in a live worker. HTTP is always intercepted."""

import uuid
from datetime import date, timedelta

import httpx
import pytest
from sqlalchemy import delete, select

from conexus import jobs, worker
from conexus.api.insights import source_health
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import fetch, pipeline, policy
from conexus.ingestion.fetch import BlockedByPolicy, Fetcher, FetchResult
from conexus.ingestion.refresh import refresh
from conexus.models import Competition, CompetitionChange, EmailOutbox, Job, ReviewItem, SourceDocument, Watch
from conexus.models.ops import FetchCooldown, SourceSyncRun
from conexus.tasks import deliver_email
from tests.test_editions import Page, initial
from tests.test_pipeline import source


@pytest.fixture
def http(monkeypatch):
    monkeypatch.setattr(fetch, "assert_public_url", lambda url: None)
    monkeypatch.setattr(Fetcher, "_wait_turn", lambda *args: None)
    clients = []

    def build(handler):
        f = Fetcher()
        f.close()
        f._client = httpx.Client(transport=httpx.MockTransport(handler))
        clients.append(f)
        return f

    yield build
    for c in clients:
        c.close()


def listing(db):
    src = source(db, "official")
    src.access_method = "rss"
    src.config = {"feed_url": src.homepage + "feed"}
    db.commit()
    return src


@pytest.mark.parametrize("failure", [401, 403, 429, 500, 503, "network", "disallow"])
def test_robots_fail_closed_and_transient_errors_recover(db, http, failure):
    src = listing(db)
    requests = []
    recovered = False

    def respond(req):
        requests.append(req.url.path)
        if req.url.path != "/robots.txt":
            return httpx.Response(200, content=b'<rss version="2.0"><channel/></rss>')
        if recovered:
            return httpx.Response(404)
        if failure == "network":
            raise httpx.ConnectError("offline")
        if failure == "disallow":
            return httpx.Response(200, text="User-agent: *\nDisallow: /")
        return httpx.Response(failure, headers={"Retry-After": "1800"} if failure == 429 else {})

    f = http(respond)
    permanent = failure in (401, 403, "disallow")
    with pytest.raises(jobs.PermanentError if permanent else jobs.RetryableError):
        pipeline.sync_source(db, src, f)
    assert src.status == ("blocked" if permanent else "active")
    assert src.consecutive_failures == 1 and src.last_success_at is None
    assert requests == ["/robots.txt"]
    row = db.scalar(select(SourceSyncRun).where(SourceSyncRun.source_id == src.id))
    assert row.live and row.error and row.finished_at >= row.started_at
    if not permanent:
        assert src.effective_interval_hours == 2 * src.update_interval_hours
        recovered = True
        with pytest.raises(jobs.RetryableError):
            pipeline.sync_source(db, src, f)
        assert requests == ["/robots.txt"] and src.effective_interval_hours == 4 * src.update_interval_hours
        if failure == 429:
            cooldown = db.get(FetchCooldown, src.domain)
            assert cooldown.retry_at > utcnow() + timedelta(minutes=29)
            with pytest.raises(jobs.RetryableError):
                pipeline.sync_source(db, src, http(respond))
            assert requests == ["/robots.txt"]
            cooldown.retry_at = utcnow() - timedelta(seconds=2)
            db.commit()
        f._robots.clear()
        pipeline.sync_source(db, src, f)
        assert requests[-2:] == ["/robots.txt", "/feed"]
        assert src.last_success_at and src.consecutive_failures == 0 and not src.last_error


@pytest.mark.parametrize("code", [401, 403, 429, 503])
def test_listing_http_response_not_parsed_as_a_success(db, http, code):
    src = listing(db)
    f = http(lambda req: httpx.Response(404 if req.url.path == "/robots.txt" else code))
    with pytest.raises(jobs.PermanentError if code in (401, 403) else jobs.RetryableError):
        pipeline.sync_source(db, src, f)
    assert (src.status == "blocked") == (code in (401, 403))
    assert src.last_success_at is None


@pytest.mark.parametrize("on_robots", [True, False])
def test_registry_applies_to_every_redirect_including_robots(db, http, on_robots):
    src = source(db, "official")
    src.permission = "prohibited"
    db.flush()
    calls = []

    def reply(req):
        calls.append(req.url.host)
        if not on_robots and req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(302, headers={"Location": f"https://sub.{src.domain}./page"})

    with policy.registry(db, manual=True), pytest.raises(BlockedByPolicy):
        http(reply).get("https://allowed.example.org/article")
    assert set(calls) == {"allowed.example.org"}


def test_submit_prohibited_and_manual_only(db, make_user, monkeypatch):
    user = make_user()
    monkeypatch.setattr(fetch, "assert_public_url", lambda url: None)
    r = user.post("/api/submissions", json={"url": "https://m.facebook.com./event"})
    assert r.status_code == 422 and "văn bản" in r.text
    # The way in for a post is its text: the link stays for the moderator and the submitter, and is never fetched.
    text = (
        "Cuộc thi sáng tạo dành cho sinh viên, hạn đăng ký 30/12/2026, nộp bài trực tuyến qua biểu mẫu của ban tổ chức."
    )
    post = "https://www.facebook.com/clb.example/posts/123"
    sent = user.post("/api/submissions", json={"text": text, "posted_at": post})
    assert sent.status_code == 202
    assert db.get(SourceDocument, uuid.UUID(sent.json()["id"])).url.endswith("#" + post)
    assert user.post("/api/submissions", json={"text": text, "posted_at": "https://evil.example/x"}).status_code == 422
    for host in ("devpost.com", "www.kaggle.com"):
        assert user.post("/api/submissions", json={"url": f"https://{host}/test"}).status_code == 202


def test_live_job_ignores_cache_and_replay_never_changes_freshness(db, http, monkeypatch, tmp_path):
    import hashlib
    import json

    src = listing(db)
    url = src.config["feed_url"]
    key = hashlib.sha256(url.encode()).hexdigest()
    directory = tmp_path / key[:2]
    directory.mkdir()
    (directory / f"{key}.bin").write_bytes(b"stale")
    (directory / f"{key}.json").write_text(json.dumps({"final_url": url, "content_type": "text/xml", "status": 200}))
    monkeypatch.setattr(get_settings(), "fetch_cache_dir", str(tmp_path))
    body = f'<rss version="2.0"><channel><item><link>{src.homepage}contest</link></item></channel></rss>'
    client = http(lambda r: httpx.Response(404) if r.url.path == "/robots.txt" else httpx.Response(200, text=body))
    monkeypatch.setattr(pipeline, "_fetcher", client)
    assert pipeline._job_sync_source(db, {"source_id": str(src.id)})["new"] == 1
    assert (directory / f"{key}.bin").read_bytes() == b"stale"
    last = src.last_success_at
    assert last and next(x for x in source_health(db) if x["key"] == src.key)["last_discovery"] == last

    class Cached:
        def get(self, url, **kw):
            return FetchResult(url, url, 200, "text/xml", body.encode(), from_cache=True)

    assert pipeline.sync_source(db, src, Cached()) == {"skipped": "replay"}
    assert src.last_success_at == last
    _, doc, comp = initial(db)
    before = (doc.fetched_at, comp.last_checked_at, doc.content_hash)
    assert pipeline.process_document(db, doc.id, Cached()) == {"skipped": "replay"}
    assert (doc.fetched_at, comp.last_checked_at, doc.content_hash) == before


def test_schedule_lists_all_due_sources_before_documents(db, monkeypatch):
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    db.execute(delete(Job))
    worker.schedule(db)
    first = jobs.claim(db, "test")
    assert first.kind == "source.sync"
    for _ in range(50):
        jobs.enqueue(db, "document.process", {"origin": "source.sync"}, priority=50)
    for _ in range(8):
        assert jobs.claim(db, "test").kind == "source.sync"
    db.execute(delete(Job))
    db.commit()


def test_pilot_allows_only_discovery_and_holds_notifications(db, monkeypatch, make_user):
    watcher = make_user()
    mod = make_user(role="moderator")
    admin = make_user(role="admin")
    base, doc, comp = initial(db, edition="", deadline="24/12/2026")
    db.add(Watch(user_id=uuid.UUID(watcher.user["id"]), competition_id=comp.id))
    db.execute(delete(Job))
    for kind in (
        "github.analyze_repo",
        "reminders.deadlines",
        "housekeeping",
        "catalog.enrich",
        "document.reread",
        "email.send",
        "posters.render",
        "competition.reindex",
        "document.process",
        "unknown",
    ):
        jobs.enqueue(db, kind, {}, priority=1)
    jobs.enqueue(db, "document.process", {"origin": "catalog.enrich"})
    db.commit()
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    assert jobs.recover_stale(db) == 0 and jobs.claim(db, "test") is None
    result = pipeline.process_document(db, doc.id, Page(base, "12/01/2027"))
    assert "deadline_extended" in result["changes"]
    ch = db.scalar(
        select(CompetitionChange).where(
            CompetitionChange.competition_id == comp.id, CompetitionChange.field_name == "registration_deadline"
        )
    )
    assert ch.notification_review == "held"
    assert jobs.claim(db, "test") is None
    assert pipeline._job_notify_changes(db, {"change_ids": [str(ch.id)]})["notifications"] == 0
    data = admin.get("/api/admin/operations").json()
    assert any(c["id"] == str(ch.id) for c in data["held"])
    path = f"/api/admin/operations/changes/{ch.id}/release"
    assert mod.post(path).status_code == 403
    assert admin.post(path).status_code == 200
    assert admin.post(path).status_code == 409
    assert jobs.claim(db, "test") is None
    monkeypatch.setattr(get_settings(), "notify_changes_hold", False)
    job = jobs.claim(db, "test", kinds=["notify.changes"])
    assert job and worker.run_one(db, job) and job.result["notifications"] == 1
    db.execute(delete(Job))
    db.commit()


def test_source_pilot_scopes_scheduling_claims_and_recovery(db, monkeypatch, make_user):
    watcher = make_user()
    src, other = listing(db), listing(db)
    db.execute(delete(Job))
    docs = [
        SourceDocument(source_id=s.id, url=s.homepage + path, submitted_by=user)
        for s, path, user in [
            (src, "eligible", None),
            (src, "submitted", uuid.UUID(watcher.user["id"])),
            (other, "other", None),
        ]
    ]
    db.add_all(docs)
    db.flush()
    for doc in docs:
        jobs.enqueue(db, "document.process", {"origin": "source.sync", "document_id": str(doc.id)})
    jobs.enqueue(db, "source.sync", {"source_id": str(other.id)})
    jobs.enqueue(db, "catalog.refresh", {})
    jobs.enqueue(db, "document.process", {"origin": "catalog.refresh", "document_id": str(docs[0].id)})
    jobs.enqueue(
        db, "document.process", {"origin": "source.sync", "document_id": str(docs[0].id), "force": {"new": True}}
    )
    db.commit()
    with pytest.raises(ValueError):
        worker.queue_pilot(db, src.key)
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    with pytest.raises(ValueError):
        worker.queue_pilot(db, "not-a-source")
    other.status = "blocked"
    db.flush()
    with pytest.raises(ValueError):
        worker.queue_pilot(db, other.key)
    started = utcnow()
    pilot = worker.queue_pilot(db, src.key)
    assert pilot == str(src.id)
    assert jobs.drain_outcome(db, started, pilot_source_id=pilot)["due"] == 2
    assert jobs.claim(db, "pilot", pilot_source_id=pilot).payload == {"source_id": pilot}
    doc_job = jobs.claim(db, "pilot", pilot_source_id=pilot)
    assert doc_job.payload["document_id"] == str(docs[0].id)
    assert jobs.claim(db, "pilot", pilot_source_id=pilot) is None
    assert jobs.drain_outcome(db, started, pilot_source_id=pilot)["running"] == 2
    for job in db.scalars(select(Job)):
        job.status, job.locked_at = "running", utcnow() - timedelta(hours=1)
    db.commit()
    assert jobs.recover_stale(db, pilot_source_id=pilot) == 2
    db.commit()
    db.expire_all()
    assert len(db.scalars(select(Job).where(Job.status == "running")).all()) == 6
    for _ in range(2):
        jobs.complete(db, jobs.claim(db, "pilot", pilot_source_id=pilot), {})
    assert not any(jobs.drain_outcome(db, started, pilot_source_id=pilot).values())
    db.execute(delete(Job))
    db.commit()


def test_expired_mail_cannot_leak_after_hold(db, monkeypatch):
    msg = EmailOutbox(
        to_address="user@example.com",
        subject="verify",
        body_text="link?token=obsolete",
        created_at=utcnow() - timedelta(days=5),
    )
    db.add(msg)
    db.commit()
    monkeypatch.setattr(get_settings(), "smtp_host", "fake.invalid")
    monkeypatch.setattr("conexus.tasks._smtp_send", lambda *a: pytest.fail("sent expired email"))
    assert deliver_email(db, msg.id) == {"skipped": "expired"}
    assert msg.status == "expired" and "obsolete" not in msg.body_text


def test_daily_refresh_prioritizes_watched_official_and_skips_recent_or_closed(db, make_user):
    from sqlalchemy.orm import Session

    user = make_user()
    # The handler commits. Keep its entire catalog and queue in a savepoint under a test-owned transaction.
    with db.get_bind().connect() as conn:
        outer = conn.begin()
        with Session(conn, join_transaction_mode="create_savepoint") as scoped:
            _assert_refresh(scoped, user)
        outer.rollback()


def _assert_refresh(db, user):
    from conexus.competitions.status import local_now

    db.execute(delete(Job))
    src = source(db, "official")
    other = source(db, "aggregator")
    today = local_now().date()
    docs = []
    for n in range(35):
        c = Competition(
            slug=uuid.uuid4().hex,
            title="Refresh",
            publication_state="published",
            registration_deadline_on=today + timedelta(days=-2 if n == 0 else n),
        )
        db.add(c)
        db.flush()
        d = SourceDocument(
            url=src.homepage + str(n),
            source_id=src.id,
            competition_id=c.id,
            state="resolved",
            fetched_at=utcnow() - timedelta(days=1 if n == 1 else 4),
        )
        db.add(d)
        docs.append(d)
        if n in (1, 34):
            db.add(Watch(user_id=uuid.UUID(user.user["id"]), competition_id=c.id))
            db.add(
                SourceDocument(url=other.homepage + str(n), source_id=other.id, competition_id=c.id, state="resolved")
            )
    db.commit()
    assert refresh(db, {}) == {"queued": 30}
    queued = [j.payload for j in db.scalars(select(Job).order_by(Job.created_at, Job.id))]
    ids = {j["document_id"] for j in queued}
    assert str(docs[34].id) in ids and not ids.intersection(str(d.id) for d in docs[:2])
    assert all(j["fresh"] and j["origin"] == "catalog.refresh" for j in queued)
    db.execute(delete(Job))
    db.commit()


def test_enrichment_is_explicit_and_disabled_in_the_pilot(db, monkeypatch):
    monkeypatch.setattr(get_settings(), "semantic_reading", "on")
    base, doc, _ = initial(db, edition="", deadline="24/12/2026")
    calls = []
    monkeypatch.setattr(pipeline, "fetcher", lambda: Page(base, "24/12/2026"))
    monkeypatch.setattr(pipeline.providers, "build", lambda *a: calls.append("requested"))
    payload = {"document_id": str(doc.id), "reprocess": True}
    for origin in ("source.sync", "catalog.refresh", None):
        pipeline._job_process_document(db, {**payload, "origin": origin})
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    pipeline._job_process_document(db, {**payload, "origin": "catalog.enrich"})
    assert not calls
    monkeypatch.setattr(get_settings(), "notify_changes_hold", False)
    pipeline._job_process_document(db, {**payload, "origin": "catalog.enrich"})
    assert calls == ["requested"]


def test_dismissed_change_and_supplemental_evidence_stay_silent(db, make_user, monkeypatch):
    admin = make_user(role="admin")
    base, doc, comp = initial(db, edition="", deadline="24/12/2026")
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    match = {"slug": comp.slug, "source": doc.source.key, "identity": base, "fields": ["registration_deadline"]}
    result = pipeline.process_document(db, doc.id, Page(base, "12/01/2027"), catalog_match=match)
    assert "deadline_extended" in result["changes"]
    change = db.scalar(select(CompetitionChange).where(CompetitionChange.competition_id == comp.id))
    assert change.notification_review == "held"
    path = f"/api/admin/operations/changes/{change.id}"
    assert admin.post(f"{path}/dismiss").status_code == 200
    assert admin.post(f"{path}/release").status_code == 409
    monkeypatch.setattr(get_settings(), "notify_changes_hold", False)
    assert pipeline._job_notify_changes(db, {"change_ids": [str(change.id)]}) == {"notifications": 0}


def test_cli_sync_does_not_wait_for_documents_from_the_previous_source(db):
    from argparse import Namespace

    from conexus.cli import cmd_sync

    db.execute(delete(Job))
    src = listing(db)
    jobs.enqueue(db, "document.process", {"origin": "source.sync"}, priority=50)
    db.commit()
    cmd_sync(Namespace(source=[src.key]))
    queued = jobs.claim(db, "test")
    assert queued.kind == "source.sync" and queued.payload["source_id"] == str(src.id)
    db.execute(delete(Job))
    db.commit()


@pytest.mark.parametrize(
    "opens,deadline,end,expected",
    [
        (None, "2027-08-19", "2027-02-20", "review"),  # Hiểu pháp luật
        ("2027-01-09", "2026-12-25", None, "review"),  # S-Talent check-in
        ("2027-03-01", None, "2027-02-28", "review"),
        ("2027-02-20", "2027-02-20", "2027-02-20", "published"),
        ("2027-02-20", None, "2027-02-20", "published"),
        ("2027-02-20", "2027-02-21", "2027-02-22", "published"),
        (None, "2027-02-20", None, "published"),
        (None, None, None, "review"),  # no core facts, not a date conflict
    ],
)
def test_publication_date_order(opens, deadline, end, expected):
    comp = Competition(
        title="Window",
        publication_state="draft",
        registration_url="https://example.org/form",
        registration_opens_on=date.fromisoformat(opens) if opens else None,
        registration_deadline_on=date.fromisoformat(deadline) if deadline else None,
        event_ends_on=date.fromisoformat(end) if end else None,
    )
    reason = pipeline.decide_publication(comp, "aggregator", 6, [])
    assert comp.publication_state == expected
    assert reason == ("date_order" if expected == "review" and (opens or end) else None)


@pytest.mark.parametrize("state", ["published", "disputed", "archived"])
def test_invalid_dates_on_unchanged_page_preserve_history(db, state):
    base, doc, comp = initial(db, edition="", deadline="24/12/2026")
    first = comp.first_published_at
    comp.publication_state = state
    comp.event_ends_on = date(2026, 12, 23)
    db.commit()
    page = Page(base + " ", "24/12/2026")
    result = pipeline.process_document(db, doc.id, page)
    assert result["unchanged"]
    assert comp.first_published_at == first and doc.competition_id == comp.id
    if state == "archived":
        assert comp.publication_state == state and "reason" not in result
        return
    assert result["reason"] == "date_order" and comp.publication_state == "review"
    review = db.scalars(select(ReviewItem).where(ReviewItem.competition_id == comp.id)).one()
    assert review.payload["reason"] == "date_order" and review.status == "open"


def test_extension_after_event_end_requires_review_even_when_previously_public(db):
    base, doc, comp = initial(db, edition="", deadline="24/12/2026")
    comp.event_ends_on = date(2026, 12, 31)
    db.commit()
    result = pipeline.process_document(db, doc.id, Page(base, "12/01/2027"))
    assert result["reason"] == "date_order" and result["publication"] == "review"
    changes = db.scalars(select(CompetitionChange).where(CompetitionChange.competition_id == comp.id)).all()
    assert any(ch.kind == "deadline_extended" and ch.is_significant for ch in changes)
    assert all(
        ch.notification_review == "held" and pipeline.release_issue(comp, ch) for ch in changes if ch.is_significant
    )


def test_date_reread_cannot_leave_an_invalid_public_window(db):
    from conexus.ingestion.reread import reread

    base, doc, comp = initial(db, edition="", deadline="24/12/2026")
    comp.event_ends_on = date(2026, 12, 31)
    db.commit()
    reread(db, doc.id, {"registration_deadline"}, Page(base, "12/01/2027"))
    assert comp.publication_state == "review"
    assert db.scalar(select(ReviewItem).where(ReviewItem.competition_id == comp.id)).payload["reason"] == "date_order"


def test_contradictory_window_blocks_admin_release_and_late_delivery(db, make_user, monkeypatch):
    admin = make_user(role="admin")
    watcher = make_user()
    base, doc, comp = initial(db, edition="", deadline="24/12/2026")
    db.add(Watch(user_id=uuid.UUID(watcher.user["id"]), competition_id=comp.id))
    db.commit()
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    pipeline.process_document(db, doc.id, Page(base, "12/01/2027"))
    change = db.scalar(select(CompetitionChange).where(CompetitionChange.competition_id == comp.id))
    assert change.notification_review == "held"
    path = f"/api/admin/operations/changes/{change.id}/release"
    comp.registration_opens_on = comp.registration_deadline_on + timedelta(days=1)
    db.commit()
    data = admin.get("/api/admin/operations").json()
    assert next(i for i in data["held"] if i["id"] == str(change.id))["release_issue"]
    assert admin.post(path).status_code == 409
    comp.registration_opens_on = comp.registration_deadline_on - timedelta(days=5)
    db.commit()
    assert admin.post(path).status_code == 200
    comp.event_ends_on = comp.registration_deadline_on - timedelta(days=2)
    db.commit()
    monkeypatch.setattr(get_settings(), "notify_changes_hold", False)
    job = jobs.claim(db, "test", kinds=["notify.changes"])
    assert job.payload["approved"] and worker.run_one(db, job)
    assert job.result["notifications"] == 0
