import hashlib
from types import SimpleNamespace

from conexus.ingestion import supplements
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import ParsedDocument

URL = "https://school.test/call.pdf"


def test_pinned_evidence_cannot_follow_a_reused_link(monkeypatch):
    response = FetchResult(URL, URL, 200, "application/pdf", b"the reviewed bytes")
    match = {
        "slug": "test",
        "year": 2026,
        "sha256": hashlib.sha256(response.body).hexdigest(),
        "identity": "University Research Challenge",
        "fields": ["team_size"],
        "source": "university",
    }
    monkeypatch.setattr(supplements, "reviewed", lambda url, m: True)
    comp = SimpleNamespace(edition_year=2026, title=match["identity"])
    doc = SimpleNamespace(url=URL)
    page = ParsedDocument(URL, None, match["identity"] + " 2026", None, "en", kind="pdf")
    assert supplements.verify(doc, comp, match, page, response)
    comp.edition_year = 2027
    assert not supplements.verify(doc, comp, match, page, response)
    comp.edition_year = 2026
    other = FetchResult(URL, URL, 200, "application/pdf", b"updated")
    assert not supplements.verify(doc, comp, match, page, other)


def test_no_invented_email_or_single_student_level():
    reading = supplements.read(
        "Joint submissions are permitted and there is no lim it on the maximum number "
        "of co- authors. Contact staff@example.org for further information.",
        URL,
    )
    assert reading.fields["team_size"].value == {"min": 1, "max": None}
    assert not reading.eligibility
    assert "deliverables" not in reading.fields
    assert "registration_url" not in reading.fields
    assert not supplements.read("Joint submissions are not permitted.", URL).fields


def test_explicit_scope_is_required():
    assert not supplements.reviewed(URL, {"source": "other"})
    assert not supplements.reviewed(
        "https://uncitral.un.org/sites/default/files/2026-04/uncitral_60_global_essay_competition_faq_flyer_24_april_2026.pdf",
        {"source": "uncitral", "fields": ["registration_deadline"]},
    )
