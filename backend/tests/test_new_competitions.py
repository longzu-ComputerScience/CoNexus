"""'Mới': when a competition first became public, the tag on its card, and new competitions first while browsing."""

import uuid
from datetime import UTC, date, datetime, timedelta

from conexus.competitions.service import refresh_search
from conexus.db import session_factory
from conexus.models import Competition


def make(title: str, state: str = "draft", deadline_in: int = 20, **kw) -> Competition:
    return Competition(
        slug=f"new-{uuid.uuid4().hex[:8]}",
        title=title,
        data_origin="moderator",
        publication_state=state,
        categories=kw.pop("categories", ["science"]),
        registration_deadline_on=date.today() + timedelta(days=deadline_in),
        **kw,
    )


def test_first_publication_is_recorded_once_whoever_publishes():
    with session_factory()() as db:
        c = make("Bản nháp")
        db.add(c)
        db.flush()
        assert c.first_published_at is None
        c.publication_state = "review"
        assert c.first_published_at is None
        c.publication_state = "published"
        first = c.first_published_at
        assert first is not None
        # A dispute, a moderator putting it back, an edit: still the same first publication.
        c.publication_state = "disputed"
        c.publication_state = "published"
        c.title = "Đã sửa"
        assert c.first_published_at == first
        db.rollback()


def test_browsing_puts_deadlines_this_week_then_new_competitions_first(anon):
    tag = uuid.uuid4().hex[:6]
    long_ago = datetime.now(UTC) - timedelta(days=30)
    with session_factory()() as db:
        rows = {
            "old_urgent": make(f"Cũ hạn 3 ngày {tag}", "published", deadline_in=3),
            "old_open": make(f"Cũ hạn 15 ngày {tag}", "published", deadline_in=15),
            "new_open": make(f"Mới hạn 40 ngày {tag}", "published", deadline_in=40),
            "new_closed": make(f"Mới đã đóng {tag}", "published", deadline_in=-2),
        }
        for c in rows.values():
            db.add(c)
            db.flush()
            refresh_search(db, c, with_embedding=False)
        # The listener stamps every publication now; the old ones became public a month ago.
        rows["old_urgent"].first_published_at = rows["old_open"].first_published_at = long_ago
        db.commit()
        slug = {k: c.slug for k, c in rows.items()}
    r = anon.get("/api/competitions", params={"category": "science", "page_size": 50, "status": "all"})
    order = [i["slug"] for i in r.json()["items"]]
    pos = {k: order.index(s) for k, s in slug.items()}
    # Urgency first, then new, then the rest; a closed competition is not lifted for being new.
    assert pos["old_urgent"] < pos["new_open"] < pos["old_open"] < pos["new_closed"]
    tags = {i["slug"]: i["is_new"] for i in r.json()["items"]}
    assert [tags[slug[k]] for k in ("old_urgent", "old_open", "new_open", "new_closed")] == [False, False, True, False]


def test_a_search_keeps_relevance_order_whatever_is_new(anon):
    tag = uuid.uuid4().hex[:8]
    with session_factory()() as db:
        exact = make(f"Olympic thiên văn {tag}", "published", first_published_at=datetime.now(UTC) - timedelta(days=60))
        newer = make(f"Cuộc thi khoa học mở rộng {tag}", "published", overview="có phần thiên văn")
        for c in (exact, newer):
            db.add(c)
            db.flush()
            refresh_search(db, c, with_embedding=False)
        exact.first_published_at = datetime.now(UTC) - timedelta(days=60)
        db.commit()
    r = anon.get("/api/competitions", params={"q": f"olympic thiên văn {tag}"})
    titles = [i["title"] for i in r.json()["items"]]
    assert titles and titles[0] == f"Olympic thiên văn {tag}"


def test_watchlist_lists_only_competitions_the_person_may_still_see(make_user):
    u = make_user("Theo dõi")
    with session_factory()() as db:
        live = make("Đang mở", "published", deadline_in=10)
        later = make("Hạn xa", "published", deadline_in=30)
        ended = make("Đã kết thúc", "published", deadline_in=-30)
        withdrawn = make("Đã gỡ", "published", deadline_in=5)
        for c in (live, later, ended, withdrawn):
            db.add(c)
        db.commit()
        slugs = [c.slug for c in (live, later, ended, withdrawn)]
    for s in slugs:
        assert u.put(f"/api/competitions/{s}/watch", json={}).status_code == 200
    with session_factory()() as db:
        from sqlalchemy import update

        db.execute(update(Competition).where(Competition.slug == slugs[3]).values(publication_state="archived"))
        db.commit()
    items = u.get("/api/me/watchlist").json()["items"]
    assert [i["title"] for i in items] == ["Đang mở", "Hạn xa", "Đã kết thúc"]
    assert items[2]["status"] == "closed"


def test_same_day_cutoff_in_active_listing_matches_detail(db, anon, monkeypatch):
    from conexus.competitions import status
    from conexus.search import retrieval

    now = datetime(2026, 12, 14, 20, 11, tzinfo=status.VN_TZ)
    monkeypatch.setattr(status, "local_now", lambda: now)
    monkeypatch.setattr(retrieval, "local_now", lambda: now)
    tag = "cutoffprobe" + uuid.uuid4().hex[:10]
    expired, exact, no_time, hidden = rows = [make(f"Cutoff {tag} {n}", "published") for n in range(4)]
    for c in rows:
        c.registration_deadline_on = now.date()
        db.add(c)
    expired.registration_deadline_time = now.replace(minute=0).time()
    exact.registration_deadline_time = now.time()
    hidden.publication_state = "review"
    db.flush()
    for c in rows:
        refresh_search(db, c, with_embedding=False)
    db.commit()

    def listing(state):
        r = anon.get("/api/competitions", params={"q": tag, "status": state})
        assert r.status_code == 200
        return {item["slug"] for item in r.json()["items"] if tag in item["title"]}

    assert listing("active") == {exact.slug, no_time.slug}
    assert listing("closed") == {expired.slug}
    assert listing("all") == {exact.slug, no_time.slug, expired.slug}
    detail = anon.get(f"/api/competitions/{expired.slug}").json()
    assert detail["status"] == "closed" and not detail["is_new"]
    assert anon.get(f"/api/competitions/{hidden.slug}").status_code == 404
