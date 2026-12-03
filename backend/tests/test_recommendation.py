"""Eligibility-first competition recommendations (fixtures are created here, not real data)."""

import uuid
from datetime import date, timedelta

from sqlalchemy import select

from conexus.db import session_factory
from conexus.matching.recommend import recommend_competitions
from conexus.models import Competition, EligibilityRule, Institution, Profile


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
