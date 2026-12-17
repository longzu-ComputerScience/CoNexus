"""Ingestion pipeline: Discovery -> Fetch -> Parse -> Classify -> Extract -> Resolve -> Reconcile -> Validate ->
Publish -> Index. Each stage is a plain function so it can be tested in isolation; job handlers wire them up."""

from __future__ import annotations

import hashlib
import logging
import re
import uuid
from contextlib import nullcontext
from datetime import UTC, date, timedelta
from urllib.parse import urlparse

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.assistant import providers
from conexus.competitions import posters
from conexus.competitions.service import (
    CRITICAL_FIELDS,
    FIELD_NAMES,
    build_summary,
    current_value,
    rebuild_requirements,
    refresh_search,
    replace_eligibility,
)
from conexus.competitions.status import local_now
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import editions, policy, semantic, supplements
from conexus.ingestion.adapters import list_entries
from conexus.ingestion.classify import classify
from conexus.ingestion.extract import Extraction, actual_final, extract_all, is_letterhead
from conexus.ingestion.fetch import BlockedByPolicy, Fetcher, FetchError, FetchResult, normalize_url
from conexus.ingestion.parse import ParsedDocument, parse, parse_plain_text
from conexus.ingestion.reconcile import reconcile
from conexus.ingestion.resolve import check_edition, edition_year, resolve, series_key
from conexus.models import (
    Competition,
    CompetitionChange,
    CompetitionRound,
    Institution,
    ReviewItem,
    Source,
    SourceDocument,
    Watch,
)
from conexus.models.ops import SourceSyncRun
from conexus.text import fold, slugify

log = logging.getLogger(__name__)
REFETCH_AFTER = timedelta(hours=20)
COMPETITION_LIKE = ("competition", "competition_update", "unknown")

_fetcher: Fetcher | None = None


def fetcher() -> Fetcher:
    global _fetcher
    if _fetcher is None:
        if get_settings().fetch_cache_dir:
            log.warning("Live ingestion ignores CONEXUS_FETCH_CACHE_DIR (evaluation replay only)")
        _fetcher = Fetcher()
    return _fetcher


# ----------------------------------------------------------------------------------------------- discovery
class _Listing:
    """Record actual responses across all pages. A replay must never become discovery work."""

    def __init__(self, client: Fetcher, run: SourceSyncRun):
        self.client, self.run = client, run

    def get(self, url, **kwargs):
        result = self.client.get(url, **kwargs)
        if result.from_cache:
            raise _Replay()
        self.run.http_status = result.status
        return result


class _Replay(Exception):
    pass


def _known(db, urls):
    return set(
        db.scalars(
            select(SourceDocument.url).where(SourceDocument.url.in_(urls), SourceDocument.superseded_at.is_(None))
        )
    )


def sync_source(db: Session, source: Source, f: Fetcher | None = None) -> dict:
    if source.status != "active" or source.permission in ("prohibited", "manual_only"):
        return {"skipped": f"source status={source.status} permission={source.permission}"}
    if source.access_method not in ("html_list", "rss", "sitemap"):
        return {"skipped": "no listing"}
    if getattr(f, "replay_dir", None) is not None:
        return {"skipped": "replay"}
    run = SourceSyncRun(id=uuid.uuid4(), source_id=source.id, started_at=utcnow(), live=True)
    listing = _Listing(f or fetcher(), run)
    try:
        with policy.registry(db):
            entries = list_entries(listing, source, known_urls=lambda urls: _known(db, urls))
    except _Replay:
        return {"skipped": "replay"}
    except Exception as exc:
        if isinstance(exc, BlockedByPolicy):
            source.status = "blocked"
        source.last_run_at = run.started_at
        source.last_error = str(exc)[:300] if isinstance(exc, FetchError) else type(exc).__name__
        source.consecutive_failures += 1
        run.finished_at, run.error = utcnow(), source.last_error
        run.http_status = getattr(exc, "status", None) or run.http_status
        db.add(run)
        db.commit()
        if not isinstance(exc, FetchError):
            raise
        raise (jobs.PermanentError if exc.permanent else jobs.RetryableError)(str(exc)) from exc

    source.last_run_at = run.started_at
    new = queued = prefiltered = 0
    for e in entries:
        doc = db.scalar(
            select(SourceDocument).where(SourceDocument.url == e.url, SourceDocument.superseded_at.is_(None))
        )
        if doc is None:
            doc = SourceDocument(source_id=source.id, url=e.url, title=e.title, published_at=e.published_at)
            db.add(doc)
            db.flush()
            new += 1
            if e.title:
                pre = classify(e.title, "")
                # Skip fetching pages whose title alone says they are not competitions (politeness + cost).
                if pre.label in ("scholarship", "recruitment", "event", "other") and pre.score >= 4.0:
                    doc.state, doc.classification = "skipped", pre.label
                    doc.classification_score, doc.classification_reasons = pre.score, ["title-prefilter", *pre.reasons]
                    prefiltered += 1
                    continue
        elif doc.state == "skipped" or (doc.fetched_at and utcnow() - doc.fetched_at < REFETCH_AFTER):
            continue
        if doc.submitted_by or (doc.source and doc.source.permission in ("manual_only", "prohibited")):
            continue
        if jobs.enqueue(
            db,
            "document.process",
            {"document_id": str(doc.id), "origin": "source.sync", "run_id": str(run.id)},
            dedupe_key=f"doc:{doc.id}",
            priority=50,
        ):
            queued += 1
    source.last_success_at = utcnow()
    source.last_error = None
    source.consecutive_failures = 0
    source.total_documents = (source.total_documents or 0) + new
    run.finished_at, run.entries, run.new_urls = source.last_success_at, len(entries), new
    run.queued, run.prefiltered = queued, prefiltered
    db.add(run)
    db.commit()
    return {"entries": len(entries), "new": new, "queued": queued, "prefiltered": prefiltered}


# ----------------------------------------------------------------------------------------------- per document
def _institutions(db: Session) -> list[tuple[str, list[str]]]:
    rows = db.execute(select(Institution.name, Institution.short_name, Institution.aliases)).all()
    return [(n, [x for x in [s, *(a or [])] if x]) for n, s, a in rows]


def _reliability(doc: SourceDocument) -> str:
    return doc.source.reliability if doc.source else "community"


def _unique_slug(db: Session, title: str, year: int | None) -> str:
    base = slugify(title, 90)
    if year and str(year) not in base:
        base = f"{base}-{year}"
    slug, n = base, 2
    while db.scalar(select(Competition.id).where(Competition.slug == slug)):
        slug, n = f"{base}-{n}", n + 1
    return slug


# Risks that hold an otherwise publishable competition for review under publication_policy="risk_hold". The others
# are reported (dashboard, replay) but do not block: a closed call still shows as closed, and most listings come
# from aggregators.
HOLDING_RISKS = ("old_edition", "unusual_registration_link")
SHORTENERS = {"bit.ly", "tinyurl.com", "shorturl.at", "cutt.ly", "rb.gy", "t.ly", "is.gd", "s.id", "tiny.cc"}


def publication_risks(comp: Competition, db: Session | None = None) -> list[str]:
    """Reasons a competition that passes the baseline policy may still be wrong to publish without a look:
    an edition from years ago, a call whose registration has already closed, a registration link that hides its
    destination, and no official or semi-official page behind it (aggregator listings only)."""
    from conexus.competitions.status import status_of

    risks = []
    today = local_now().date()
    if comp.edition_year and comp.edition_year < today.year - 1:
        risks.append("old_edition")
    if status_of(comp) in ("closed", "ended"):
        risks.append("registration_closed")
    urls = [form["url"] for form in comp.entry_forms or []]
    if comp.registration_url:
        urls.append(comp.registration_url)
    for url in urls:
        u = urlparse(url)
        host = (u.hostname or "").lower().removeprefix("www.")
        if u.scheme != "https" or host in SHORTENERS or re.fullmatch(r"[\d.:]+", host or "x"):
            risks.append("unusual_registration_link")
            break
    if comp.official_url is None:
        risks.append("aggregator_only")
    return risks


def _past_old_edition(comp: Competition) -> bool:
    from conexus.competitions.status import ACTIVE_STATUSES, status_of

    old = comp.edition_year is not None and comp.edition_year < local_now().year - 1
    return old and status_of(comp) not in ACTIVE_STATUSES


DATE_FIELDS = {"registration_opens_on", "registration_deadline", "event_ends_on"}


def _invalid_date_order(comp: Competition) -> bool:
    # Dates have day precision. Missing milestones do not prevent comparing the remaining pair.
    dates = [d for d in (comp.registration_opens_on, comp.registration_deadline_on, comp.event_ends_on) if d]
    return dates != sorted(dates)


def _hold_invalid_dates(comp: Competition) -> str | None:
    if comp.publication_state != "archived" and _invalid_date_order(comp):
        comp.publication_state = "review"
        return "date_order"
    return None


def _date_review(db: Session, doc: SourceDocument, comp: Competition) -> None:
    _review(
        db,
        "low_confidence",
        doc,
        f"Cần xác minh thứ tự ngày đăng ký và kết thúc: {comp.title}",
        {"reason": "date_order", "competition_id": str(comp.id)},
    )


def decide_publication(
    comp: Competition, reliability: str, cls_score: float, conflicts: list[str], *, link_from_reading: bool = False
) -> str | None:
    """`link_from_reading`: the registration link was found only by the LLM reading; it is shown, but the decision to
    publish without a moderator stays on what the rules extraction established, as evaluated."""
    if reason := _hold_invalid_dates(comp):
        return reason
    critical_conflict = any(c in CRITICAL_FIELDS for c in conflicts)
    if critical_conflict:
        if comp.publication_state == "published":
            comp.publication_state = "disputed"
        elif comp.publication_state == "draft":
            comp.publication_state = "review"
        return
    if comp.publication_state not in ("draft", "review"):
        return
    # Auto-publication needs a concrete way to take part: a registration deadline, or a registration link
    # together with an event date. Everything else waits for a moderator.
    link = bool(comp.registration_url or comp.entry_forms) and not link_from_reading
    has_core = bool(comp.title) and (
        comp.registration_deadline_on is not None or (link and comp.event_ends_on is not None)
    )
    trusted = reliability in ("official", "semi_official", "aggregator")
    if has_core and trusted and cls_score >= 6.0 and _past_old_edition(comp):
        # A clear fact, not a judgement call: an edition from years ago that is over has nothing to offer a student
        # today. Measured on the catalog (2026-12-10): every published competition this matches was a 2016-2018
        # edition that had ended. It waits for a moderator instead of being published.
        comp.publication_state = "review"
        return
    if has_core and trusted and cls_score >= 6.0:
        policy = get_settings().publication_policy
        risks = [r for r in publication_risks(comp) if r in HOLDING_RISKS] if policy != "baseline" else []
        if risks and policy == "risk_hold":
            comp.publication_state = "review"
            return
        if risks:  # shadow: record what the stricter policy would have done, change nothing
            log.info("publication shadow: would hold %s for review (%s)", comp.slug, ", ".join(risks))
        comp.publication_state = "published"
    else:
        comp.publication_state = "review"


def write_rounds(db: Session, comp: Competition, rounds: list[dict], reliability: str, earlier: dict | None) -> bool:
    """Store the rounds a page states. Rounds a person edited stay; rounds from elsewhere give way only to an
    official page, or to a better reading of the very page they came from (`earlier`: its stored reading)."""
    if not rounds or comp.rounds_edited:
        return False
    now = [_round_key(r.name, r.starts_on, r.ends_on) for r in comp.rounds]
    if now == [_round_key(r["name"], r["starts_on"], r["ends_on"]) for r in rounds[:8]]:
        return False
    before = [_round_key(r["name"], r["starts_on"], r["ends_on"]) for r in (earlier or {}).get("rounds", [])[:8]]
    if now and now != before and reliability not in ("official", "semi_official"):
        return False
    comp.rounds.clear()
    db.flush()
    for i, r in enumerate(rounds[:8]):
        comp.rounds.append(
            CompetitionRound(
                position=i,
                kind=r.get("kind", "round"),
                resource_url=r.get("resource_url"),
                instructions=r.get("instructions"),
                name=r["name"][:200],
                starts_on=r["starts_on"],
                ends_on=r["ends_on"],
                mode=r["mode"],
                location=(r.get("location") or "")[:300] or None,
                deliverables=r.get("deliverables") or None,
                resources=r.get("resources") or None,
                schedule_status=r.get("schedule_status"),
                time_text=" ".join(filter(None, [r.get("time"), r.get("timezone")]))[:40] or None,
            )
        )
    return True


def _round_key(name: str, starts_on, ends_on) -> tuple[str, str, str]:
    return name[:200], str(starts_on), str(ends_on)


def ingest_parsed(
    db: Session,
    doc: SourceDocument,
    parsed: ParsedDocument,
    *,
    reference: date | None = None,
    force: dict | None = None,
    expected_competition_id: uuid.UUID | None = None,
    response: FetchResult | None = None,
    enrich: bool = False,
) -> dict:
    """Classify, extract, resolve and reconcile one parsed document. Commits nothing; caller owns the session.

    `force` carries a moderator decision: {"competition_id": ...} attaches to that competition, {"new": True}
    creates a new one, {"as_competition": True} overrides a weak classification.
    """
    force = force or {}
    if response is not None and response.from_cache:
        return {"skipped": "replay"}
    if doc.superseded_at:
        return {"skipped": "superseded_document"}
    if doc.match_method == "reused_url:review" and not force:
        return {"state": "needs_review", "reason": "reused_url"}
    cls = classify(parsed.title or doc.title, parsed.text)
    if force and cls.label not in ("competition", "competition_update"):
        cls.label, cls.score = "competition", max(cls.score, 6.0)
        cls.reasons = [*cls.reasons, "moderator_override"]
    if cls.label not in COMPETITION_LIKE:
        if doc.competition_id:
            # A login page or an unrelated article at the URL is not a correction to a resolved document.
            _review(db, "low_confidence", doc, "Nội dung nguồn đã đổi", {"reason": "unexpected_page"})
            return {"state": "needs_review", "reason": "unexpected_page"}
        editions.record_fetch(doc, parsed, response)
        doc.classification, doc.classification_score, doc.classification_reasons = cls.label, cls.score, cls.reasons
        doc.state = "skipped"
        return {"state": "skipped", "classification": cls.label}

    published = doc.published_at or parsed.published_at
    ref = reference or (published.astimezone(UTC).date() if published else local_now().date())
    source = doc.source
    institutions = _institutions(db)
    ex: Extraction = extract_all(parsed, reference=ref, institutions=institutions, site_name=parsed.site_name)
    is_update = cls.label == "competition_update"
    linked = None
    if doc.competition_id:
        # Decide before replacing the hash, retained text, title, dates, or extracted evidence.
        linked = resolve(db, doc=doc, **editions.identity(ex), is_update=is_update)
        if linked.competition_id != doc.competition_id:
            doc = editions.replace_document(db, doc, parsed)
            force = {}  # a queued decision about the old document does not authorize a new one
        elif force.get("new") or (
            force.get("competition_id") and str(doc.competition_id) != str(force["competition_id"])
        ):
            doc = editions.replace_document(db, doc, parsed)
            linked = None
    editions.record_fetch(doc, parsed, response)
    if doc.title and "&" in doc.title:
        import html as html_lib

        doc.title = html_lib.unescape(doc.title)
    doc.classification, doc.classification_score, doc.classification_reasons = cls.label, cls.score, cls.reasons
    doc.published_at = doc.published_at or parsed.published_at
    previous_extraction = doc.extraction
    if expected_competition_id and linked is None:
        linked = resolve(db, doc=doc, **editions.identity(ex), is_update=is_update)
    reading = semantic_reading(
        db,
        doc,
        parsed,
        ref,
        ex,
        institutions,
        previous_extraction,
        allow_call=bool(
            enrich
            and source
            and source.status == "active"
            and source.permission not in ("manual_only", "prohibited")
            and not doc.submitted_by
            and (not linked or linked.decision == "existing")
            and (not expected_competition_id or linked.competition_id == expected_competition_id)
        ),
    )
    doc.extraction = {**ex.as_json(), **({"semantic": reading} if reading else {})}
    if (previous_extraction or {}).get("details"):
        doc.extraction["details"] = previous_extraction["details"]
    if not doc.submitted_by and source and source.status == "active":
        from conexus.ingestion.prospects import evidence_links

        doc.extraction["evidence_links"] = evidence_links(parsed)
    title_item = ex.fields.get("title")
    if title_item is not None and is_letterhead(doc.title):
        # Official PDFs carry the issuing body as their title; list the source under the competition's name.
        doc.title = title_item.value[:500]
    if title_item is None:
        doc.state = "needs_review"
        _review(db, "low_confidence", doc, "Không xác định được tên cuộc thi", {"reason": "missing_title"})
        return {"state": "needs_review", "reason": "missing_title"}
    if cls.label == "unknown":
        doc.state = "needs_review"
        _review(
            db,
            "low_confidence",
            doc,
            f"Có thể là cuộc thi: {title_item.value[:150]}",
            {"reason": "weak_classification", "score": cls.score, "cues": cls.reasons},
        )
        return {"state": "needs_review", "reason": "weak_classification"}

    deadline = ex.fields.get("registration_deadline")
    identity = editions.identity(ex)
    deadline_date, event_end = identity["deadline"], identity["event_end"]
    if force.get("competition_id"):
        from conexus.ingestion.resolve import Resolution

        res = Resolution("existing", uuid.UUID(str(force["competition_id"])), 1.0, "moderator", [])
    elif force.get("new"):
        from conexus.ingestion.resolve import Resolution

        res = Resolution("new", None, 0.0, "moderator", [])
    else:
        res = linked or resolve(db, doc=doc, **identity, is_update=is_update)
    if expected_competition_id and not (res.decision == "existing" and res.competition_id == expected_competition_id):
        # A page found through a competition's own links must turn out to be that edition; otherwise a moderator
        # decides, and no new competition is created from it.
        doc.state = "needs_review"
        expected = db.get(Competition, expected_competition_id)
        _review(
            db,
            "duplicate_candidate",
            doc,
            f"Tài liệu liên kết từ hồ sơ chưa khớp ấn bản: {title_item.value[:150]}",
            {
                "reason": "linked_document_identity",
                "candidates": [{"competition_id": str(expected_competition_id), "title": expected and expected.title}],
                "resolved": {"decision": res.decision, "competition_id": str(res.competition_id or "")},
            },
        )
        return {"state": "needs_review", "reason": "linked_document_identity"}
    if res.decision == "review":
        doc.state = "needs_review"
        reason = "reused_url" if res.method == "reused_url" else "possible_duplicate"
        _review(
            db,
            "duplicate_candidate",
            doc,
            f"Có thể trùng cuộc thi: {title_item.value[:150]}",
            {
                "candidates": [
                    {
                        "competition_id": str(c.competition_id),
                        "title": c.title,
                        "score": c.score,
                        "features": c.features,
                    }
                    for c in res.candidates
                ],
                "is_update": is_update,
                "reason": reason,
            },
        )
        return {"state": "needs_review", "reason": reason, "score": res.score}

    reliability = _reliability(doc)
    if res.decision == "existing":
        comp = db.get(Competition, res.competition_id)
    else:
        year = edition_year(title_item.value, deadline_date, event_end)
        comp = Competition(
            slug=_unique_slug(db, title_item.value, year),
            title=title_item.value,
            series_key=series_key(title_item.value),
            edition_year=year,
            data_origin="ingested",
            official_url=doc.url if reliability in ("official", "semi_official") else None,
            publication_state="draft",
        )
        db.add(comp)
        db.flush()
    # A new secondary page may look like this edition by name, yet disagree about
    # both its identity and how or who can enter. Keep its extraction for moderation,
    # but do not let a partial merge silently change the existing team or deadline.
    tentative = db.begin_nested() if res.decision == "existing" and not doc.competition_id and not force else None
    if comp.official_url is None and reliability in ("official", "semi_official"):
        comp.official_url = doc.url
    # A different reader can miss an already verified fact. Keep that value and its provenance for
    # review, without interfering with fresh rule evidence for a deadline or other independent field.
    protected = set()
    if res.decision == "existing":
        from conexus.ingestion.details import METHOD as DETAIL_METHOD
        from conexus.models import FieldValue

        protected = {
            name
            for name in db.scalars(
                select(FieldValue.field_name).where(
                    FieldValue.competition_id == comp.id,
                    FieldValue.source_document_id == doc.id,
                    FieldValue.state == "accepted",
                    FieldValue.extraction_method.in_((semantic.METHOD, DETAIL_METHOD)),
                )
            )
            if name not in ex.fields or ex.fields[name].method != semantic.METHOD
        }
        if protected:
            if protected & {"entry_forms", "registration_url"}:
                protected.update({"entry_forms", "registration_url"})
            _review(
                db,
                "low_confidence",
                doc,
                "Cần xác minh lại thông tin đã trích xuất",
                {
                    "reason": "previous_evidence_unconfirmed",
                    "fields": sorted(protected),
                    "competition_id": str(comp.id),
                },
            )
    result = reconcile(
        db, comp, doc, ex, reliability=reliability, is_update_doc=is_update, fields=FIELD_NAMES - protected
    )
    if tentative is not None:
        if "title" in result.conflicts and {"registration_url", "entry_forms", "target_participants"}.intersection(
            result.conflicts
        ):
            tentative.rollback()
            doc.state = "needs_review"
            _review(
                db,
                "duplicate_candidate",
                doc,
                f"Cần xác minh tên và thông tin tham gia của {comp.title[:140]}",
                {
                    "reason": "cross_source_identity_conflict",
                    "conflicts": result.conflicts,
                    "candidates": [{"competition_id": str(comp.id), "title": comp.title, "score": res.score}],
                },
            )
            return {"state": doc.state, "reason": "cross_source_identity_conflict", "conflicts": result.conflicts}
        tentative.commit()
    if title_item.value != comp.title and title_item.value not in (comp.aliases or []):
        comp.aliases = [*(comp.aliases or []), title_item.value][:10]
    before = (comp.image_url, comp.image_rights)
    if not parsed.image_url and comp.image_rights == "source_preview" and comp.image_source_url == doc.url:
        # The page no longer publishes a preview image (removed, or it now opts out of image previews).
        posters.withdraw_preview(db, comp, remember=False)
    note_image_candidate(comp, parsed.image_url, doc.url, reliability, source=source)
    if (comp.image_url, comp.image_rights) != before:
        posters.schedule(db, comp)  # copies, or the preview check, for the new image; old copies dropped
    if response and not response.from_cache and not doc.submitted_by and not get_settings().notify_changes_hold:
        posters.check_declared_preview(db, comp, doc.url, parsed.image_url)
    earlier_rules = (previous_extraction or {}).get("eligibility", [])
    current_rules = [
        {"kind": r.kind, "params": r.params, "raw_text": r.raw_text, "origin": r.origin} for r in comp.eligibility_rules
    ]
    # A corrected reading may replace the same source's old machine-generated conditions.
    if (
        not comp.eligibility_edited
        and "target_participants" not in protected
        and ex.eligibility
        and comp.target_participants
        == (ex.fields["target_participants"].value if "target_participants" in ex.fields else None)
        and (not current_rules or current_rules == earlier_rules or reliability in ("official", "semi_official"))
    ):
        replace_eligibility(db, comp, ex.eligibility)
    write_rounds(db, comp, ex.rounds, reliability, previous_extraction)
    rebuild_requirements(db, comp, ex.skill_mentions)
    for note in ex.notes:
        kind, _, proposed = note.partition(":")
        if kind in ("deadline_disagreement", "deadline_suggestion"):
            summary = (
                "Hai cách đọc cho hạn đăng ký khác nhau"
                if kind == "deadline_disagreement"
                else "Chỉ bộ đọc ngữ nghĩa tìm thấy hạn đăng ký"
            )
            _review(
                db,
                "low_confidence",
                doc,
                f"{summary}: {comp.title[:150]}",
                {
                    "reason": kind,
                    "competition_id": str(comp.id),
                    "rules": deadline.value if deadline else None,
                    "semantic": proposed,
                },
            )
    comp.summary = build_summary(comp)
    if response is not None and not response.from_cache:
        comp.last_checked_at = doc.fetched_at
    if comp.edition_year is None:
        comp.edition_year = edition_year(comp.title, comp.registration_deadline_on, comp.event_ends_on)
    reason = decide_publication(
        comp,
        reliability,
        cls.score,
        result.conflicts,
        link_from_reading="registration_from_reading_only" in ex.notes,
    )
    if reason:
        _date_review(db, doc, comp)
    doc.state, doc.competition_id = "resolved", comp.id
    doc.match_score, doc.match_method = res.score, f"{res.method}:{res.decision}"
    db.flush()
    refresh_search(db, comp)
    significant = [c for c in result.changes if c.is_significant]
    if significant and reason:
        jobs.hold_changes(db, {"change_ids": [str(c.id) for c in significant]})
    elif significant and comp.publication_state in ("published", "disputed"):
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(c.id) for c in significant]})
    return {
        "state": "resolved",
        "competition_id": str(comp.id),
        "decision": res.decision,
        "accepted": result.accepted,
        "conflicts": result.conflicts,
        "changes": [c.kind for c in result.changes],
        "publication": comp.publication_state,
        **({"reason": reason} if reason else {}),
    }


def note_image_candidate(
    comp: Competition, image_url: str | None, page_url: str, reliability: str, *, source: Source | None = None
) -> None:
    """Keep the image a source page declares as an unreviewed candidate (never shown until there is a recorded basis
    for reuse). An official page's image replaces an aggregator's; an approved image is never touched, and a
    declined one is only replaced by a different image. If an admin has recorded reuse permission for the whole
    source (see image_policy_granted), an image from that source's own site is approved on that basis."""
    if not image_url or comp.image_rights not in (None, "unreviewed", "rejected", "source_preview"):
        return
    if (
        comp.image_rights in ("unreviewed", "source_preview")
        and comp.image_url
        and reliability not in ("official", "semi_official")
        and page_url != comp.image_source_url  # the same page changing its own image is followed
    ):
        return
    if comp.image_url != image_url:
        comp.image_url, comp.image_source_url = image_url, page_url
        comp.image_origin, comp.image_rights, comp.image_alt = "source", "unreviewed", None
        comp.image_rights_basis = None
        comp.image_updated_at = utcnow()
    if comp.image_rights == "unreviewed" and image_policy_granted(source, image_url, page_url):
        comp.image_rights, comp.image_rights_basis = "permission_granted", f"source_policy:{source.key}"
        comp.image_alt = comp.image_alt or f"Ảnh giới thiệu {comp.title}"[:300]


def _on_domain(url: str, domain: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    domain = domain.lower().removeprefix("www.")
    return host == domain or host.endswith("." + domain) or host.removeprefix("www.") == domain


def image_policy_granted(source: Source | None, image_url: str, page_url: str) -> bool:
    """Source-level permission applies only within its scope: the organiser's own site (reliability "official"),
    a page on that site, and an image served from that site. A public URL alone is never permission."""
    return bool(
        source is not None
        and source.image_policy == "reuse_granted"
        and (source.image_policy_note or "").strip()
        and source.reliability == "official"
        and _on_domain(page_url, source.domain)
        and _on_domain(image_url, source.domain)
    )


def ingest_catalog_evidence(
    db: Session, doc: SourceDocument, parsed: ParsedDocument, match: dict, *, response: FetchResult | None = None
) -> dict:
    """Attach a curated source to an existing edition after the fetched identity and publisher agree."""
    if response is not None and response.from_cache:
        return {"skipped": "replay"}
    if doc.superseded_at:
        return {"skipped": "superseded_document"}
    comp = db.scalar(select(Competition).where(Competition.slug == match["slug"]).with_for_update())
    source = doc.source
    identity = fold(match["identity"])
    lead = f"{parsed.title or ''}\n{parsed.text[:900]}"
    fields = set(match["fields"])
    today = local_now().date()
    published = parsed.published_at or doc.published_at
    ref = published.date() if published else today
    ex = extract_all(parsed, reference=ref, institutions=_institutions(db), site_name=parsed.site_name)
    # A curated link may still mention last year's competition on a page now dedicated to the next edition.
    candidate = editions.identity(ex)
    reviewed_pdf = match.get("kind") == "reviewed_pdf"
    if reviewed_pdf:
        # The reviewed bytes, year, publisher and title bind an FAQ to its edition. A changed PDF must wait.
        if not supplements.verify(doc, comp, match, parsed, response):
            _review(db, "low_confidence", doc, "Cần kiểm tra lại tài liệu thể lệ", {"reason": "pdf_changed"})
            if not doc.competition_id:
                doc.state = "needs_review"
            return {"state": doc.state, "reason": "pdf_changed"}
        candidate["title"] = comp.title
        ex = supplements.read(parsed.text, parsed.url)
        if "target_participants" in fields and comp.eligibility_edited:
            fields.remove("target_participants")
            _review(db, "low_confidence", doc, "Cần đối chiếu điều kiện đã duyệt", {"reason": "edited_eligibility"})
        if not fields <= ex.fields.keys():
            _review(db, "low_confidence", doc, "Chưa xác minh đủ thông tin trong tài liệu", {"reason": "pdf_fields"})
            if not doc.competition_id:
                doc.state = "needs_review"
            return {"state": doc.state, "reason": "pdf_fields"}
    # Supplement titles like "FAQs" describe the page rather than the contest. The unchanged
    # reviewed title and exact identity phrase together supply the name, never override a changed one.
    prior_title = (doc.extraction or {}).get("fields", {}).get("title", {}).get("value")
    if (
        comp
        and doc.competition_id == comp.id
        and (doc.extraction or {}).get("catalog_match") == match
        and prior_title
        and prior_title == candidate["title"]
        and identity in fold(lead)
    ):
        candidate["title"] = comp.title
    mismatch = comp and check_edition(comp, **candidate, is_update=True).decision != "existing"
    if (
        not comp
        or mismatch
        or doc.match_method == "reused_url:review"
        or doc.competition_id not in (None, comp.id)
        or not source
        or source.key != match["source"]
        or source.reliability != "official"
        or not _on_domain(response.final_url if response else parsed.url, source.domain)
        or len(identity) < 8
        or identity not in fold(lead)
        or not fields
        or not fields <= FIELD_NAMES - {"title", "categories", "disciplines"}
    ):
        if doc.competition_id:
            doc = editions.replace_document(db, doc, parsed)
        editions.record_fetch(doc, parsed, response)
        doc.extraction = ex.as_json()
        doc.state = "needs_review"
        _review(db, "duplicate_candidate", doc, "Nguồn bổ sung cần xác minh ấn bản", {"target_slug": match["slug"]})
        return {"state": doc.state, "reason": "catalog_identity_not_confirmed"}

    editions.record_fetch(doc, parsed, response)
    if match.get("verified_excerpt"):
        doc.title, doc.language = parsed.title, parsed.language
    doc.published_at = published
    if match.get("kind") == "final_report":
        date_claim = actual_final(parsed, min(ref, today))
        if not date_claim or fields != {"event_ends_on"}:
            doc.state = "needs_review"
            _review(db, "low_confidence", doc, "Chưa xác minh ngày chung kết đã diễn ra", {"target_slug": comp.slug})
            return {"state": doc.state, "reason": "no_unambiguous_actual_final"}
        ex = Extraction(fields={"event_ends_on": date_claim})
        doc.classification = "competition_update"
    else:
        if parsed.kind == "html":
            ex.set("official_url", parsed.url, parsed.title, 0.95)
        doc.classification = "competition"

    # A supplemental source may cover only a subset of fields. Absence on it carries no negative evidence.
    result = reconcile(db, comp, doc, ex, reliability="official", is_update_doc=False, fields=fields & ex.fields.keys())
    audience = ex.fields.get("target_participants")
    if (
        "target_participants" in fields
        and audience
        and comp.target_participants == audience.value
        and ex.eligibility
        and not comp.eligibility_edited
        and (not comp.eligibility_rules or (reviewed_pdf and "target_participants" in result.accepted))
    ):
        replace_eligibility(db, comp, ex.eligibility)
    if ex.rounds and not comp.rounds and not comp.rounds_edited and match.get("milestones"):
        comp.rounds.extend(
            CompetitionRound(
                position=i,
                kind=r.get("kind", "round"),
                name=r["name"],
                starts_on=r["starts_on"],
                ends_on=r["ends_on"],
                mode=r["mode"],
                instructions=r.get("instructions"),
                resource_url=r.get("resource_url"),
            )
            for i, r in enumerate(ex.rounds[:8])
        )
    doc.extraction = {**ex.as_json(), "catalog_match": match}
    doc.competition_id, doc.state = comp.id, "resolved"
    doc.match_score, doc.match_method = None, "reviewed_catalog:existing"
    if response is not None and not response.from_cache:
        comp.last_checked_at = doc.fetched_at
    comp.summary = build_summary(comp)
    reason = decide_publication(comp, "official", 0, result.conflicts)
    if reason:
        _date_review(db, doc, comp)
    if reason or (get_settings().notify_changes_hold and comp.publication_state in ("published", "disputed")):
        db.flush()
        significant = [str(ch.id) for ch in result.changes if ch.is_significant]
        if significant:
            jobs.hold_changes(db, {"change_ids": significant})
    refresh_search(db, comp)
    return {
        "state": doc.state,
        "competition_id": str(comp.id),
        "decision": "existing",
        "accepted": result.accepted,
        "conflicts": result.conflicts,
        "changes": [c.kind for c in result.changes],
        "publication": comp.publication_state,
        **({"reason": reason} if reason else {}),
    }


def _semantic_calls_today(db: Session, today: date) -> int:
    n = db.scalar(
        text(
            "SELECT coalesce(sum((reading->>'calls')::int), 0) FROM source_documents "
            "CROSS JOIN LATERAL (VALUES (extraction->'semantic'), (extraction->'details'->'semantic')) r(reading) "
            "WHERE reading->>'read_on' = :d"
        ),
        {"d": today.isoformat()},
    )
    return int(n or 0)


def semantic_reading(
    db: Session,
    doc: SourceDocument,
    parsed: ParsedDocument,
    ref: date,
    ex: Extraction,
    institutions: list,
    previous: dict | None,
    *,
    allow_call: bool = False,
    descriptions_only: bool = False,
) -> dict | None:
    """Merge an evidence-checked LLM reading of the page into `ex` (see ingestion/semantic.py) and return the record
    kept on the document. The reading of an unchanged page is reused, never paid for twice; with no provider, over
    the daily budget or on provider failure the rules extraction stands alone and the record says why."""
    settings = get_settings()
    content = doc.content_hash
    if not content or descriptions_only:
        content = hashlib.sha256(parsed.text.encode()).digest()
    key = f"{semantic.VERSION}:{content.hex()}"
    today = local_now().date()
    prev = (previous or {}).get("semantic") or {}
    can_call = allow_call and settings.semantic_reading == "on" and not settings.notify_changes_hold
    if descriptions_only and prev.get("key") != key and not can_call:
        return prev or None
    if prev.get("result") and (prev.get("key") == key or not can_call):
        # The model's answer is kept; the current validator is re-run on it, so a stricter or corrected check applies
        # to pages read earlier without asking the model again.
        stored = semantic.Semantic.from_json(prev["result"])
        if stored.raw:
            _, links = semantic.page_input(parsed, ref)
            raw = dict(stored.raw)
            if stored.overview:
                raw["overview"] = stored.overview  # may have been repaired after the first response
            sem = semantic.validate(raw, parsed, links, ref)
            sem.raw, sem.usage = stored.raw, stored.usage
        elif prev.get("key") == key:
            sem = stored
        else:
            return prev
        if prev.get("key") != key:
            # Dynamic HTML often changes without changing facts. Require the same quotes and
            # destinations on the new page. Never transplant an old link index onto a different URL.
            for area in (
                "registration",
                "milestones",
                "audiences",
                "exclusions",
                "team_rules",
                "prize_tiers",
                "deliverables",
                "judging_criteria",
            ):
                if getattr(sem, area) != getattr(stored, area):
                    setattr(sem, area, [])
            if sem.overview_points != stored.overview_points:
                sem.overview = None
            semantic.apply(sem, ex, institutions)
            return {**prev, "revalidated_on": key}
        record = {**prev, "reused": True, "result": sem.as_json()}
    else:
        if not can_call:
            return prev or None
        if _semantic_calls_today(db, today) + 2 > settings.semantic_daily_calls:
            return {"key": key, "skipped": "daily_budget"}
        provider = providers.build(settings, "primary")
        if provider is None:
            return {"key": key, "skipped": "not_configured"}
        provider.timeout_s = max(provider.timeout_s, settings.semantic_timeout_s)
        try:
            sem = semantic.read(provider, parsed, ref)
        except providers.ProviderError as exc:
            log.warning("semantic reading failed for %s: %s", doc.id, exc.kind)
            return {
                "key": key,
                "read_on": today.isoformat(),
                "read_at": utcnow().isoformat(timespec="seconds"),
                "calls": 1,
                "error": exc.kind,
            }
        record = {
            "key": key,
            "read_on": today.isoformat(),
            "calls": sem.usage.get("calls", 1),
            "provider": provider.name,
            "model": provider.model,
            "usage": sem.usage,
            "result": sem.as_json(),
        }
    if descriptions_only:
        from conexus.ingestion.details import add_reading

        add_reading(ex, sem)
    else:
        semantic.apply(sem, ex, institutions)
    return record


def process_document(
    db: Session,
    doc_id: uuid.UUID,
    f: Fetcher | None = None,
    force: dict | None = None,
    reprocess: bool = False,
    catalog_match: dict | None = None,
    fresh: bool = False,
    enrich: bool = False,
    expected_competition_id: uuid.UUID | None = None,
) -> dict:
    doc = db.get(SourceDocument, doc_id, with_for_update=True, populate_existing=True)
    if doc is None:
        raise jobs.PermanentError("document not found")
    if doc.superseded_at:
        return {"skipped": "superseded_document"}
    if doc.match_method == "reused_url:review" and not force:
        return {"skipped": "awaiting_edition_review"}
    previous_match = (doc.extraction or {}).get("catalog_match")
    if (previous_match or {}).get("kind") == "details":
        return {"skipped": "scoped_details"}
    catalog_match = catalog_match or previous_match
    pdf = (catalog_match or {}).get("kind") == "reviewed_pdf"
    if pdf and (
        not doc.source
        or doc.source.status != "active"
        or doc.source.permission in ("prohibited", "unverified")
        or doc.submitted_by
        or not supplements.reviewed(doc.url, catalog_match)
    ):
        raise jobs.PermanentError("unreviewed PDF or inactive source")
    if catalog_match and (excerpt := catalog_match.get("verified_excerpt")):
        if catalog_match.get("kind") != "final_report" or len(excerpt) > 280:
            raise jobs.PermanentError("manual evidence must be a short final report excerpt")
        if previous_match == catalog_match and doc.state == "resolved" and not reprocess:
            return {"state": doc.state, "unchanged": True, "input": "reviewed_excerpt"}
        parsed = parse_plain_text(excerpt, doc.url, catalog_match["verified_title"])
        out = ingest_catalog_evidence(db, doc, parsed, catalog_match)
        db.commit()
        return {**out, "input": "reviewed_excerpt"}
    if doc.url.startswith("submission:") or (force and doc.text):
        if not doc.text:
            raise jobs.PermanentError("text submission has no text")
        out = ingest_parsed(db, doc, parse_plain_text(doc.text, doc.url, doc.title), force=force)
        db.commit()
        return out
    f = f or fetcher()
    if getattr(f, "replay_dir", None) is not None:
        return {"skipped": "replay"}
    delay = doc.source.crawl_delay_s if doc.source else 2.0
    try:
        with (
            policy.registry(
                db, manual=bool(doc.submitted_by or (doc.source and doc.source.permission == "manual_only"))
            ),
            policy.same_origin(policy.hostname(doc.url)) if pdf else nullcontext(),
        ):
            res = f.get(doc.url, delay=delay, use_cache=not (catalog_match or fresh))
    except BlockedByPolicy as exc:
        if not doc.competition_id:
            doc.state = "failed"
        doc.error, doc.http_status = str(exc), exc.status
        db.commit()
        raise jobs.PermanentError(str(exc)) from exc
    except FetchError as exc:
        doc.error, doc.http_status = str(exc), exc.status
        if exc.permanent and not doc.competition_id:
            doc.state = "failed"
        db.commit()
        raise (jobs.PermanentError if exc.permanent else jobs.RetryableError)(str(exc)) from exc

    if res.from_cache:
        return {"skipped": "replay"}
    digest = hashlib.sha256(res.body).digest()
    if (
        not force
        and not reprocess
        and doc.content_hash == digest
        and doc.state in ("resolved", "skipped", "needs_review")
        and (not catalog_match or catalog_match == previous_match)
    ):
        doc.fetched_at, doc.http_status, doc.content_type = utcnow(), res.status, res.content_type[:120]
        doc.final_url, doc.error = res.final_url, None
        out = {"state": doc.state, "unchanged": True}
        if doc.competition_id:
            comp = db.get(Competition, doc.competition_id, with_for_update=True)
            if comp:
                comp.last_checked_at = utcnow()
                if comp.publication_state in ("published", "disputed") and (reason := _hold_invalid_dates(comp)):
                    _date_review(db, doc, comp)
                    out.update(reason=reason, publication=comp.publication_state)
        db.commit()
        return out
    try:
        parsed = parse(res)
    except ValueError as exc:
        if not doc.competition_id:
            doc.state, doc.error = "failed", str(exc)
        db.commit()
        raise jobs.PermanentError(str(exc)) from exc
    out = (
        ingest_catalog_evidence(db, doc, parsed, catalog_match, response=res)
        if catalog_match
        else ingest_parsed(
            db, doc, parsed, force=force, expected_competition_id=expected_competition_id, response=res, enrich=enrich
        )
    )
    db.commit()
    return out


def _review(db: Session, kind: str, doc: SourceDocument, summary: str, payload: dict) -> None:
    key = f"{kind}:{doc.id}"
    if payload.get("reason") == "previous_evidence_unconfirmed":
        key += ":evidence"
    elif payload.get("reason") == "registration_evidence":
        key += ":registration_evidence"
        if db.scalar(select(ReviewItem.id).where(ReviewItem.dedupe_key == key)):
            return
    elif payload.get("reason") == "date_order":
        key += f":date_order:{payload['competition_id']}"
    item = db.scalar(select(ReviewItem).where(ReviewItem.dedupe_key == key))
    if item is None:
        db.add(
            ReviewItem(
                kind=kind,
                document_id=doc.id,
                dedupe_key=key,
                competition_id=uuid.UUID(payload["competition_id"]) if payload.get("reason") == "date_order" else None,
                summary=summary[:400],
                payload={**payload, "url": doc.url},
            )
        )
    else:
        item.payload, item.summary, item.status = {**payload, "url": doc.url}, summary[:400], "open"


# ----------------------------------------------------------------------------------------------- job handlers
@jobs.handler("source.sync")
def _job_sync_source(db: Session, payload: dict) -> dict:
    source = db.get(Source, uuid.UUID(payload["source_id"]))
    if source is None:
        raise jobs.PermanentError("source not found")
    return sync_source(db, source)


@jobs.handler("document.process")
def _job_process_document(db: Session, payload: dict) -> dict:
    return process_document(
        db,
        uuid.UUID(payload["document_id"]),
        force=payload.get("force"),
        reprocess=bool(payload.get("reprocess")),
        catalog_match=payload.get("catalog_match"),
        fresh=bool(payload.get("fresh")),
        enrich=payload.get("origin") == "catalog.enrich",
        expected_competition_id=uuid.UUID(payload["expected_competition_id"])
        if payload.get("expected_competition_id")
        else None,
    )


@jobs.handler("competition.reindex")
def _job_reindex(db: Session, payload: dict) -> dict:
    comp = db.get(Competition, uuid.UUID(payload["competition_id"]))
    if comp is None:
        raise jobs.PermanentError("competition not found")
    refresh_search(db, comp)
    db.commit()
    return {"ok": True}


def release_issue(comp: Competition, change: CompetitionChange) -> str | None:
    """Check the current dossier both at approval and when a released job finally runs."""
    if comp.publication_state not in ("published", "disputed"):
        return "Cuộc thi không còn công khai."
    field = change.field_name
    if field in DATE_FIELDS:
        if _invalid_date_order(comp):
            return "Các mốc đăng ký và kết thúc đang mâu thuẫn. Cần xác minh lại trước khi gửi."
        current = current_value(comp, field)
        proposed = change.new_value
        if field == "registration_deadline" and current and isinstance(proposed, dict):
            # The extractor can give HH:MM while PostgreSQL returns HH:MM:SS.
            current = (current["date"], (current["time"] or "")[:5])
            proposed = (proposed.get("date"), (proposed.get("time") or "")[:5])
        if current != proposed:
            return "Mốc thời gian đã thay đổi từ khi ghi nhận thông báo."
    return None


@jobs.handler("notify.changes")
def _job_notify_changes(db: Session, payload: dict) -> dict:
    from conexus.models import CompetitionInterest
    from conexus.notify import notify

    if get_settings().notify_changes_hold:
        held = jobs.hold_changes(db, payload)
        db.commit()
        return {"notifications": 0, "held": held}
    sent = 0
    for cid in payload["change_ids"]:
        ch = db.get(CompetitionChange, uuid.UUID(cid), populate_existing=True)
        if ch is None or ch.notification_review in ("held", "dismissed"):
            continue
        comp = db.get(Competition, ch.competition_id, populate_existing=True)
        if comp.publication_state not in ("published", "disputed"):
            continue
        if ch.field_name in DATE_FIELDS and _invalid_date_order(comp):
            continue
        if ch.notification_review == "released" and (
            release_issue(comp, ch)
            or db.scalar(
                select(CompetitionChange.id)
                .where(
                    CompetitionChange.competition_id == comp.id,
                    CompetitionChange.field_name == ch.field_name,
                    CompetitionChange.detected_at > ch.detected_at,
                )
                .limit(1)
            )
        ):
            continue
        users = set(
            db.scalars(select(Watch.user_id).where(Watch.competition_id == comp.id, Watch.notify_changes.is_(True)))
        )
        users |= set(
            db.scalars(
                select(CompetitionInterest.user_id).where(
                    CompetitionInterest.competition_id == comp.id,
                    CompetitionInterest.status.in_(("interested", "seeking_team", "open_to_invites", "has_team")),
                )
            )
        )
        label = CHANGE_LABELS_VI.get(ch.kind, "Thông tin cuộc thi thay đổi")
        for uid in users:
            sent += notify(
                db,
                uid,
                kind="competition_change",
                title=f"{label}: {comp.title}",
                body=_change_body(ch),
                link=f"/competitions/{comp.slug}",
                dedupe_key=f"change:{ch.id}",
                data={"competition_id": str(comp.id), "kind": ch.kind},
            )
    db.commit()
    return {"notifications": sent}


CHANGE_LABELS_VI = {
    "deadline_extended": "Gia hạn đăng ký",
    "deadline_moved_earlier": "Hạn đăng ký sớm hơn",
    "venue_changed": "Đổi địa điểm",
    "mode_changed": "Đổi hình thức thi",
    "team_size_changed": "Đổi quy mô đội",
    "rules_changed": "Cập nhật thể lệ",
    "cancelled": "Cuộc thi bị hủy",
    "postponed": "Cuộc thi tạm hoãn",
    "field_updated": "Cập nhật thông tin",
}


def _fmt(v) -> str:
    if isinstance(v, dict) and "date" in v:
        d = date.fromisoformat(v["date"]).strftime("%d/%m/%Y")
        return f"{v['time'][:5]} {d}" if v.get("time") else d
    if isinstance(v, dict) and ("min" in v or "max" in v):
        return f"{v.get('min') or '?'}–{v.get('max') or '?'} người"
    return str(v)


def _change_body(ch: CompetitionChange) -> str:
    if ch.old_value is None:
        return f"Mới: {_fmt(ch.new_value)}"
    return f"{_fmt(ch.old_value)} → {_fmt(ch.new_value)}"


def source_for_url(db: Session, url: str) -> Source | None:
    """Registered source whose domain owns this URL (exact host or a subdomain), unless it is prohibited."""
    host = policy.hostname(url)
    best = None
    for src in db.scalars(select(Source).where(Source.permission != "prohibited")):
        d = src.domain.lower().removeprefix("www.")
        owns = host == d or host.endswith("." + d) or host.removeprefix("www.") == d
        if owns and (best is None or len(d) > len(best.domain)):
            best = src
    return best


def submit_url(db: Session, url: str, user_id: uuid.UUID | None) -> SourceDocument:
    with policy.registry(db, manual=True):
        policy.check(url, submitting=True)
    norm = normalize_url(url)
    doc = db.scalar(select(SourceDocument).where(SourceDocument.url == norm, SourceDocument.superseded_at.is_(None)))
    if doc is None:
        src = source_for_url(db, norm)
        doc = SourceDocument(url=norm, submitted_by=user_id, source_id=src.id if src else None)
        db.add(doc)
        db.flush()
    jobs.enqueue(db, "document.process", {"document_id": str(doc.id)}, dedupe_key=f"doc:{doc.id}", priority=20)
    return doc


def submit_text(
    db: Session, text_body: str, title: str | None, user_id: uuid.UUID, *, posted_at: str | None = None
) -> SourceDocument:
    doc = SourceDocument(
        url=f"submission:{uuid.uuid4()}" + (f"#{posted_at}" if posted_at else ""),
        title=title,
        text=text_body,
        text_retained=True,
        submitted_by=user_id,
        fetched_at=utcnow(),
    )
    db.add(doc)
    db.flush()
    jobs.enqueue(db, "document.process", {"document_id": str(doc.id)}, dedupe_key=f"doc:{doc.id}", priority=20)
    return doc
