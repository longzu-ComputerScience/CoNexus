"""Admin pins: "Cuộc thi nổi bật" on Discover. Permissions, persistence, audit, visibility and list integrity.
Competitions here are test fixtures created directly, not real data."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select, update

from conexus.competitions.service import refresh_search
from conexus.db import session_factory
from conexus.models import AuditEvent, Competition

DISCOVER = "/api/competitions?page_size=50&suggest=true&featured=true"


def _make(deadline: date | None, state: str = "published", event_ends: date | None = None) -> str:
    with session_factory()() as db:
        c = Competition(
            slug=f"pin-{uuid.uuid4().hex[:8]}",
            title=f"Cuộc thi ghim {uuid.uuid4().hex[:6]}",
            data_origin="moderator",
            publication_state=state,
            categories=["it"],
            registration_deadline_on=deadline,
            event_ends_on=event_ends,
        )
        db.add(c)
        db.flush()
        refresh_search(db, c, with_embedding=False)
        db.commit()
        return str(c.id)


@pytest.fixture(autouse=True)
def no_pins():
    """Pins are global: start and end every test without any."""

    def clear():
        with session_factory()() as db:
            db.execute(update(Competition).values(pinned_at=None, pinned_by_user_id=None))
            db.commit()

    clear()
    yield
    clear()


@pytest.fixture
def admin(make_user):
    return make_user("Admin", role="admin")


def _pin(api, cid: str, pinned: bool = True):
    return api.post(f"/api/admin/competitions/{cid}/pin", json={"pinned": pinned})


def _ids(items) -> list[str]:
    return [c["id"] for c in items]


def test_only_admins_can_pin(make_user, anon):
    cid = _make(date.today() + timedelta(days=10))
    assert anon.post(f"/api/admin/competitions/{cid}/pin", json={"pinned": True}).status_code == 401
    assert _pin(make_user("SV"), cid).status_code == 401  # a site session is not a portal session
    assert _pin(make_user("Mod", role="moderator"), cid).status_code == 403
    with session_factory()() as db:
        assert db.get(Competition, uuid.UUID(cid)).pinned_at is None


def test_pin_and_unpin_persist_and_are_audited(admin):
    cid = _make(date.today() + timedelta(days=10))
    r = _pin(admin, cid)
    assert r.status_code == 200 and r.json()["pinned_at"]
    assert _pin(admin, cid).status_code == 200  # pinning again changes nothing
    with session_factory()() as db:
        c = db.get(Competition, uuid.UUID(cid))
        assert c.pinned_at is not None and str(c.pinned_by_user_id) == admin.user["id"]
    detail = admin.get(f"/api/admin/competitions/{cid}").json()
    assert detail["pinned_at"]
    assert cid in _ids(admin.get("/api/admin/competitions?pinned=true").json()["items"])

    r = _pin(admin, cid, False)
    assert r.status_code == 200 and r.json()["pinned_at"] is None
    with session_factory()() as db:
        c = db.get(Competition, uuid.UUID(cid))
        assert c.pinned_at is None and c.pinned_by_user_id is None
        actions = db.scalars(
            select(AuditEvent.action).where(AuditEvent.target_id == cid).order_by(AuditEvent.created_at)
        ).all()
    assert actions.count("competition.pinned") == 1 and actions.count("competition.unpinned") == 1


def test_featured_for_guests_and_signed_in_users_without_duplicates(admin, anon, make_user):
    cid = _make(date.today() + timedelta(days=10))
    before = anon.get(DISCOVER).json()  # a guest: no suggestions, and nothing pinned yet
    assert before["featured"] == {"items": [], "listed": 0} and cid in _ids(before["items"])
    assert _pin(admin, cid).status_code == 200

    for client in (anon, make_user("SV")):
        data = client.get(DISCOVER).json()
        assert _ids(data["featured"]["items"]) == [cid]
        assert data["featured"]["listed"] == 1
        assert cid not in _ids(data["items"])
        suggested = _ids((data["suggestions"] or {}).get("items", []))
        assert cid not in suggested and not set(suggested) & set(_ids(data["items"]))
        # The list total plus what is shown above it still counts every matching competition once.
        assert data["total"] + data["featured"]["listed"] + len(suggested) == before["total"]


def test_featured_never_touches_search_filters_or_pages(admin, anon):
    cid = _make(date.today() + timedelta(days=10))
    assert _pin(admin, cid).status_code == 200
    title = anon.get(DISCOVER).json()["featured"]["items"][0]["title"]
    # Searching, filtering or another status: no featured row, and the pinned competition is an ordinary result.
    searched = anon.get(f"/api/competitions?featured=true&q={title}").json()
    assert searched["featured"] is None and cid in _ids(searched["items"])
    filtered = anon.get("/api/competitions?featured=true&category=it&page_size=50").json()
    assert filtered["featured"] is None
    every = anon.get("/api/competitions?featured=true&status=all&page_size=50").json()
    assert every["featured"] is None
    # Without the flag (other callers) nothing changes either.
    assert anon.get("/api/competitions?page_size=50").json().get("featured") is None
    # Paging through the default view: no page holds the pinned competition, and no competition shows twice.
    first = anon.get("/api/competitions?featured=true&page_size=5&page=1").json()
    seen: list[str] = []
    for page in range(1, first["total"] // 5 + 2):
        seen += _ids(anon.get(f"/api/competitions?featured=true&page_size=5&page={page}").json()["items"])
    assert cid not in seen and len(seen) == len(set(seen)) == first["total"]


def test_expired_pinned_competition_keeps_its_real_status(admin, anon):
    today = date.today()
    cid = _make(today - timedelta(days=3), event_ends=today + timedelta(days=5))
    total = anon.get(DISCOVER).json()["total"]
    assert _pin(admin, cid).status_code == 200
    data = anon.get(DISCOVER).json()
    (item,) = data["featured"]["items"]
    assert item["id"] == cid and item["status"] == "closed"
    # It was not in the open list, so the list total does not change and `listed` says so.
    assert data["featured"]["listed"] == 0 and data["total"] == total
    assert anon.get(f"/api/competitions/{item['slug']}").json()["status"] == "closed"


def test_non_public_competitions_cannot_be_pinned_or_stay_featured(admin, anon):
    hidden = _make(date.today() + timedelta(days=10), state="review")
    r = _pin(admin, hidden)
    assert r.status_code == 422 and r.json()["error"]["code"] == "not_public"

    cid = _make(date.today() + timedelta(days=10))
    assert _pin(admin, cid).status_code == 200
    for state in ("archived", "review"):
        assert admin.post(f"/api/admin/competitions/{cid}/state", json={"publication_state": state}).status_code == 200
        assert anon.get(DISCOVER).json()["featured"]["items"] == []
    # Published again, it returns to the featured row: the pin itself was kept.
    assert (
        admin.post(f"/api/admin/competitions/{cid}/state", json={"publication_state": "published"}).status_code == 200
    )
    assert _ids(anon.get(DISCOVER).json()["featured"]["items"]) == [cid]


def test_edits_keep_the_pin(admin, anon):
    cid = _make(date.today() + timedelta(days=10))
    assert _pin(admin, cid).status_code == 200
    r = admin.patch(f"/api/admin/competitions/{cid}", json={"overview": "Mô tả đã cập nhật từ nguồn chính thức."})
    assert r.status_code == 200, r.text
    with session_factory()() as db:
        assert db.get(Competition, uuid.UUID(cid)).pinned_at is not None
    assert _ids(anon.get(DISCOVER).json()["featured"]["items"]) == [cid]


def test_pins_are_capped(admin):
    ids = [_make(date.today() + timedelta(days=10)) for _ in range(4)]
    for cid in ids[:3]:
        assert _pin(admin, cid).status_code == 200
    r = _pin(admin, ids[3])
    assert r.status_code == 422 and r.json()["error"]["code"] == "too_many_pins"
    assert _pin(admin, ids[0], False).status_code == 200
    assert _pin(admin, ids[3]).status_code == 200
