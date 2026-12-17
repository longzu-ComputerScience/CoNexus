"""Regression cases for bounded additional evidence. No live network, credentials or outbound jobs."""

import json
from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from conexus.competitions.status import local_now
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import detail_job, details, discovery, pipeline, sections, semantic
from conexus.ingestion.extract import Extraction
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import parse_plain_text
from conexus.models import Competition, CompetitionRound, Job, Source, SourceDocument

URL = "https://lab.example.org/events/current"


def test_transient_retry_is_bounded():
    details_row = {"checked": (utcnow() - timedelta(minutes=3)).isoformat(), "semantic": {"error": "unavailable"}}
    d = SimpleNamespace(extraction={"details": details_row})
    assert detail_job._due(d)
    details_row["retried"] = True
    assert not detail_job._due(d)
    details_row["retried"] = False
    for error in ("auth", "rate_limit", "bad_request"):
        details_row["semantic"]["error"] = error
        assert not detail_job._due(d)


def doc(text):
    return parse_plain_text(text, URL)


def test_step_boundaries_and_disagreement():
    result = details.read(
        doc("""| 12/05/2028 – 19/05/2028 | Tiếp nhận bài dự thi |
Hạn nộp: 14h30 ngày 19/05/2028
| 13/05/2028 | Đăng ký giám khảo |
| 20/05/2028 | Kiểm tra và xác nhận bài dự thi |
| 20/05/2028 | Bình chọn trực tuyến |
| 21/05/2028 | Công bố kết quả |
Mỗi thí sinh gửi một bài.""")
    )
    assert [r["kind"] for r in result.rounds] == ["submission", "evaluation", "evaluation", "results"]
    assert result.rounds[0]["time"] == "14:30"
    assert result.rounds[0]["starts_on"].day == 12
    assert "registration_deadline" not in result.fields and "team_size" not in result.fields
    conflict = details.read(doc("Hạn nộp: 24/04/2028\nHạn nộp: 25/04/2028"))
    assert conflict.notes == ["conflicting_stage:submission"] and not conflict.rounds


def test_embedded_data_is_bounded_and_not_user_lists():
    obj = {
        "props": {
            "pageProps": {
                "event": {
                    "rulesHtml": "<table><tr><td>Tiêu chí</td><td>Điểm</td></tr>"
                    "<tr><td>Độc đáo</td><td>35</td></tr></table>",
                    "faq": [{"question": "Tải tệp gì?", "answer": "Bài dự thi định dạng PDF tối đa 5 MB."}],
                    "entries": [{"rulesHtml": "<p>Submit a ZIP file up to 80 MB.</p>"}],
                    "user": {"faq": [{"question": "Who?", "answer": "private"}]},
                }
            }
        }
    }
    response = FetchResult(
        URL, URL, 200, "text/html", f'<script type="application/json">{json.dumps(obj)}</script>'.encode()
    )
    page = doc("Public rules")
    page.kind = "html"
    expanded = sections.expand(page, response)
    assert "private" not in expanded.text and "ZIP" not in expanded.text and "5 MB" not in page.text
    result = details.read(expanded)
    assert "5 MB" in result.fields["deliverables"].value
    assert "Độc đáo (35 điểm)" in result.fields["judging_criteria"].value
    page.jsonld_events = [{}, {}]
    assert sections.expand(page, response) == page


def test_ambiguous_tables_are_not_completed_by_model():
    ex = details.read(
        doc("""| Item | Requirement |
| Format | PDF |
| Format | PNG |
| Prize | Count | Amount |
| Best film | 1 | USD 500 |
| Best film | 2 | USD 700 |""")
    )
    assert not ex.fields
    details.add_reading(
        ex,
        semantic.Semantic(
            deliverables=[{"quote": "Submit entries as PDF only."}],
            milestones=[{"kind": "registration_deadline"}],
            team_rules=[{"text": "Anyone"}],
        ),
    )
    assert not ex.fields and not ex.rounds and not ex.eligibility


def test_time_and_edition_protection():
    c = Competition(title="Digital Community Innovation Award 2029", edition_year=2029, slug="digital")
    base = Extraction()
    base.set("title", "Digital Community Innovation Award 2030", "edition", 1)
    assert not detail_job.same_edition(c, base, True)
    base.fields.clear()
    base.set("title", c.title, "title", 1)
    assert not detail_job.same_edition(c, base, False)
    ex = details.read(doc("Hạn nộp bài: 28/05/2029\nCông bố kết quả: 29/05/2029"))
    r = ex.rounds[0]
    c.rounds = [
        CompetitionRound(position=0, name=r["name"], kind=r["kind"], ends_on=r["ends_on"], instructions="retain")
    ]
    assert detail_job._rounds(c, ex) == ex.rounds[1:]
    c.rounds_edited = True
    assert not detail_job._rounds(c, ex)
    c.rounds_edited = False
    c.rounds[0].name = "Different"
    assert not detail_job._rounds(c, ex)


def test_category_link_is_a_candidate_only_on_same_host():
    body = b'<a href="/category/tech/hackathon/">Events</a><a href="https://other.org/competitions/">Other</a>'
    found = discovery.advertised(FetchResult(URL, URL, 200, "text/html", body), "lab.example.org")
    assert found == {"https://lab.example.org/category/tech/hackathon/": "section"}
    assert discovery.priority(next(iter(found)) + "feed/", {}) == 0


@pytest.fixture
def active(db, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "notify_changes_hold", False)
    monkeypatch.setattr(s, "detail_sources", "lab")
    monkeypatch.setattr(s, "semantic_reading", "off")
    c = Competition(
        title="Regional Botanical Design Challenge",
        slug="regional-botanical",
        publication_state="published",
        registration_deadline_on=local_now().date() + timedelta(days=20),
        registration_url=URL,
        overview="Keep this approved overview.",
        rounds_edited=True,
    )
    src = Source(
        key="lab",
        domain="lab.example.org",
        homepage="https://lab.example.org/",
        name="Lab",
        source_type="university",
        reliability="official",
        permission="terms_allowed",
        access_method="html_list",
    )
    db.add_all([src, c])
    db.flush()
    return c, src, {"slug": c.slug, "url": URL}


def test_worker_access_gate_and_replay(db, active, monkeypatch):
    c, src, payload = active
    src.permission = "unverified"
    assert detail_job.process(db, payload, f=object())["skipped"] == "source_policy"
    src.permission = "manual_only"
    assert detail_job.process(db, {**payload, "reviewed": True}, f=object())["skipped"] == "source_policy"
    src.permission = "terms_allowed"
    assert detail_job.process(db, payload, f=SimpleNamespace(replay_dir="offline"))["skipped"] == "replay"
    assert detail_job.process(db, {**payload, "url": URL + "/other"}, f=object())["skipped"] == "not_linked"
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    assert detail_job.process(db, payload, f=object())["skipped"] == "delivery_hold"
    assert detail_job.plan(db, {})["skipped"] == "disabled"


def test_worker_idempotent_no_publication_or_email(db, active, monkeypatch):
    c, src, payload = active
    db.add(SourceDocument(url=URL, source=src, state="resolved", competition_id=c.id))
    db.flush()
    assert detail_job.plan(db, {})["queued"] == 1
    before = set(db.scalars(select(Job.id)))
    monkeypatch.setattr(pipeline.providers, "build", lambda *a: pytest.fail("unexpected call"))
    body = (c.title + "\nSubmit a PDF under 8 MB.\nResults announced June 1, 2029.").encode()
    f = SimpleNamespace(get=lambda url, **kw: FetchResult(url, url, 200, "text/plain", body))
    result = detail_job.process(db, payload, f=f)
    assert result["accepted"] == ["deliverables"]
    assert detail_job.process(db, payload, f=f) == {"skipped": "cooldown"}
    assert c.overview == "Keep this approved overview." and not c.rounds and "8 MB" in c.deliverables
    assert c.publication_state == "published"
    assert before == set(db.scalars(select(Job.id)))


def test_selective_reading_reuses_only_verified_descriptions(db, active, monkeypatch):
    c, _, _ = active
    page = doc("Submit a working installation with its source materials.")
    d = SourceDocument(url=URL, competition_id=c.id)
    db.add(d)
    db.flush()
    monkeypatch.setattr(get_settings(), "semantic_reading", "on")
    monkeypatch.setattr(pipeline.providers, "build", lambda *a: SimpleNamespace(name="test", model="test", timeout_s=3))
    raw = {"deliverables": [{"quote": page.text, "text": "Unsupported amount 999"}]}
    calls = []

    def read(*args):
        calls.append(1)
        return semantic.Semantic(raw=raw, deliverables=raw["deliverables"], usage={"calls": 1})

    monkeypatch.setattr(semantic, "read", read)
    today = local_now().date()
    previous = pipeline._semantic_calls_today(db, today)
    rec = pipeline.semantic_reading(db, d, page, today, Extraction(), [], {}, allow_call=True, descriptions_only=True)
    d.extraction = {"details": {"semantic": rec}}
    db.flush()
    assert pipeline._semantic_calls_today(db, today) == previous + 1
    for source in (page, doc("Updated details only")):
        ex = Extraction()
        pipeline.semantic_reading(db, d, source, today, ex, [], d.extraction["details"], descriptions_only=True)
        if source == page:
            assert ex.fields["deliverables"].value == "- " + page.text
        else:
            assert not ex.fields
    assert calls == [1]
