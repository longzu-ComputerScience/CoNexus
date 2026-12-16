"""Evidence-grounded reading (ingestion/semantic.py): the validator, the mapping to deterministic eligibility rules,
the worker integration with a fake provider, and the catalog enrichment planner. All page texts are synthetic."""

import json
import uuid
from datetime import date, timedelta

from conexus.assistant.providers import ProviderError, Turn
from conexus.config import get_settings
from conexus.db import session_factory
from conexus.ingestion import enrich, semantic
from conexus.ingestion.extract import Extraction
from conexus.ingestion.parse import parse_plain_text
from conexus.ingestion.pipeline import ingest_parsed
from conexus.matching.eligibility import PersonFacts, check_person
from conexus.models import Competition, ReviewItem, Source, SourceDocument

REF = date.today()
DL = REF + timedelta(days=40)
R1 = REF + timedelta(days=55)


def d(x: date) -> str:
    return x.strftime("%d/%m/%Y")


def page(name: str) -> str:
    return (
        f"Cuộc thi {name}\n"
        "Cuộc thi do Đoàn Thanh niên Trường Kiểm Thử tổ chức nhằm tìm kiếm giải pháp xử lý rác thải nhựa "
        "trong khuôn viên trường học.\n"
        "Đối tượng: sinh viên đại học đang học tại TP.HCM, hoặc học sinh THPT.\n"
        "Mỗi đội từ 2 đến 4 thành viên.\n"
        f"Hạn đăng ký: {d(DL)}.\n"
        f"Vòng sơ khảo: ngày {d(R1)}, các đội nộp bản mô tả giải pháp tối đa 5 trang.\n"
        "Giải nhất: 10.000.000 đồng.\n"
    )


def raw_answer(name: str, *, deadline: date = DL) -> dict:
    return {
        "competition_name": f"Cuộc thi {name}",
        "overview_points": [
            {"point": "Tìm giải pháp xử lý rác thải nhựa", "quote": "giải pháp xử lý rác thải nhựa"},
            {"point": "Đoàn Thanh niên tổ chức", "quote": "Cuộc thi do Đoàn Thanh niên Trường Kiểm Thử tổ chức"},
        ],
        "overview": (
            "Cuộc thi do Đoàn Thanh niên Trường Kiểm Thử tổ chức, mời người học đề xuất giải pháp xử lý rác thải "
            "nhựa trong khuôn viên trường học."
        ),
        "eligibility": {
            "audiences": [
                {
                    "description": "Sinh viên đại học tại TP.HCM",
                    "quote": "sinh viên đại học đang học tại TP.HCM",
                    "conditions": [
                        {"kind": "student_status", "values": ["undergraduate"], "text": "sinh viên đại học"},
                        {"kind": "city_in", "values": ["TP.HCM"], "text": "tại TP.HCM"},
                    ],
                },
                {
                    "description": "Học sinh THPT",
                    "quote": "học sinh THPT",
                    "conditions": [{"kind": "student_status", "values": ["high_school"], "text": "học sinh THPT"}],
                },
            ],
            "team_rules": [{"text": "Đội 2–4 thành viên", "quote": "Mỗi đội từ 2 đến 4 thành viên"}],
            "exclusions": [],
        },
        "milestones": [
            {
                "kind": "registration_deadline",
                "name": "Hạn đăng ký",
                "start": None,
                "end": deadline.isoformat(),
                "quote": f"Hạn đăng ký: {d(deadline)}",
            },
            {
                "kind": "round",
                "name": "Vòng sơ khảo",
                "start": R1.isoformat(),
                "end": None,
                "time": "9:00",
                "deliverables": "Bản mô tả giải pháp tối đa 5 trang",
                "quote": f"Vòng sơ khảo: ngày {d(R1)}, các đội nộp bản mô tả giải pháp tối đa 5 trang",
            },
            {
                "kind": "round",
                "name": "Chung kết",
                "start": "2031-01-01",
                "end": None,
                "quote": f"Vòng sơ khảo: ngày {d(R1)}",
            },
        ],
        "registration": [],
        "prizes": {
            "tiers": [
                {"name": "Giải nhất", "count": None, "value": "10.000.000 đồng", "quote": "Giải nhất: 10.000.000 đồng"},
                {"name": "Giải nhì", "value": "5.000.000 đồng", "quote": "Giải nhất: 10.000.000 đồng"},
            ]
        },
        "deliverables": [{"text": "Bản mô tả giải pháp", "quote": "nộp bản mô tả giải pháp tối đa 5 trang"}],
        "judging_criteria": [{"text": "Bản mô tả giải pháp", "quote": "nộp bản mô tả giải pháp tối đa 5 trang"}],
    }


def facts(**kw) -> PersonFacts:
    base = dict(
        user_id=uuid.uuid4(),
        institution_id=None,
        institution_name="Trường Kiểm Thử",
        institution_city="TP.HCM",
        city="TP.HCM",
        study_year=2,
        disciplines=[],
        student_verified=False,
    )
    return PersonFacts(**{**base, **kw})


def test_validator_keeps_only_claims_the_page_supports():
    doc = parse_plain_text(page("Xanh"), "https://example.com/x")
    sem = semantic.validate(raw_answer("Xanh"), doc, [], REF)
    assert sem.overview and len(sem.overview_points) == 2
    names = [m["name"] for m in sem.milestones]
    assert "Chung kết" not in names  # its date is not in its quote
    sk = next(m for m in sem.milestones if m["name"] == "Vòng sơ khảo")
    assert sk["time"] is None  # "9:00" is not printed on the page
    assert [t["name"] for t in sem.prize_tiers] == ["Giải nhất"]  # 5.000.000 is not in the quote
    assert sem.judging_criteria == []  # a requirement is not a judging criterion
    kinds = {r["kind"] for r in sem.rejected}
    assert {"milestone", "prize", "judging_criteria"} <= kinds


def test_overview_with_promotion_or_unsupported_numbers_is_rejected():
    doc = parse_plain_text(page("Xanh"), "https://example.com/x")
    raw = raw_answer("Xanh")
    raw["overview"] = "Sân chơi hấp dẫn, cơ hội tuyệt vời với tổng giải thưởng 999 triệu đồng cho mọi sinh viên."
    sem = semantic.validate(raw, doc, [], REF)
    assert sem.overview is None and any(r["kind"] == "overview" for r in sem.rejected)


def test_alternative_audiences_are_or_groups_and_team_rules_are_not_personal():
    doc = parse_plain_text(page("Xanh"), "https://example.com/x")
    rules = semantic.eligibility_rules(semantic.validate(raw_answer("Xanh"), doc, [], REF), [])
    groups = {r["params"].get("group") for r in rules if r["kind"] != "other" or not r["params"].get("scope")}
    assert {"g1", "g2"} <= groups
    team = [r for r in rules if r["params"].get("scope") == "team"]
    assert team and all(r["kind"] == "other" for r in team)
    # A university student in Hà Nội meets neither way in: both groups are shown with what failed.
    res = check_person(rules, facts(city="Hà Nội", institution_city="Hà Nội"), today=REF)
    assert res.status == "ineligible" and {r.group for r in res.rules} == {"g1", "g2"}
    # A student in TP.HCM meets group 1: only that group is shown, and the team rule is never a personal condition.
    res = check_person(rules, facts(), today=REF)
    assert res.status == "eligible" and {r.group for r in res.rules} == {"g1"}
    assert all("thành viên" not in (r.raw_text or "") for r in res.rules)
    # Without a school in the profile the answer is unknown with a profile gap, not a verdict.
    res = check_person(
        rules, facts(institution_name=None, institution_city=None, city=None, study_year=None), today=REF
    )
    assert res.status == "unknown" and any(r.gap == "profile" for r in res.rules)


def test_alumni_condition_is_not_matched_to_current_students():
    doc = parse_plain_text("Cuộc thi Y\nĐối tượng: cựu sinh viên Trường Kiểm Thử.", "https://example.com/y")
    raw = {
        "eligibility": {
            "audiences": [
                {
                    "description": "Cựu sinh viên Trường Kiểm Thử",
                    "quote": "cựu sinh viên Trường Kiểm Thử",
                    "conditions": [{"kind": "alumni_of", "values": ["Trường Kiểm Thử"], "text": "cựu sinh viên"}],
                }
            ]
        }
    }
    rules = semantic.eligibility_rules(semantic.validate(raw, doc, [], REF), [])
    assert rules and all(r["kind"] == "other" for r in rules)
    assert any(r["params"].get("relation") == "alumni" for r in rules)
    assert check_person(rules, facts(), today=REF).status == "unknown"  # self-check, never "eligible"


def test_deadline_disagreement_is_noted_and_rules_value_kept():
    doc = parse_plain_text(page("Xanh"), "https://example.com/x")
    other = DL + timedelta(days=3)
    sem = semantic.validate(raw_answer("Xanh", deadline=DL), doc, [], REF)
    sem.milestones[0]["end"] = other.isoformat()  # as if the reading disagreed
    ex = Extraction()
    ex.set("registration_deadline", {"date": DL.isoformat(), "time": None}, "Hạn đăng ký", 0.9)
    semantic.apply(sem, ex, [])
    assert f"deadline_disagreement:{other.isoformat()}" in ex.notes
    assert ex.fields["registration_deadline"].value["date"] == DL.isoformat()


class FakeProvider:
    name, model, timeout_s = "fake", "fake-model", 1.0

    def __init__(self, answer: dict | None, fail: bool = False):
        self.answer, self.fail, self.calls = answer, fail, 0

    def start(self, history):
        return list(history)

    def call(self, system, messages, tools, max_tokens, *, schema=None):
        self.calls += 1
        if self.fail:
            raise ProviderError("unavailable")
        return Turn(json.dumps(self.answer, ensure_ascii=False), [], None, 100, 50)


def _official(db) -> Source:
    key = f"sem-{uuid.uuid4().hex[:6]}"
    s = Source(
        key=key,
        name=key,
        homepage=f"https://{key}.example.com/",
        domain=f"{key}.example.com",
        source_type="university",
        access_method="manual",
        reliability="official",
        permission="robots_allowed",
    )
    db.add(s)
    db.flush()
    return s


def test_worker_path_merges_reading_reuses_it_and_falls_back(monkeypatch):
    from conexus.assistant import providers

    settings = get_settings()
    monkeypatch.setattr(settings, "semantic_reading", "on")
    name = f"Nhựa Xanh {uuid.uuid4().hex[:5]}"
    fake = FakeProvider(raw_answer(name))
    monkeypatch.setattr(providers, "build", lambda s, which: fake if which == "primary" else None)
    with session_factory()() as db:
        src = _official(db)
        doc = SourceDocument(url=f"https://{src.domain}/{uuid.uuid4().hex}", source_id=src.id)
        db.add(doc)
        db.flush()
        out = ingest_parsed(db, doc, parse_plain_text(page(name), doc.url), reference=REF, enrich=True)
        db.commit()
        comp = db.get(Competition, uuid.UUID(out["competition_id"]))
        assert comp.overview and "rác thải nhựa" in comp.overview
        assert [r.name for r in comp.rounds] == ["Vòng sơ khảo"]
        assert comp.rounds[0].deliverables and comp.prize_breakdown["tiers"][0]["name"] == "Giải nhất"
        assert {r.params.get("group") for r in comp.eligibility_rules} >= {"g1", "g2"}
        assert doc.extraction["semantic"]["calls"] == 1 and fake.calls == 1

        # Same content again: the stored reading is reused, no new provider call.
        ingest_parsed(db, doc, parse_plain_text(page(name), doc.url), reference=REF, enrich=True)
        db.commit()
        assert fake.calls == 1 and doc.extraction["semantic"].get("reused")

        # A routine refresh can change the page hash without changing the facts.
        ingest_parsed(db, doc, parse_plain_text(page(name) + "\nBản tin mới.", doc.url), reference=REF)
        db.commit()
        assert doc.extraction["semantic"].get("revalidated_on") and fake.calls == 1
        assert comp.overview and "rác thải nhựa" in comp.overview

        # Changed page with a failing provider: the rules extraction stands alone, the record says why.
        fake.fail = True
        ingest_parsed(db, doc, parse_plain_text(page(name) + "\nCập nhật.", doc.url), reference=REF, enrich=True)
        db.commit()
        assert doc.extraction["semantic"]["error"] == "unavailable"
        assert comp.registration_deadline_on == DL
        ingest_parsed(db, doc, parse_plain_text(page(name) + "\nTiếp tục cập nhật.", doc.url), reference=REF)
        db.commit()
        assert comp.overview and "rác thải nhựa" in comp.overview
        assert fake.calls == 2


def test_disagreeing_deadline_goes_to_review(monkeypatch):
    from conexus.assistant import providers

    settings = get_settings()
    monkeypatch.setattr(settings, "semantic_reading", "on")
    name = f"Nhựa Đỏ {uuid.uuid4().hex[:5]}"
    other = DL + timedelta(days=2)
    text = page(name) + f"Thời gian nhận hồ sơ kết thúc ngày {d(other)}.\n"
    answer = raw_answer(name)
    answer["milestones"][0] = {
        "kind": "registration_deadline",
        "name": "Nhận hồ sơ",
        "start": None,
        "end": other.isoformat(),
        "quote": f"kết thúc ngày {d(other)}",
    }
    monkeypatch.setattr(providers, "build", lambda s, which: FakeProvider(answer) if which == "primary" else None)
    with session_factory()() as db:
        src = _official(db)
        doc = SourceDocument(url=f"https://{src.domain}/{uuid.uuid4().hex}", source_id=src.id)
        db.add(doc)
        db.flush()
        ingest_parsed(db, doc, parse_plain_text(text, doc.url), reference=REF, enrich=True)
        db.commit()
        item = db.query(ReviewItem).filter(ReviewItem.document_id == doc.id).one()
        assert item.payload["reason"] == "deadline_disagreement" and item.payload["semantic"] == other.isoformat()


def test_enrichment_plan_is_bounded_and_idempotent(monkeypatch):
    from conexus.assistant import providers

    settings = get_settings()
    monkeypatch.setattr(settings, "semantic_reading", "off")
    with session_factory()() as db:
        assert enrich.run(db, dry_run=True)["skipped"] == [{"reason": "semantic_reading_off"}]

        src = _official(db)
        name = f"Nhựa Tím {uuid.uuid4().hex[:5]}"
        doc = SourceDocument(url=f"https://{src.domain}/{uuid.uuid4().hex}", source_id=src.id)
        db.add(doc)
        db.flush()
        out = ingest_parsed(db, doc, parse_plain_text(page(name), doc.url), reference=REF)
        db.commit()
        slug = db.get(Competition, uuid.UUID(out["competition_id"])).slug

        monkeypatch.setattr(settings, "semantic_reading", "on")
        dry = enrich.run(db, dry_run=True, limit=500)
        mine = [q for q in dry["queued"] if q["slug"] == slug]
        assert mine and mine[0]["document_id"] == str(doc.id) and dry["enqueued"] == 0
        assert "registration" in mine[0]["gaps"]  # the synthetic page links no form

        monkeypatch.setattr(settings, "semantic_daily_calls", 0)
        assert enrich.run(db, dry_run=True)["queued"] == []  # no budget, nothing planned

        monkeypatch.setattr(settings, "semantic_daily_calls", 80)
        fake = FakeProvider(raw_answer(name))
        monkeypatch.setattr(providers, "build", lambda s, which: fake if which == "primary" else None)
        ingest_parsed(db, doc, parse_plain_text(page(name), doc.url), reference=REF)
        assert fake.calls == 0
        ingest_parsed(db, doc, parse_plain_text(page(name), doc.url), reference=REF, enrich=True)
        db.commit()
        again = enrich.run(db, dry_run=True, limit=500)
        assert not [q for q in again["queued"] if q.get("document_id") == str(doc.id)]
        assert any(s.get("reason") == "read_current_version" for s in again["skipped"] if s.get("slug") == slug)


def test_moderator_edit_round_trips_read_rounds_and_prizes():
    from conexus.competitions.editing import CompetitionEdit

    shown = {
        "name": "Thẩm định hồ sơ",
        "kind": "evaluation",
        "starts_on": "2027-03-01",
        "ends_on": None,
        "mode": "online",
        "location": None,
        "instructions": None,
        "resource_url": None,
        "mandatory_attendance": None,
        "deliverables": "Bản kế hoạch kinh doanh",
        "resources": [{"label": "Mẫu", "url": "https://example.com/mau.pdf"}],
        "schedule_status": "tentative",
        "time": "17:00",
    }
    body = CompetitionEdit.model_validate(
        {"rounds": [shown], "prize_breakdown": {"total": "50 triệu", "tiers": [{"name": "Giải nhất", "count": 1}]}}
    )
    r = body.rounds[0].model_dump()
    assert r["kind"] == "evaluation" and r["time_text"] == "17:00" and r["schedule_status"] == "tentative"
    assert r["resources"][0]["url"] == "https://example.com/mau.pdf"
    assert body.prize_breakdown.tiers[0].name == "Giải nhất"


def test_deadline_found_only_by_the_reading_is_a_suggestion_not_a_value():
    doc = parse_plain_text(page("Xanh"), "https://example.com/x")
    sem = semantic.validate(raw_answer("Xanh"), doc, [], REF)
    ex = Extraction()
    semantic.apply(sem, ex, [])
    assert "registration_deadline" not in ex.fields
    assert f"deadline_suggestion:{DL.isoformat()}" in ex.notes


def test_site_internal_links_are_not_registration_forms():
    assert not semantic.usable_link("https://ybox.vn/cdn-cgi/l/email-protection#a3d7", "https://ybox.vn/cuoc-thi/x")
    assert not semantic.usable_link("https://ybox.vn/cuoc-thi/x/", "https://ybox.vn/cuoc-thi/x")
    assert semantic.usable_link("https://forms.gle/abc", "https://ybox.vn/cuoc-thi/x")


def test_a_link_found_only_by_the_reading_does_not_publish_on_its_own():
    from conexus.ingestion.pipeline import decide_publication

    c = Competition(title="Cuộc thi Z", publication_state="review", registration_url="https://forms.gle/z")
    c.event_ends_on = REF + timedelta(days=20)
    decide_publication(c, "aggregator", 8.0, [], link_from_reading=True)
    assert c.publication_state == "review"
    decide_publication(c, "aggregator", 8.0, [])
    assert c.publication_state == "published"


def test_linked_document_that_is_another_edition_goes_to_review_not_a_new_record():
    with session_factory()() as db:
        src = _official(db)
        first = SourceDocument(url=f"https://{src.domain}/{uuid.uuid4().hex}", source_id=src.id)
        db.add(first)
        db.flush()
        out = ingest_parsed(
            db, first, parse_plain_text(page(f"Nhựa Lam {uuid.uuid4().hex[:5]}"), first.url), reference=REF
        )
        db.commit()
        expected = uuid.UUID(out["competition_id"])
        before = db.query(Competition).count()
        linked = SourceDocument(url=f"https://{src.domain}/{uuid.uuid4().hex}.pdf", source_id=src.id)
        db.add(linked)
        db.flush()
        text = page(f"Hội thi Áp phích Quốc tế {uuid.uuid4().hex[:5]}")
        res = ingest_parsed(
            db, linked, parse_plain_text(text, linked.url), reference=REF, expected_competition_id=expected
        )
        db.commit()
        assert res == {"state": "needs_review", "reason": "linked_document_identity"}
        assert db.query(Competition).count() == before
