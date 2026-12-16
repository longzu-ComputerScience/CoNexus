"""Regression cases for a publisher reusing a stable page across editions."""

import hashlib
import uuid
from datetime import date

import pytest
from sqlalchemy import select

from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.pipeline import process_document
from conexus.ingestion.reread import reread, stale
from conexus.models import Competition, CompetitionChange, FieldValue, Job, ReviewItem, SourceDocument, Watch
from tests.test_pipeline import announcement, source


class Page:
    def __init__(self, name, deadline):
        self.body = announcement(name, deadline).encode()
        self.calls = 0

    def get(self, url, **kwargs):
        self.calls += 1
        return FetchResult(url, url, 200, "text/plain", self.body)


def initial(db, edition="2026", deadline="09/12/2026"):
    src = source(db, "official")
    src.store_full_text = True
    # Never give the matcher an all-digit series token, which is intentionally dropped.
    base = f"Ý tưởng id{uuid.uuid4().hex[:20]}"
    doc = SourceDocument(url=src.homepage + "olympicenglish", source_id=src.id)
    db.add(doc)
    db.flush()
    page = Page(f"{base} {edition}", deadline)
    out = process_document(db, doc.id, page)
    assert out["state"] == "resolved", (base, out)
    return base, doc, db.get(Competition, doc.competition_id)


def current(db, url):
    return db.scalars(
        select(SourceDocument).where(SourceDocument.url == url, SourceDocument.superseded_at.is_(None))
    ).one()


def test_reused_url_keeps_old_provenance_and_history(db, make_user):
    base, old, first = initial(db)
    user = make_user()
    db.add(Watch(user_id=uuid.UUID(user.user["id"]), competition_id=first.id))
    db.commit()
    old_fields = db.scalars(select(FieldValue).where(FieldValue.source_document_id == old.id)).all()
    evidence = {f.id: (f.value, f.evidence_text, f.state) for f in old_fields}
    before = (old.content_hash, old.text, old.extraction, old.fetched_at, old.title, first.last_checked_at)
    page = Page(f"{base} 2027", "09/12/2027")
    out = process_document(db, old.id, page, fresh=True)
    assert out["decision"] == "new_edition"
    second = db.get(Competition, uuid.UUID(out["competition_id"]))
    new = current(db, old.url)
    assert first.id != second.id and first.series_key == second.series_key
    assert new.id != old.id and new.competition_id == second.id and first.id == old.competition_id
    assert first.official_url == second.official_url == new.url == old.url
    assert new.content_hash == hashlib.sha256(page.body).digest() and new.title != old.title
    assert second.registration_deadline_on == date(2027, 12, 9)
    db.expire_all()
    assert old.superseded_at and first.registration_deadline_on == date(2026, 12, 9)
    assert before == (old.content_hash, old.text, old.extraction, old.fetched_at, old.title, first.last_checked_at)
    assert evidence and evidence == {f.id: (f.value, f.evidence_text, f.state) for f in old_fields}
    assert db.scalar(select(Watch.user_id).where(Watch.competition_id == first.id)) == uuid.UUID(user.user["id"])
    assert not db.scalar(select(CompetitionChange.id).where(CompetitionChange.competition_id == first.id))
    assert process_document(db, old.id, page)["skipped"] == "superseded_document"
    assert reread(db, old.id, {"team_size"}, page)["skipped"] == "superseded_document"
    assert old.id not in stale(db) and page.calls == 1
    assert process_document(db, new.id, page)["unchanged"]


@pytest.mark.parametrize(
    ("new_label", "deadline"),
    [("2027", "12/12/2026"), ("2026", "09/12/2027"), ("", "09/12/2027")],
)
def test_single_conflicting_signal_gets_separate_review_without_merging_on_retry(db, new_label, deadline):
    base, old, first = initial(db)
    page = Page(f"{base} {new_label}", deadline)
    out = process_document(db, old.id, page)
    assert out["reason"] == "reused_url" and out["state"] == "needs_review"
    pending = current(db, old.url)
    assert pending.id != old.id and not pending.competition_id
    assert pending.content_hash == hashlib.sha256(page.body).digest() and pending.extraction
    review = db.scalar(select(ReviewItem).where(ReviewItem.document_id == pending.id))
    assert review.payload["candidates"][0]["competition_id"] == str(first.id)
    assert process_document(db, pending.id, page, reprocess=True)["skipped"] == "awaiting_edition_review"
    assert first.registration_deadline_on == date(2026, 12, 9)
    assert not db.scalar(select(CompetitionChange.id).where(CompetitionChange.competition_id == first.id))


def test_ordinary_cross_year_extension_keeps_identity_and_change_record(db):
    base, old, first = initial(db, edition="", deadline="24/12/2026")
    page = Page(base, "12/01/2027")
    out = process_document(db, old.id, page)
    assert out["decision"] == "existing" and out["competition_id"] == str(first.id)
    assert "deadline_extended" in out["changes"] and first.registration_deadline_on == date(2027, 1, 12)
    assert current(db, old.url).id == old.id


def test_ordinal_plus_independent_calendar_can_name_next_season_in_same_year(db):
    base, old, first = initial(db, edition="mùa 2", deadline="01/03/2026")
    out = process_document(db, old.id, Page(f"{base} mùa 3", "30/10/2026"))
    assert out["decision"] == "new_edition" and out["competition_id"] != str(first.id)


def test_next_edition_seen_elsewhere_gets_the_page_without_a_duplicate(db):
    base, old, first = initial(db)
    other = source(db, "official")
    other_doc = SourceDocument(url=other.homepage + "event", source_id=other.id)
    db.add(other_doc)
    db.flush()
    page = Page(f"{base} 2027", "09/12/2027")
    other_out = process_document(db, other_doc.id, page)
    out = process_document(db, old.id, page)
    assert out["competition_id"] == other_out["competition_id"] != str(first.id)
    assert current(db, old.url).competition_id == other_doc.competition_id
    assert old.competition_id == first.id and old.superseded_at


def test_enrich_request_scoped_to_old_edition_never_publishes_another(db):
    base, old, first = initial(db)
    page = Page(f"{base} 2027", "09/12/2027")
    out = process_document(db, old.id, page, expected_competition_id=first.id)
    assert out["reason"] == "linked_document_identity"
    assert old.superseded_at and first.registration_deadline_on == date(2026, 12, 9)
    assert current(db, old.url).competition_id is None
    assert not db.scalar(
        select(Competition.id).where(Competition.series_key == first.series_key, Competition.id != first.id)
    )


def test_reread_on_reused_page_defers_to_full_processing(db):
    base, old, first = initial(db)
    previous = old.extraction
    out = reread(db, old.id, {"team_size", "registration_deadline"}, Page(f"{base} 2027", "09/12/2027"))
    assert out["skipped"] == "edition_check" and out["queued"]
    assert db.scalar(select(Job).where(Job.dedupe_key == f"doc:{old.id}")).payload["fresh"]
    assert old.extraction == previous and first.registration_deadline_on == date(2026, 12, 9)


def test_catalog_evidence_with_matching_series_still_has_to_match_the_edition(db):
    base, old, first = initial(db)
    match = {"slug": first.slug, "source": old.source.key, "identity": base, "fields": ["registration_deadline"]}
    page = Page(f"{base} 2027", "09/12/2027")
    out = process_document(db, old.id, page, catalog_match=match)
    assert out["reason"] == "catalog_identity_not_confirmed"
    assert first.registration_deadline_on == date(2026, 12, 9) and old.competition_id == first.id
    assert current(db, old.url).competition_id is None
    assert not db.scalar(select(CompetitionChange.id).where(CompetitionChange.competition_id == first.id))


def test_new_source_with_multiple_identity_conflicts_cannot_partially_merge(db):
    base, old, first = initial(db)
    other = source(db, "official")
    incoming = SourceDocument(url=other.homepage + "other", source_id=other.id)
    db.add(incoming)
    db.flush()
    page = Page(f"{base} năm 2026", "09/12/2026")
    page.body = (
        page.body.decode()
        .replace("sinh viên các trường", "sinh viên năm cuối các trường")
        .replace("Mỗi đội từ 2 đến 4 thành viên.", "Hình thức dự thi cá nhân.")
        .encode()
    )
    before = (first.title, first.team_min, first.team_max, first.target_participants, first.last_checked_at)
    out = process_document(db, incoming.id, page)
    assert out["state"] == "needs_review" and out["reason"] == "cross_source_identity_conflict"
    assert incoming.competition_id is None and old.competition_id == first.id
    assert incoming.extraction and set(out["conflicts"]) >= {"title", "target_participants"}
    assert db.scalar(select(ReviewItem).where(ReviewItem.document_id == incoming.id)).kind == "duplicate_candidate"
    assert not db.scalar(select(FieldValue.id).where(FieldValue.source_document_id == incoming.id))
    db.refresh(first)
    assert before == (first.title, first.team_min, first.team_max, first.target_participants, first.last_checked_at)
    assert not db.scalar(select(CompetitionChange.id).where(CompetitionChange.competition_id == first.id))
