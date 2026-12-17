"""Eligibility-first competition recommendations (fixtures are created here, not real data)."""

import uuid
from datetime import date, timedelta

from sqlalchemy import select

from conexus.db import session_factory
from conexus.matching.recommend import recommend_competitions
from conexus.models import (
    Competition,
    CompetitionRequirement,
    EligibilityRule,
    Institution,
    Profile,
    Skill,
    UserSkill,
)


def _comp(db, title: str, rules: list[dict], prize: int | None = None) -> uuid.UUID:
    c = Competition(
        slug=f"rec-{uuid.uuid4().hex[:8]}",
        title=title,
        data_origin="moderator",
        publication_state="published",
        categories=["ai_data"],
        registration_deadline_on=date.today() + timedelta(days=20),
        prize_total_vnd=prize,
    )
    db.add(c)
    db.flush()
    for r in rules:
        db.add(EligibilityRule(competition_id=c.id, **r))
    return c.id


def test_eligible_before_unknown_and_ineligible_left_out(make_user):
    api = make_user("Người dùng đề xuất")
    uid = uuid.UUID(api.user["id"])
    with session_factory()() as db:
        inst = db.scalars(select(Institution).limit(1)).one()
        prof = db.get(Profile, uid)
        prof.institution_id, prof.study_year, prof.interest_categories = inst.id, 2, ["ai_data"]
        # The unknown one carries a big prize so its raw score would win without the eligibility tier.
        unstated = _comp(db, "Không nêu điều kiện", [], prize=500_000_000)
        eligible = _comp(db, "Đủ điều kiện", [{"kind": "student_status", "params": {"levels": ["undergraduate"]}}])
        profile_gap = _comp(db, "Cần ngày sinh", [{"kind": "age_range", "params": {"min": 18, "max": 23}}])
        ineligible = _comp(db, "Chỉ năm cuối", [{"kind": "study_year_range", "params": {"min": 4, "max": 5}}])
        prof.goals = ["awards"]
        db.commit()

        ours = {unstated, eligible, profile_gap, ineligible}
        recs = [r for r in recommend_competitions(db, uid, limit=500) if r["competition"].id in ours]
        ids = [r["competition"].id for r in recs]
        assert ineligible not in ids
        assert ids[0] == eligible and set(ids[1:]) == {unstated, profile_gap}
        by_id = {r["competition"].id: r for r in recs}
        assert by_id[eligible]["eligibility"] == "eligible" and by_id[eligible]["tier"] == 0
        assert "Nguồn chưa nêu điều kiện tham gia" in by_id[unstated]["cautions"]
        assert any(c.startswith("Cần kiểm tra") for c in by_id[profile_gap]["cautions"])

        prof.personalization_enabled = False
        db.commit()
        assert recommend_competitions(db, uid) == []


def _comp_where(db, title: str, mode: str, city: str | None) -> uuid.UUID:
    c = Competition(
        slug=f"rec-{uuid.uuid4().hex[:8]}",
        title=title,
        data_origin="moderator",
        publication_state="published",
        categories=["design"],
        participation_mode=mode,
        venue_city=city,
        registration_deadline_on=date.today() + timedelta(days=20),
    )
    db.add(c)
    db.flush()
    db.add(EligibilityRule(competition_id=c.id, kind="student_status", params={"levels": ["undergraduate"]}))
    return c.id


def test_in_person_events_elsewhere_rank_lower_and_say_where(make_user):
    api = make_user("Người ở Đà Nẵng")
    uid = uuid.UUID(api.user["id"])
    with session_factory()() as db:
        prof = db.get(Profile, uid)
        prof.city, prof.work_mode, prof.interest_categories, prof.institution_other = (
            "Đà Nẵng",
            "online",
            ["design"],
            "X",
        )
        online = _comp_where(db, "Thiết kế trực tuyến", "online", None)
        far = _comp_where(db, "Thiết kế trực tiếp Hà Nội", "offline", "Hà Nội")
        db.commit()
        recs = {r["competition"].id: r for r in recommend_competitions(db, uid, limit=500)}
        assert recs[online]["score"] > recs[far]["score"]
        assert "Thi trực tiếp tại Hà Nội" in recs[far]["cautions"]
        base = {r["competition"].id: r for r in recommend_competitions(db, uid, limit=500, version="baseline")}
        assert base[online]["score"] == base[far]["score"]  # the baseline ignores where it happens


def test_sparse_profiles_still_get_open_competitions_with_a_plain_note(make_user):
    api = make_user("Tân sinh viên")
    uid = uuid.UUID(api.user["id"])
    with session_factory()() as db:
        prof = db.get(Profile, uid)
        prof.institution_other, prof.study_year = "X", 1
        cid = _comp_where(db, "Thiết kế cho mọi người", "online", None)
        db.commit()
        assert recommend_competitions(db, uid, limit=500, version="baseline") == []
        rec = next(r for r in recommend_competitions(db, uid, limit=500) if r["competition"].id == cid)
        assert rec["reasons"][0].startswith("Đang mở đăng ký")
        assert "chưa được cá nhân hóa" in " ".join(rec["cautions"])
        # Once the person types a major, it is used for fields of study until they choose them.
        prof.major = "Thiết kế đồ họa"
        db.commit()
        rec = next(r for r in recommend_competitions(db, uid, limit=500) if r["competition"].id == cid)
        assert rec["reasons"][0].startswith("Phù hợp chuyên ngành")


# --- Discover: suggestions shown above the list are left out of the list ---------------------------------------------


def _all_pages(client, extra: str = "", page_size: int = 5) -> tuple[list[str], int, list]:
    ids, page, total, pages = [], 1, None, []
    while True:
        r = client.get(f"/api/competitions?page_size={page_size}&page={page}{extra}").json()
        total = r["total"] if total is None else total
        assert r["total"] == total, "the total must not change from page to page"
        pages.append(r)
        ids += [c["id"] for c in r["items"]]
        if page * page_size >= r["total"]:
            return ids, total, pages
        page += 1


def _fake_recommender(monkeypatch, ids: list[str]):
    """Stands in for the recommender so the test decides what is suggested (including a duplicate)."""
    from conexus.api import competitions as api

    def fake(db, user_id, *a, **k):
        return [
            {
                "competition": db.get(Competition, uuid.UUID(i)),
                "status": "open",
                "reasons": ["Lý do"],
                "cautions": [],
                "eligibility": "eligible",
                "best_role": None,
            }
            for i in ids
        ]

    monkeypatch.setattr(api, "recommend_competitions", fake)


def test_discover_leaves_the_shown_suggestions_out_of_every_page(make_user, monkeypatch):
    user = make_user("Khám phá")
    with session_factory()() as db:
        for i in range(12):
            _comp(db, f"Cuộc thi khám phá {i}", [])
        db.commit()
    everything, total, _ = _all_pages(user)
    assert len(everything) == len(set(everything)) == total >= 12
    # Five candidates, one repeated: only the first three distinct ones are shown and left out.
    candidates = [everything[3], everything[0], everything[3], everything[7], everything[9], everything[11]]
    _fake_recommender(monkeypatch, candidates)
    shown = [everything[3], everything[0], everything[7]]

    listed, listed_total, pages = _all_pages(user, "&suggest=true")
    assert [s["id"] for s in pages[0]["suggestions"]["items"]] == shown
    assert all(p["suggestions"]["items"] == pages[0]["suggestions"]["items"] for p in pages)
    assert len(listed) == len(set(listed)), "no competition twice across pages"
    assert set(listed) == set(everything) - set(shown), "nothing outside the suggestions goes missing"
    assert listed_total == total - 3 and everything[9] in listed and everything[11] in listed
    assert all(len(p["items"]) == 5 for p in pages[:-1]), "pages stay full"
    # The order of the rest is the list's own order.
    assert listed == [i for i in everything if i not in shown]


def test_discover_shows_everything_when_there_are_no_suggestions(make_user, anon, monkeypatch):
    user = make_user("Không gợi ý")
    everything, total, _ = _all_pages(user)

    # Signed out: no suggestions, nothing excluded.
    r = anon.get("/api/competitions?page_size=50&suggest=true").json()
    assert r["suggestions"] is None and r["total"] == total

    # Searching or filtering: the suggestions are not on the page, so nothing is excluded.
    _fake_recommender(monkeypatch, everything[:3])
    for extra in ("&q=cuộc thi", "&category=ai_data", "&status=all", "&free=true"):
        r = user.get(f"/api/competitions?page_size=50&suggest=true{extra}").json()
        assert r["suggestions"] is None

    # The recommender fails: the catalogue is unaffected.
    from conexus.api import competitions as api

    def broken(*a, **k):
        raise RuntimeError("recommender down")

    monkeypatch.setattr(api, "recommend_competitions", broken)
    r = user.get("/api/competitions?page_size=50&suggest=true").json()
    assert r["suggestions"] is None and r["total"] == total

    # No suggestions (personalisation off or nothing fits): an empty block, nothing excluded.
    _fake_recommender(monkeypatch, [])
    r = user.get("/api/competitions?page_size=50&suggest=true").json()
    assert r["suggestions"] == {"items": []} and r["total"] == total


def test_discover_suggestions_follow_the_real_recommender_and_the_profile(make_user):
    user = make_user("Gợi ý thật")
    uid = uuid.UUID(user.user["id"])
    with session_factory()() as db:
        db.get(Profile, uid).interest_categories = ["ai_data"]
        _comp(db, "Cuộc thi AI cho gợi ý", [{"kind": "student_status", "params": {"levels": ["undergraduate"]}}])
        db.commit()
    r = user.get("/api/competitions?page_size=50&suggest=true").json()
    shown = [s["id"] for s in r["suggestions"]["items"]]
    assert 0 < len(shown) <= 3 and not set(shown) & {c["id"] for c in r["items"]}
    assert all("reasons" in s and "cautions" in s for s in r["suggestions"]["items"])
    # Turning personalisation off changes the set on the next request; nothing stays hidden.
    assert user.patch("/api/me/profile", json={"personalization_enabled": False}).status_code == 200
    after = user.get("/api/competitions?page_size=50&suggest=true").json()
    assert after["suggestions"] == {"items": []} and after["total"] == r["total"] + len(shown)


def test_a_glance_says_what_fits_this_student_and_names_no_one_else(make_user, anon):
    api = make_user("Người xem nhanh")
    with session_factory()() as db:
        prof = db.get(Profile, uuid.UUID(api.user["id"]))
        prof.study_year, prof.interest_categories = 2, ["ai_data"]
        final_year = db.get(
            Competition, _comp(db, "Chỉ năm cuối", [{"kind": "study_year_range", "params": {"min": 4, "max": 5}}])
        )
        unstated = db.get(Competition, _comp(db, "Không nêu điều kiện", []))
        unstated.registration_deadline_on = date.today() - timedelta(days=3)
        db.commit()
        slugs = final_year.slug, unstated.slug
    refused = api.get(f"/api/competitions/{slugs[0]}/glance").json()
    assert refused["me"]["eligibility"] == "ineligible" and refused["me"]["why"]
    late = api.get(f"/api/competitions/{slugs[1]}/glance").json()
    assert late["status"] == "closed" and late["me"]["eligibility"] == "unknown"
    assert late["me"]["reasons"] == ["Thuộc lĩnh vực bạn quan tâm: " + late["me"]["reasons"][0].split(": ")[1]]
    assert anon.get(f"/api/competitions/{slugs[0]}/glance").json()["me"] is None
    assert anon.get("/api/competitions/khong-co/glance").status_code == 404


def test_neighbouring_field_is_listed_last_and_a_prize_alone_is_no_reason(make_user):
    api = make_user("Sinh viên AI")
    uid = uuid.UUID(api.user["id"])
    with session_factory()() as db:
        prof = db.get(Profile, uid)
        prof.disciplines, prof.goals = ["ai_data"], ["awards"]
        field = _comp(db, "Trong ngành", [])
        near = _comp(db, "Ngành gần", [])
        prize = _comp(db, "Nấu ăn giải lớn", [], prize=900_000_000)
        db.get(Competition, near).categories = ["research"]
        db.get(Competition, prize).categories = []
        db.commit()
        recs = [r for r in recommend_competitions(db, uid, limit=500) if r["competition"].id in {field, near, prize}]
        assert [r["competition"].id for r in recs] == [field, near]
        assert recs[1]["reasons"] == ["Gần chuyên ngành của bạn (nghiên cứu)"]
        # Asked about directly, the prize may still be mentioned: nothing is left out of an answer.
        asked = recommend_competitions(db, uid, only=db.get(Competition, prize))
        assert asked and any("Giải thưởng" in r for r in asked[0]["reasons"])


def test_main_work_of_an_entry_outranks_its_supporting_role(make_user):
    """Someone who writes: the essay contest comes before the film contest that also needs a script."""
    api = make_user("Người viết")
    uid = uuid.UUID(api.user["id"])
    with session_factory()() as db:
        prof = db.get(Profile, uid)
        prof.interest_categories = ["ai_data"]
        writing = db.scalar(select(Skill.id).where(Skill.slug == "writing"))
        db.add(UserSkill(user_id=uid, skill_id=writing, self_level="advanced"))
        ids = []
        for title, roles in (("Phim ngắn", ["video_maker", "writer"]), ("Bài viết", ["writer"])):
            cid = _comp(db, title, [])
            for role in roles:
                db.add(CompetitionRequirement(competition_id=cid, role_key=role, origin="inferred"))
            ids.append(cid)
        db.commit()
        film, essay = ids
        recs = [r["competition"].id for r in recommend_competitions(db, uid, limit=500) if r["competition"].id in ids]
        assert recs == [essay, film]
