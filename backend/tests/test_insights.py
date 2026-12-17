"""Admin dashboard/operations/analytics access, the event beacon's filters, worker heartbeats and retention."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import func, select

from conexus import analytics
from conexus.db import session_factory, utcnow
from conexus.models import AnalyticsEvent, Competition, WorkerHeartbeat

BROWSER = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"}


@pytest.fixture
def comp():
    with session_factory()() as db:
        c = Competition(
            slug=f"events-{uuid.uuid4().hex[:8]}",
            title="Cuộc thi kiểm thử sự kiện",
            data_origin="moderator",
            publication_state="published",
            categories=["technology"],
            registration_deadline_on=date.today() + timedelta(days=20),
        )
        db.add(c)
        db.commit()
        return c.id, c.slug


def events(comp_id, name: str | None = None) -> list[AnalyticsEvent]:
    with session_factory()() as db:
        q = select(AnalyticsEvent).where(AnalyticsEvent.competition_id == comp_id)
        if name:
            q = q.where(AnalyticsEvent.name == name)
        return list(db.scalars(q))


def visit() -> str:
    return uuid.uuid4().hex


def test_admin_pages_require_staff_and_analytics_requires_admin(anon, make_user):
    assert anon.get("/api/admin/dashboard").status_code == 401
    student = make_user()
    for path in ("/api/admin/dashboard", "/api/admin/operations", "/api/admin/pulse", "/api/admin/analytics"):
        assert student.get(path).status_code == 401, path  # a site session is not a portal session
    mod = make_user(role="moderator")
    assert mod.get("/api/admin/dashboard").status_code == 200
    assert mod.get("/api/admin/operations").status_code == 200
    assert mod.get("/api/admin/pulse").status_code == 200
    assert mod.get("/api/admin/analytics").status_code == 403
    admin = make_user(role="admin")
    r = admin.get("/api/admin/analytics")
    assert r.status_code == 200
    assert len(r.json()["series"]) == 30
    assert admin.get("/api/admin/analytics?start=2026-12-06&end=2026-01-01").status_code == 422


def test_a_view_counts_once_per_tab_per_day(anon, comp):
    comp_id, slug = comp
    v = visit()
    for _ in range(3):
        r = anon.post(
            "/api/events", json={"name": "competition_view", "competition": slug, "visit": v}, headers=BROWSER
        )
        assert r.status_code == 204
    anon.post("/api/events", json={"name": "competition_view", "competition": slug, "visit": visit()}, headers=BROWSER)
    rows = events(comp_id, "competition_view")
    assert len(rows) == 2
    assert all(not r.signed_in and not r.internal for r in rows)


def test_bots_and_prefetches_are_not_visits(anon, comp):
    comp_id, slug = comp
    body = {"name": "competition_view", "competition": slug, "visit": visit()}
    anon.post("/api/events", json=body, headers={"User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)"})
    anon.post("/api/events", json=body, headers={**BROWSER, "Sec-Purpose": "prefetch"})
    anon.post("/api/events", json=body, headers={**BROWSER, "Next-Router-Prefetch": "1"})
    anon.post("/api/events", json=body, headers={"User-Agent": "Mozilla/5.0 HeadlessChrome/131.0"})
    assert events(comp_id) == []


def test_unknown_or_unpublished_competitions_are_ignored(anon, comp):
    comp_id, _ = comp
    r = anon.post("/api/events", json={"name": "registration_click", "competition": "does-not-exist", "visit": visit()})
    assert r.status_code == 204
    with session_factory()() as db:
        db.get(Competition, comp_id).publication_state = "draft"
        db.commit()
        slug = db.get(Competition, comp_id).slug
    anon.post(
        "/api/events", json={"name": "registration_click", "competition": slug, "visit": visit()}, headers=BROWSER
    )
    assert events(comp_id) == []


def test_staff_traffic_is_flagged_and_excluded(make_user, comp):
    comp_id, slug = comp
    mod = make_user(role="moderator")
    student = make_user()
    mod.post("/api/events", json={"name": "rules_click", "competition": slug}, headers=BROWSER)
    student.post("/api/events", json={"name": "rules_click", "competition": slug}, headers=BROWSER)
    student.post("/api/events", json={"name": "rules_click", "competition": slug}, headers=BROWSER)  # same day
    rows = events(comp_id, "rules_click")
    assert sorted(r.internal for r in rows) == [False, True]
    assert all(r.signed_in for r in rows)
    with session_factory()() as db:
        today = (utcnow() + analytics.TZ_OFFSET).date()
        top = analytics.summary(db, today, today)["top_competitions"]
    mine = [t for t in top if t["slug"] == slug]
    assert mine == [] or mine[0]["views"] == 0


def test_search_events_keep_no_query_text(anon):
    anon.post(
        "/api/events",
        json={"name": "search", "props": {"q": "học bổng AI", "empty": True, "has_query": True, "category": "bogus"}},
        headers=BROWSER,
    )
    with session_factory()() as db:
        last = db.scalar(
            select(AnalyticsEvent).where(AnalyticsEvent.name == "search").order_by(AnalyticsEvent.id.desc()).limit(1)
        )
    assert last.props == {"empty": True, "has_query": True}


def test_event_names_are_a_closed_list(anon):
    assert anon.post("/api/events", json={"name": "page_view"}, headers=BROWSER).status_code == 422


def test_worker_health_follows_heartbeats(db):
    from conexus.api.insights import worker_health
    from conexus.worker import beat

    with session_factory()() as s:
        s.query(WorkerHeartbeat).delete()
        s.commit()
    assert worker_health(db)["state"] == "never_seen"
    wid = f"test-host:{uuid.uuid4().int % 100000}"
    started = utcnow()
    beat(db, wid, "loop", started, 3, 1)
    health = worker_health(db)
    assert health["state"] == "running"
    assert health["workers"][0]["jobs_failed"] == 1
    beat(db, wid, "loop", started, 4, 1, stopped=True)
    db.expire_all()
    assert worker_health(db)["state"] == "stopped"
    db.query(WorkerHeartbeat).delete()
    db.commit()


def test_housekeeping_drops_events_past_retention(db, comp):
    from conexus.tasks import housekeeping

    comp_id, _ = comp
    old = AnalyticsEvent(
        name="competition_view", competition_id=comp_id, occurred_at=utcnow() - timedelta(days=400), props={}
    )
    fresh = AnalyticsEvent(name="competition_view", competition_id=comp_id, props={})
    db.add_all([old, fresh])
    db.commit()
    result = housekeeping(db, {})
    assert result["old_analytics_events"] >= 1
    assert db.scalar(select(func.count()).where(AnalyticsEvent.competition_id == comp_id)) == 1


def test_review_queue_puts_critical_conflicts_first(make_user, comp):
    from conexus.models import ReviewItem

    comp_id, _ = comp
    with session_factory()() as s:
        s.add_all(
            [
                ReviewItem(kind="low_confidence", summary="trang chưa chắc là cuộc thi", payload={}),
                ReviewItem(
                    kind="field_conflict",
                    competition_id=comp_id,
                    summary="mâu thuẫn hạn đăng ký",
                    payload={"field": "registration_deadline"},
                ),
                ReviewItem(
                    kind="field_conflict",
                    competition_id=comp_id,
                    summary="mâu thuẫn giải thưởng",
                    payload={"field": "prize_text"},
                ),
            ]
        )
        s.commit()
    mod = make_user(role="moderator")
    body = mod.get("/api/admin/review?limit=200").json()
    prios = [i["priority"] for i in body["items"]]
    assert prios == sorted(prios, key=["high", "normal", "low"].index)
    assert body["counts"]["high"] >= 1 and body["total"] == sum(body["counts"].values())
    high = mod.get("/api/admin/review?priority=high").json()
    assert high["items"] and all(i["priority"] == "high" for i in high["items"])


def test_every_gap_on_the_dashboard_opens_the_competitions_it_counted(make_user, comp):
    """The bar says "missing N"; the list behind it must hold exactly those N."""
    from conexus.competitions.completeness import LABELS

    _, slug = comp
    mod = make_user(role="moderator")
    quality = mod.get("/api/admin/pulse").json()["completeness"]
    assert [f["key"] for f in quality["fields"]] == list(LABELS)
    listed = {}
    for f in quality["fields"]:
        rows = mod.get(f"/api/admin/competitions?missing={f['key']}&limit=300").json()["items"]
        assert len(rows) == min(f["missing"], 300), f["key"]
        listed[f["key"]] = {r["slug"] for r in rows}
    assert slug in listed["team_size"] and slug in listed["poster"]
    assert slug not in listed["deadline"] and slug not in listed["categories"]
    assert mod.get("/api/admin/competitions?missing=title").status_code == 422


def test_pulse_counts_finished_jobs_per_day_and_failures_apart(make_user):
    from conexus.models import Job

    mod = make_user(role="moderator")
    before = mod.get("/api/admin/pulse").json()["jobs"]
    assert len(before) == 14
    with session_factory()() as s:
        s.add_all(
            [
                Job(kind="housekeeping", payload={}, status=status, finished_at=utcnow())
                for status in ("succeeded", "failed", "dead")
            ]
        )
        s.commit()
    after = mod.get("/api/admin/pulse").json()["jobs"]
    assert after[-1]["succeeded"] - before[-1]["succeeded"] == 1
    assert after[-1]["failed"] - before[-1]["failed"] == 2
    assert after[:-1] == before[:-1]


def test_the_review_queue_sends_the_facts_to_judge_not_the_whole_stored_reading(make_user):
    from conexus.models import ReviewItem, SourceDocument

    tag = uuid.uuid4().hex[:8]
    fact = {"value": f"X {tag}", "evidence": "câu gốc", "confidence": 0.7}
    with session_factory()() as s:
        doc = SourceDocument(
            url=f"https://{tag}.example.com/p",
            extraction={"fields": {"title": fact}, "semantic": {"result": {"raw": "x" * 5000}}, "skill_mentions": [1]},
        )
        s.add(doc)
        s.flush()
        s.add(ReviewItem(kind="low_confidence", document_id=doc.id, summary=tag, dedupe_key=tag, payload={}))
        s.commit()
    mod = make_user(role="moderator")
    items = mod.get("/api/admin/review?priority=low&limit=200").json()["items"]
    mine = next(i for i in items if i["summary"] == tag)
    assert mine["document"]["extraction"] == {"fields": {"title": fact}}
