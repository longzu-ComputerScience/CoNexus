"""Ingestion pipeline with the database: provenance, conflicts, extensions, publication policy, SSRF guard,
and GitHub static analysis. Announcement texts are synthetic fixtures."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from conexus.db import session_factory
from conexus.ingestion.fetch import BlockedByPolicy, assert_public_url
from conexus.ingestion.parse import parse_plain_text
from conexus.ingestion.pipeline import ingest_catalog_evidence, ingest_parsed
from conexus.ingestion.reconcile import record_human_value
from conexus.models import Competition, CompetitionChange, FieldValue, ReviewItem, Source, SourceDocument, Watch
from conexus.skills.github import RepoFacts, derive_evidence, imports_in, parse_manifest

D = (date.today() + timedelta(days=30)).strftime("%d/%m/%Y")
D2 = (date.today() + timedelta(days=45)).strftime("%d/%m/%Y")


def announcement(name: str, deadline: str, extra: str = "") -> str:
    return (
        f"Cuộc thi {name}\nCuộc thi do Đoàn Thanh niên Trường Kiểm Thử tổ chức. Đối tượng tham gia: sinh viên các trường "  # noqa: E501
        f"đại học tại TP.HCM. Mỗi đội từ 2 đến 4 thành viên. Hạn đăng ký: {deadline}. Giải nhất 10 triệu đồng. "
        f"Thể lệ chi tiết và link đăng ký trên fanpage. {extra}"
    )


def source(db, reliability: str) -> Source:
    key = f"test-{reliability}-{uuid.uuid4().hex[:6]}"
    s = Source(
        key=key,
        name=key,
        homepage=f"https://{key}.example.com/",
        domain=f"{key}.example.com",
        source_type="university",
        access_method="manual",
        reliability=reliability,
        permission="robots_allowed",
    )
    db.add(s)
    db.flush()
    return s


def ingest(db, text: str, src: Source | None, url: str | None = None):
    doc = SourceDocument(url=url or f"https://example.com/{uuid.uuid4().hex}", source_id=src.id if src else None)
    db.add(doc)
    db.flush()
    db.refresh(doc)
    out = ingest_parsed(db, doc, parse_plain_text(text, doc.url))
    db.commit()
    return doc, out


def test_official_announcement_is_published_with_provenance():
    name = f"Ý tưởng Xanh {uuid.uuid4().hex[:5]}"
    with session_factory()() as db:
        doc, out = ingest(db, announcement(name, D), source(db, "official"))
        assert out["state"] == "resolved" and out["publication"] == "published"
        comp = db.get(Competition, uuid.UUID(out["competition_id"]))
        assert (comp.team_min, comp.team_max) == (2, 4)
        fv = db.scalar(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id, FieldValue.field_name == "registration_deadline"
            )
        )
        assert fv.state == "accepted" and fv.source_document_id == doc.id and D in fv.evidence_text


def test_community_submission_waits_for_review():
    with session_factory()() as db:
        _, out = ingest(db, announcement(f"Cộng đồng {uuid.uuid4().hex[:5]}", D), None)
        assert out["publication"] == "review"


@pytest.mark.parametrize("human_override", [False, True])
def test_catalog_recap_reconciles_only_the_confirmed_final(human_override):
    from conexus.ingestion.extract import Extraction
    from conexus.ingestion.reconcile import reconcile

    identity = "Thử thách phát triển 2025"
    body = "Sáng ngày 13/9/2025, trường tổ chức vòng Chung kết cuộc thi."
    with session_factory()() as db:
        publisher = source(db, "official")
        slug = f"verified-final-{uuid.uuid4().hex[:8]}"
        comp = Competition(slug=slug, title=identity, registration_deadline_on=date(2025, 6, 14))
        db.add(comp)
        db.flush()
        scope = {
            "slug": slug,
            "source": publisher.key,
            "identity": identity,
            "kind": "final_report",
            "fields": ["event_ends_on"],
        }
        rules = SourceDocument(url=f"{publisher.homepage}rules", source_id=publisher.id, competition_id=comp.id)
        report = SourceDocument(url=f"{publisher.homepage}report", source_id=publisher.id)
        db.add_all([rules, report])
        db.flush()
        plan = Extraction()
        plan.set("event_ends_on", "2025-07-05", "Chung kết dự kiến 05/07/2025", 0.9)
        reconcile(db, comp, rules, plan, reliability="official", is_update_doc=False)
        if human_override:
            record_human_value(db, comp, "event_ends_on", "2025-08-20", origin="moderator", user_id=None)
        wrong = ingest_catalog_evidence(db, report, parse_plain_text(body, report.url, "Thử thách khác 2024"), scope)
        assert wrong["state"] == "needs_review" and report.competition_id is None
        out = ingest_catalog_evidence(db, report, parse_plain_text(body, report.url, identity), scope)
        assert out["state"] == "resolved" and report.competition_id == comp.id
        assert comp.event_ends_on == (date(2025, 8, 20) if human_override else date(2025, 9, 13))
        assert comp.registration_deadline_on == date(2025, 6, 14)
        assert db.scalar(select(FieldValue).where(FieldValue.source_document_id == rules.id)).state == "superseded"
        db.rollback()


def test_same_competition_from_two_sources_merges_and_conflict_is_reviewed():
    name = f"Sáng tạo Số {uuid.uuid4().hex[:5]}"
    with session_factory()() as db:
        a, b = source(db, "aggregator"), source(db, "aggregator")
        _, first = ingest(db, announcement(name, D), a)
        _, second = ingest(db, announcement(name, D2), b)
        assert second["competition_id"] == first["competition_id"] and second["decision"] == "existing"
        assert "registration_deadline" in second["conflicts"]
        comp = db.get(Competition, uuid.UUID(first["competition_id"]))
        assert comp.publication_state == "disputed"
        assert db.scalar(
            select(ReviewItem).where(ReviewItem.competition_id == comp.id, ReviewItem.kind == "field_conflict")
        )


def test_official_source_overrides_aggregator_and_records_change():
    name = f"Robot Thông minh {uuid.uuid4().hex[:5]}"
    with session_factory()() as db:
        _, first = ingest(db, announcement(name, D), source(db, "aggregator"))
        _, second = ingest(db, announcement(name, D2), source(db, "official"))
        comp = db.get(Competition, uuid.UUID(first["competition_id"]))
        assert comp.registration_deadline_on.strftime("%d/%m/%Y") == D2
        change = db.scalar(
            select(CompetitionChange).where(
                CompetitionChange.competition_id == comp.id, CompetitionChange.field_name == "registration_deadline"
            )
        )
        assert change.kind == "deadline_extended" and change.old_value["date"] < change.new_value["date"]
        old = db.scalars(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id, FieldValue.field_name == "registration_deadline"
            )
        ).all()
        assert {f.state for f in old} == {"superseded", "accepted"}  # nothing is lost


def test_extension_notice_from_same_level_source_updates_deadline_and_notifies():
    name = f"Khoa học Trẻ {uuid.uuid4().hex[:5]}"
    from conexus.ingestion.pipeline import _job_notify_changes
    from conexus.models import Job
    from conexus.services.accounts import create_user

    with session_factory()() as db:
        src = source(db, "official")
        _, first = ingest(db, announcement(name, D), src)
        user = create_user(
            db, email=f"w{uuid.uuid4().hex[:8]}@example.com", password="correct-horse-42", display_name="W"
        )
        db.add(Watch(user_id=user.id, competition_id=uuid.UUID(first["competition_id"])))
        db.commit()
        notice = (
            f"[GIA HẠN] Cuộc thi {name}\nBan tổ chức thông báo gia hạn thời gian đăng ký cuộc thi đến hết ngày {D2}. "
            "Thể lệ cuộc thi và giải thưởng giữ nguyên. Link đăng ký không đổi."
        )
        _, second = ingest(db, notice, src)
        assert second["competition_id"] == first["competition_id"]
        assert "deadline_extended" in second["changes"]
        job = db.scalar(select(Job).where(Job.kind == "notify.changes").order_by(Job.created_at.desc()))
        result = _job_notify_changes(db, job.payload)
        assert result["notifications"] >= 1


def test_different_edition_creates_new_competition():
    with session_factory()() as db:
        src = source(db, "official")
        base = f"Hackathon Kiểm thử {uuid.uuid4().hex[:4]}"
        _, y1 = ingest(db, announcement(f"{base} 2025", "10/12/2025"), src)
        _, y2 = ingest(db, announcement(f"{base} 2026", D), src)
        assert y1["competition_id"] != y2["competition_id"]


def test_news_about_results_is_not_ingested():
    with session_factory()() as db:
        _, out = ingest(
            db,
            "Sinh viên trường A giành giải nhất cuộc thi B\n"
            + "Đội thi đã giành giải nhất với nhiều thành tích ấn tượng. " * 5,
            source(db, "aggregator"),
        )
        assert out["state"] == "skipped"


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://localhost:8000/",
        "http://10.0.0.5/x",
        "http://169.254.169.254/latest/meta-data",
        "file:///etc/passwd",
        "http://user:pass@example.com/",
        "http://example.com:8080/",
        "ftp://example.com/",
    ],
)
def test_ssrf_guard_blocks_internal_and_odd_urls(url):
    with pytest.raises(BlockedByPolicy):
        assert_public_url(url)


def test_manifest_parsing_and_imports():
    assert {"react", "next", "typescript"} <= parse_manifest(
        "package.json", '{"dependencies":{"react":"19","next":"16"},"devDependencies":{"typescript":"5"}}'
    )
    assert parse_manifest("requirements.txt", "torch>=2.0\n# c\npandas==2.2 ; python_version>'3.8'\n-e .\n") == {
        "torch",
        "pandas",
    }
    assert "fastapi" in parse_manifest("pyproject.toml", '[project]\ndependencies = ["fastapi>=0.110", "httpx"]')
    assert parse_manifest("package.json", "{not json") == set()
    assert imports_in("train.py", "import torch\nfrom sklearn.model_selection import train_test_split") == {
        "torch",
        "scikit-learn",
    }
    assert imports_in(
        "app.tsx", "import React from 'react'\nimport x from './local'\nimport { a } from '@nestjs/core'"
    ) == {"react", "@nestjs/core"}


def facts(**kw):
    base = dict(
        full_name="me/repo",
        sha="abc",
        files=["requirements.txt", "tests/test_model.py", ".github/workflows/ci.yml", "Dockerfile"],
        languages={"Python": 9000, "Shell": 100},
        manifests={"requirements.txt": {"torch", "fastapi"}},
        code_imports={"train.py": {"torch"}},
        contributors=[{"login": "me", "contributions": 30}],
        owner_login="me",
    )
    base.update(kw)
    return RepoFacts(**base)


def test_github_evidence_strength_rules():
    items, attribution = derive_evidence(facts(), "me")
    strengths = {(i.slug, i.source_type): i.strength for i in items}
    assert strengths[("pytorch", "github_manifest")] == "demonstrated"  # sole author + tests + CI
    assert ("docker", "github_config") in strengths and ("ci-cd", "github_config") in strengths
    assert attribution["commit_share"] == 1.0
    assert strengths[("fastapi", "github_manifest")] == "present_in_project"
    _, missing = derive_evidence(facts(contributors=[]), "me")
    assert missing["commit_share"] is None
    # Minor contributor: technologies are only "present in project".
    items, _ = derive_evidence(
        facts(contributors=[{"login": "me", "contributions": 1}, {"login": "x", "contributions": 99}]), "me"
    )
    assert {i.strength for i in items if i.source_type == "github_manifest"} == {"present_in_project"}
    # Fork with no own commits gives no evidence at all.
    items, att = derive_evidence(facts(is_fork=True, contributors=[{"login": "upstream", "contributions": 50}]), "me")
    assert items == [] and "skipped" in att
    # Language share below 10% is ignored; language never becomes a proficiency number.
    items, _ = derive_evidence(facts(), "me")
    assert not any(i.slug == "linux" for i in items)


def test_retry_skips_job_that_already_has_an_active_duplicate(db):
    from conexus import jobs
    from conexus.models import Job

    key = f"test-retry:{uuid.uuid4()}"
    assert jobs.enqueue(db, "housekeeping", {}, dedupe_key=key)
    db.commit()
    first = db.scalar(select(Job).where(Job.dedupe_key == key))
    first.status = "dead"
    db.commit()
    assert jobs.retry(db, first) is True  # nothing else active: requeued
    first.status = "dead"
    db.commit()
    assert jobs.enqueue(db, "housekeeping", {}, dedupe_key=key)  # a newer equivalent job is queued
    db.commit()
    assert jobs.retry(db, first) is False  # previously: unique-index violation (HTTP 500 in the admin console)
    assert first.status == "dead"


def test_declared_page_image_becomes_an_unreviewed_candidate_only():
    from conexus.ingestion.fetch import FetchResult
    from conexus.ingestion.parse import parse_html
    from conexus.ingestion.pipeline import note_image_candidate

    html = (
        '<html><head><meta property="og:image" content="/assets/site-logo.png">'
        '<meta name="twitter:image" content="https://cdn.example.org/poster-2026.jpg"></head>'
        "<body><p>Cuộc thi kiểm thử</p></body></html>"
    )
    parsed = parse_html(
        FetchResult(
            url="https://ex.org/a",
            final_url="https://ex.org/a",
            status=200,
            content_type="text/html",
            body=html.encode(),
        )
    )
    assert parsed.image_url == "https://cdn.example.org/poster-2026.jpg"  # the logo is skipped

    c = Competition(slug="x", title="x")
    note_image_candidate(c, parsed.image_url, "https://agg.example/a", "aggregator")
    assert (c.image_rights, c.image_origin) == ("unreviewed", "source")
    note_image_candidate(c, "https://other.example/p.jpg", "https://agg2.example/b", "aggregator")
    assert c.image_url == parsed.image_url  # an aggregator does not replace a candidate
    note_image_candidate(c, "https://org.example/poster.jpg", "https://org.example/news", "official")
    assert c.image_url == "https://org.example/poster.jpg"
    c.image_rights = "permission_granted"
    note_image_candidate(c, "https://org.example/new.jpg", "https://org.example/news2", "official")
    assert c.image_url == "https://org.example/poster.jpg"  # a reviewed image is never replaced


def test_declined_image_candidate_is_not_suggested_again():
    from conexus.competitions.editing import set_image
    from conexus.ingestion.pipeline import note_image_candidate

    c = Competition(slug="y", title="y")
    note_image_candidate(c, "https://agg.example/p.jpg", "https://agg.example/a", "aggregator")
    set_image(c, None, origin="moderator")
    assert c.image_rights == "rejected"
    note_image_candidate(c, "https://agg.example/p.jpg", "https://agg.example/a", "aggregator")
    assert c.image_rights == "rejected"
    note_image_candidate(c, "https://org.example/new.jpg", "https://org.example/n", "aggregator")
    assert (c.image_url, c.image_rights) == ("https://org.example/new.jpg", "unreviewed")


def test_value_no_longer_stated_by_its_only_source_returns_to_unknown():
    name = f"Sáng tạo Trẻ {uuid.uuid4().hex[:5]}"
    mode = "Hình thức thi: trực tuyến."
    with session_factory()() as db:
        doc, out = ingest(db, announcement(name, D, mode), source(db, "official"))
        comp = db.get(Competition, uuid.UUID(out["competition_id"]))
        assert comp.participation_mode == "online"
        # The same page read again without that statement (a corrected rule or an edited page).
        ingest_parsed(db, doc, parse_plain_text(announcement(name, D), doc.url))
        db.commit()
        db.refresh(comp)
        assert comp.participation_mode == "unknown"
        assert (comp.team_min, comp.team_max) == (2, 4)  # still stated, untouched
        changes = db.scalars(
            select(CompetitionChange).where(
                CompetitionChange.competition_id == comp.id, CompetitionChange.field_name == "participation_mode"
            )
        ).all()
        # The first reading (unknown -> online) is not a change; the retraction is one, without a notification.
        assert [(c.new_value, c.is_significant) for c in changes] == [(None, False)]


def test_replaced_value_leaves_no_stale_accepted_rows():
    # Each re-read of a page records another row for the same claim; when the page changes, all of them are replaced.
    name = f"Thử thách đổi hình thức {uuid.uuid4().hex[:8]}"
    with session_factory()() as db:
        doc, out = ingest(db, announcement(name, D, "Hình thức thi: trực tuyến."), source(db, "official"))
        comp = db.get(Competition, uuid.UUID(out["competition_id"]))
        ingest_parsed(db, doc, parse_plain_text(announcement(name, D, "Hình thức thi: trực tuyến."), doc.url))
        ingest_parsed(db, doc, parse_plain_text(announcement(name, D, "Hình thức thi: trực tiếp."), doc.url))
        db.commit()
        db.refresh(comp)
        rows = db.scalars(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id, FieldValue.field_name == "participation_mode"
            )
        ).all()
        assert comp.participation_mode == "offline"
        assert sorted((r.value, r.state) for r in rows) == [
            ("offline", "accepted"),
            ("online", "superseded"),
            ("online", "superseded"),
        ]


def test_site_default_images_and_news_photo_crops_are_not_poster_candidates():
    from conexus.ingestion.parse import _NOT_A_POSTER

    assert _NOT_A_POSTER.search("/images/thumbnail.png")
    assert _NOT_A_POSTER.search(
        "/2026/12/1/photo-17956901124102144101054-83-0-1333-2000-crop-1795690142031100522169.jpg"
    )
    assert not _NOT_A_POSTER.search("/2026/11/0/1795928719153-geoid-discovery-science-contest-poster.jpg")
    assert not _NOT_A_POSTER.search("/youth-media/post-thumbnails/5c642ec2da294d21b6e7d09a1d9e3531.jpg")


def test_publication_risks_and_policy_modes(monkeypatch):
    from datetime import timedelta

    from conexus.competitions.status import local_now
    from conexus.config import get_settings
    from conexus.ingestion.pipeline import decide_publication, publication_risks
    from conexus.models import Competition

    today = local_now().date()

    def comp(**kw):
        base = dict(
            slug="x",
            title="Cuộc thi",
            data_origin="ingested",
            publication_state="draft",
            lifecycle_flag="none",
            registration_deadline_on=today + timedelta(days=20),
            official_url="https://uni.edu.vn/cuoc-thi",
            registration_url="https://forms.gle/abc",
        )
        return Competition(**{**base, **kw})

    assert publication_risks(comp()) == []
    assert "old_edition" in publication_risks(comp(edition_year=today.year - 5))
    assert "unusual_registration_link" in publication_risks(comp(registration_url="https://bit.ly/x"))
    assert "unusual_registration_link" in publication_risks(comp(registration_url="http://uni.edu.vn/dk"))
    assert "aggregator_only" in publication_risks(comp(official_url=None))

    settings = get_settings()
    for policy, expected in (("baseline", "published"), ("shadow", "published"), ("risk_hold", "review")):
        monkeypatch.setattr(settings, "publication_policy", policy)
        c = comp(edition_year=today.year - 5)
        decide_publication(c, "official", 8.0, [])
        assert c.publication_state == expected, policy
    # Low risks never hold.
    monkeypatch.setattr(settings, "publication_policy", "risk_hold")
    c = comp(official_url=None)
    decide_publication(c, "aggregator", 8.0, [])
    assert c.publication_state == "published"


def test_worker_discovers_one_scoped_rulebook_and_checks_latest_bytes(monkeypatch):
    from conexus.ingestion import pipeline
    from conexus.ingestion.fetch import FetchResult
    from conexus.models import Job
    from conexus.worker import run_one

    with session_factory()() as db:
        src = source(db, "official")
        year = (date.today() + timedelta(days=30)).year
        name = f"Design Systems Competition {year}"
        root = f"https://{src.domain}/"
        parent = root + "call"
        child = root + "rules"
        page = (
            f"<html><head><title>{name}</title></head><body><article><h1>{name}</h1><p>Registration deadline: {D}.</p>"
            f'<p>Submit your design to the competition.</p><a href="/rules">Official rules</a></article></body></html>'
        )
        body = f"{name}\nJudging criteria: design quality and clarity."

        class FixtureFetcher:
            def get(self, url, *, delay, use_cache=True):
                if url == child:
                    assert not use_cache
                content = page if url == parent else body
                return FetchResult(url, url, 200, "text/html" if url == parent else "text/plain", content.encode())

        monkeypatch.setattr(pipeline, "fetcher", FixtureFetcher)
        doc = pipeline.submit_url(db, parent, None)
        db.commit()

        def work(document):
            job = db.scalar(select(Job).where(Job.dedupe_key == f"doc:{document.id}", Job.status == "queued"))
            assert job and run_one(db, job)
            return job.result

        assert work(doc)["linked_rules_queued"]
        supplement = db.scalar(select(SourceDocument).where(SourceDocument.url == child))
        assert work(supplement)["accepted"] == ["judging_criteria"]
        comp = db.get(Competition, doc.competition_id)
        assert comp.judging_criteria == "design quality and clarity."
        supplement = db.scalar(select(SourceDocument).where(SourceDocument.url == child))
        assert supplement.match_method == "official_link:existing"
        assert pipeline.process_document(db, supplement.id)["unchanged"]
        record_human_value(db, comp, "judging_criteria", "Verified condition", origin="moderator", user_id=None)
        db.commit()
        body = f"{name}\nJudging criteria: original design."
        pipeline.process_document(db, supplement.id)
        assert comp.judging_criteria == "Verified condition"
        assert not db.scalar(select(Job.id).where(Job.status == "queued", Job.dedupe_key == f"doc:{supplement.id}"))
        body = f"Design Systems Competition {year - 1}\nArchive for {year}. Judging criteria: portfolio."
        assert pipeline.process_document(db, supplement.id)["state"] == "needs_review"
        assert comp.judging_criteria == "Verified condition"


def test_pdf_export_title_is_reviewed_before_publication():
    with session_factory()() as db:
        src = source(db, "official")
        doc = SourceDocument(url=f"https://{src.domain}/call.pdf", source_id=src.id)
        db.add(doc)
        db.flush()
        parsed = parse_plain_text(announcement("Technology Competition", D), doc.url, "Microsoft Word - plan.docx")
        parsed.kind = "pdf"
        outcome = ingest_parsed(db, doc, parsed)
        assert outcome["reason"] == "file_metadata_title"
        assert doc.competition_id is None
        assert doc.extraction["fields"]["registration_deadline"]
