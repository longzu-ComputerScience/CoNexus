"""Team size that allows individual entry beside a team range, from the rule to the catalog: reading, the team
verdict, moderator edits, and the model-free re-read of values an older rule produced. Page texts are synthetic."""

import hashlib
import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from conexus.competitions.editing import TeamSizeIn
from conexus.competitions.service import team_size_text
from conexus.db import session_factory
from conexus.ingestion.extract import TEAM_SIZE_METHOD, Extraction, extract_team_size
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import parse_plain_text
from conexus.ingestion.pipeline import ingest_parsed
from conexus.ingestion.reconcile import record_human_value
from conexus.ingestion.reread import reread, stale
from conexus.matching.eligibility import check_team
from conexus.models import AuditEvent, Competition, CompetitionChange, FieldValue, Job, Source, SourceDocument


def read(text: str) -> dict | None:
    ex = Extraction()
    extract_team_size(parse_plain_text("Cuộc thi\n" + text, "https://example.com/x"), ex)
    t = ex.fields.get("team_size")
    return t.value if t else None


@pytest.mark.parametrize(
    "text, size",
    [
        # Individual entry beside a team of three or more: 2 is not allowed, so it is kept apart.
        ("- Hình thức dự thi: Cá nhân hoặc nhóm từ 3–5 người.", {"min": 3, "max": 5, "solo": True}),
        ("- Registration: Team (4 members) or Individual registration.", {"min": 4, "max": 4, "solo": True}),
        ("Students may compete individually or in teams of three to five members.", {"min": 3, "max": 5, "solo": True}),
        # Contiguous: every size from 1 is allowed, 1..max says it all.
        ("Hình thức tham gia: Cá nhân hoặc nhóm từ 2–4 thành viên.", {"min": 1, "max": 4}),
        ("Thí sinh có thể đăng ký cá nhân hoặc theo nhóm tối đa 3 người.", {"min": 1, "max": 3}),
        # A refusal of individual entry is not permission.
        (
            "Mỗi đội từ 3 đến 5 thành viên; không nhận bài dự thi cá nhân hoặc của đội dưới 3 người.",
            {"min": 3, "max": 5},
        ),
        ("Mỗi đội thi gồm từ 3 đến 5 thành viên.", {"min": 3, "max": 5}),
    ],
)
def test_individual_entry_beside_a_team_range_is_read_apart(text, size):
    assert read(text) == size


def test_the_team_verdict_allows_a_solo_entry_but_not_a_pair():
    def size_rule(n: int, solo: bool = True):
        r = check_team([], [], team_min=3, team_max=5, cross_university="unknown", solo_allowed=solo, planned_size=n)
        return next(x for x in r.rules if x.kind == "team_size")

    alone, pair, trio, crowd = size_rule(1), size_rule(2), size_rule(3), size_rule(6)
    assert alone.status == "met" and "cá nhân" in alone.message
    assert pair.status == "unknown" and pair.gap == "team" and pair.message.startswith("Cần thêm 1 người")
    assert "cá nhân hoặc đội 3–5 người" in pair.message
    assert trio.status == "met" and crowd.status == "not_met"
    # Without individual entry, one person is a team that still needs two more.
    assert size_rule(1, solo=False).message.startswith("Cần thêm 2 người")


def test_size_text_and_moderator_form_say_the_same_thing():
    c = Competition(slug="s", title="s", team_min=3, team_max=5, solo_allowed=True)
    assert team_size_text(c) == "Cá nhân hoặc đội 3–5 người"
    c.solo_allowed, c.team_min = None, 1
    assert team_size_text(c) == "Cá nhân hoặc đội tối đa 5 người"
    # A moderator ticking "individual" with teams of two or fewer stores the contiguous range.
    assert TeamSizeIn(min=2, max=5, solo=True).stored() == {"min": 1, "max": 5}
    assert TeamSizeIn(min=3, max=5, solo=True).stored() == {"min": 3, "max": 5, "solo": True}
    assert TeamSizeIn(min=3, max=5).stored() == {"min": 3, "max": 5}


PAGE = (
    "Cuộc thi Video Ký ức {name}\nCuộc thi do Đoàn Thanh niên Trường Kiểm Thử tổ chức. Đối tượng tham gia: sinh viên "
    "các trường đại học. Hạn đăng ký: {deadline}.\n- Hình thức dự thi: Cá nhân hoặc nhóm từ 3–5 người.\n"
)


class PageFetcher:
    def __init__(self, text: str):
        self.body = f"<html><body>{''.join(f'<p>{line}</p>' for line in text.splitlines())}</body></html>".encode()

    def get(self, url, delay=None, use_cache=True):
        return FetchResult(url, url, 200, "text/html; charset=utf-8", self.body)


def _legacy_catalog(db, name: str):
    """A competition whose team size was accepted from the v1 rule (1–5), as in the catalog before the fix."""
    src = Source(
        key=f"agg-{name}",
        name=name,
        homepage=f"https://{name}.example.com/",
        domain=f"{name}.example.com",
        source_type="aggregator",
        access_method="manual",
        reliability="aggregator",
        permission="robots_allowed",
    )
    db.add(src)
    db.flush()
    deadline = (date.today() + timedelta(days=30)).strftime("%d/%m/%Y")
    text = PAGE.format(name=name, deadline=deadline)
    doc = SourceDocument(url=f"https://{name}.example.com/p", source_id=src.id)
    db.add(doc)
    db.flush()
    db.refresh(doc)
    ingest_parsed(db, doc, parse_plain_text(text, doc.url))
    comp = db.get(Competition, doc.competition_id)
    fv = db.scalar(select(FieldValue).where(FieldValue.competition_id == comp.id, FieldValue.field_name == "team_size"))
    fv.value, fv.extraction_method = {"min": 1, "max": 5}, "rules-v1"
    comp.team_min, comp.team_max, comp.solo_allowed = 1, 5, None
    doc.extraction = {**doc.extraction, "read_with": {**doc.extraction["read_with"], "team_size": "rules-v1"}}
    fetcher = PageFetcher(text)
    doc.content_hash = hashlib.sha256(fetcher.body).digest()  # the page has not changed since it was read
    comp.publication_state = "published"
    db.commit()
    return comp, doc, fetcher


def test_reread_corrects_an_old_reading_with_provenance_and_without_a_notification():
    name = f"vk{uuid.uuid4().hex[:6]}"
    with session_factory()() as db:
        comp, doc, fetcher = _legacy_catalog(db, name)
        assert doc.id in stale(db)
        out = reread(db, doc.id, {"team_size"}, f=fetcher)
        db.refresh(comp)
        assert (comp.team_min, comp.team_max, comp.solo_allowed) == (3, 5, True)
        assert out["changed"]["team_size"] == {"from": {"min": 1, "max": 5}, "to": {"min": 3, "max": 5, "solo": True}}
        rows = db.scalars(
            select(FieldValue).where(FieldValue.competition_id == comp.id, FieldValue.field_name == "team_size")
        ).all()
        accepted = [r for r in rows if r.state == "accepted"]
        assert [r.extraction_method for r in accepted] == [TEAM_SIZE_METHOD]
        assert all(r.state == "superseded" for r in rows if r.extraction_method == "rules-v1")
        change = db.scalar(
            select(CompetitionChange).where(
                CompetitionChange.competition_id == comp.id, CompetitionChange.field_name == "team_size"
            )
        )
        assert change is not None and not change.is_significant  # our reading changed, not the rules
        assert not db.scalar(
            select(Job.id).where(
                Job.kind == "notify.changes", Job.payload["change_ids"].astext.contains(str(change.id))
            )
        )
        audit = db.scalar(
            select(AuditEvent).where(AuditEvent.action == "competition.reread", AuditEvent.target_id == str(comp.id))
        )
        assert audit.data["page_unchanged"] and audit.data["fields"] == ["team_size"]
        assert doc.id not in stale(db)  # done: the next daily plan does not queue it again
        # Fields the re-read was not asked about are untouched.
        assert comp.registration_deadline_on is not None


def test_reread_keeps_a_moderator_value():
    name = f"vk{uuid.uuid4().hex[:6]}"
    with session_factory()() as db:
        comp, doc, fetcher = _legacy_catalog(db, name)
        record_human_value(db, comp, "team_size", {"min": 2, "max": 4}, origin="moderator", user_id=None)
        db.commit()
        reread(db, doc.id, {"team_size"}, f=fetcher)
        db.refresh(comp)
        assert (comp.team_min, comp.team_max, comp.solo_allowed) == (2, 4, None)
