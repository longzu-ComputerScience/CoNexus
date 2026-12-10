"""Ingestion pipeline: Discovery -> Fetch -> Parse -> Classify -> Extract -> Resolve -> Reconcile -> Validate ->
Publish -> Index. Each stage is a plain function so it can be tested in isolation; job handlers wire them up."""

from __future__ import annotations

import hashlib
import logging
import re
import uuid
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
    rebuild_requirements,
    refresh_search,
    replace_eligibility,
)
from conexus.competitions.status import local_now
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import semantic
from conexus.ingestion.adapters import list_entries
from conexus.ingestion.classify import classify
from conexus.ingestion.extract import Extraction, actual_final, extract_all, is_letterhead
from conexus.ingestion.fetch import BlockedByPolicy, Fetcher, FetchError, normalize_url
from conexus.ingestion.parse import ParsedDocument, parse, parse_plain_text
from conexus.ingestion.reconcile import reconcile
from conexus.ingestion.resolve import edition_year, resolve, series_key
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
from conexus.text import fold, slugify

log = logging.getLogger(__name__)
REFETCH_AFTER = timedelta(hours=20)
COMPETITION_LIKE = ("competition", "competition_update", "unknown")

_fetcher: Fetcher | None = None


def fetcher() -> Fetcher:
    global _fetcher
    if _fetcher is None:
        _fetcher = Fetcher()
    return _fetcher


# ----------------------------------------------------------------------------------------------- discovery
def sync_source(db: Session, source: Source, f: Fetcher | None = None) -> dict:
    f = f or fetcher()
    if source.status != "active" or source.permission in ("prohibited", "manual_only"):
        return {"skipped": f"source status={source.status} permission={source.permission}"}
    source.last_run_at = utcnow()
    try:
        entries = list_entries(f, source)
    except BlockedByPolicy as exc:
        source.status, source.last_error = "blocked", str(exc)
        source.consecutive_failures += 1
        db.commit()
        raise jobs.PermanentError(str(exc)) from exc
    except FetchError as exc:
        source.last_error = str(exc)
        source.consecutive_failures += 1
        db.commit()
        raise (jobs.PermanentError if exc.permanent else jobs.RetryableError)(str(exc)) from exc

    new = queued = prefiltered = 0
    for e in entries:
        doc = db.scalar(select(SourceDocument).where(SourceDocument.url == e.url))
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
        if jobs.enqueue(db, "document.process", {"document_id": str(doc.id)}, dedupe_key=f"doc:{doc.id}", priority=50):
            queued += 1
    source.last_success_at = utcnow()
    source.last_error = None
    source.consecutive_failures = 0
    source.total_documents = (source.total_documents or 0) + new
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


def _date_or_none(v) -> date | None:
    return date.fromisoformat(v) if isinstance(v, str) else None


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


def decide_publication(
    comp: Competition, reliability: str, cls_score: float, conflicts: list[str], *, link_from_reading: bool = False
) -> None:
    """`link_from_reading`: the registration link was found only by the LLM reading; it is shown, but the decision to
    publish without a moderator stays on what the rules extraction established, as evaluated."""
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


def ingest_parsed(
    db: Session,
    doc: SourceDocument,
    parsed: ParsedDocument,
    *,
    reference: date | None = None,
    force: dict | None = None,
    expected_competition_id: uuid.UUID | None = None,
) -> dict:
    """Classify, extract, resolve and reconcile one parsed document. Commits nothing; caller owns the session.

    `force` carries a moderator decision: {"competition_id": ...} attaches to that competition, {"new": True}
    creates a new one, {"as_competition": True} overrides a weak classification.
    """
    force = force or {}
    if doc.title and "&" in doc.title:
        import html as html_lib

        doc.title = html_lib.unescape(doc.title)
    cls = classify(parsed.title or doc.title, parsed.text)
    if force and cls.label not in ("competition", "competition_update"):
        cls.label, cls.score = "competition", max(cls.score, 6.0)
        cls.reasons = [*cls.reasons, "moderator_override"]
    doc.classification, doc.classification_score, doc.classification_reasons = cls.label, cls.score, cls.reasons
    if cls.label not in COMPETITION_LIKE:
        doc.state = "skipped"
        return {"state": "skipped", "classification": cls.label}

    published = doc.published_at or parsed.published_at
    doc.published_at = published
    ref = reference or (published.astimezone(UTC).date() if published else local_now().date())
    source = doc.source
    institutions = _institutions(db)
    ex: Extraction = extract_all(parsed, reference=ref, institutions=institutions, site_name=parsed.site_name)
    previous_extraction = doc.extraction
    reading = semantic_reading(db, doc, parsed, ref, ex, institutions, previous_extraction)
    doc.extraction = {**ex.as_json(), **({"semantic": reading} if reading else {})}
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
    deadline_date = _date_or_none(deadline.value["date"]) if deadline else None
    event_end = _date_or_none(ex.fields["event_ends_on"].value) if "event_ends_on" in ex.fields else None
    reg_url = ex.fields["registration_url"].value if "registration_url" in ex.fields else None
    organizer = ex.fields["organizer_name"].value if "organizer_name" in ex.fields else None
    is_update = cls.label == "competition_update"
    if force.get("competition_id"):
        from conexus.ingestion.resolve import Resolution

        res = Resolution("existing", uuid.UUID(str(force["competition_id"])), 1.0, "moderator", [])
    elif force.get("new"):
        from conexus.ingestion.resolve import Resolution

        res = Resolution("new", None, 0.0, "moderator", [])
    else:
        res = resolve(
            db,
            doc=doc,
            title=title_item.value,
            organizer=organizer,
            deadline=deadline_date,
            event_end=event_end,
            reg_url=reg_url,
            is_update=is_update,
        )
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
            },
        )
        return {"state": "needs_review", "reason": "possible_duplicate", "score": res.score}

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
    if comp.official_url is None and reliability in ("official", "semi_official"):
        comp.official_url = doc.url
    result = reconcile(db, comp, doc, ex, reliability=reliability, is_update_doc=is_update)
    if title_item.value != comp.title and title_item.value not in (comp.aliases or []):
        comp.aliases = [*(comp.aliases or []), title_item.value][:10]
    before = (comp.image_url, comp.image_rights)
    if not parsed.image_url and comp.image_rights == "source_preview" and comp.image_source_url == doc.url:
        # The page no longer publishes a preview image (removed, or it now opts out of image previews).
        posters.withdraw_preview(db, comp, remember=False)
    note_image_candidate(comp, parsed.image_url, doc.url, reliability, source=source)
    if (comp.image_url, comp.image_rights) != before:
        posters.schedule(db, comp)  # copies, or the preview check, for the new image; old copies dropped
    earlier_rules = (previous_extraction or {}).get("eligibility", [])
    current_rules = [
        {"kind": r.kind, "params": r.params, "raw_text": r.raw_text, "origin": r.origin} for r in comp.eligibility_rules
    ]
    # A corrected reading may replace the same source's old machine-generated conditions.
    if (
        not comp.eligibility_edited
        and ex.eligibility
        and comp.target_participants
        == (ex.fields["target_participants"].value if "target_participants" in ex.fields else None)
        and (not current_rules or current_rules == earlier_rules or reliability in ("official", "semi_official"))
    ):
        replace_eligibility(db, comp, ex.eligibility)
    if ex.rounds and not comp.rounds_edited and (not comp.rounds or reliability in ("official", "semi_official")):
        comp.rounds.clear()
        db.flush()
        for i, r in enumerate(ex.rounds[:8]):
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
    comp.last_checked_at = utcnow()
    if comp.edition_year is None:
        comp.edition_year = edition_year(comp.title, comp.registration_deadline_on, comp.event_ends_on)
    decide_publication(
        comp,
        reliability,
        cls.score,
        result.conflicts,
        link_from_reading="registration_from_reading_only" in ex.notes,
    )
    doc.state, doc.competition_id = "resolved", comp.id
    doc.match_score, doc.match_method = res.score, f"{res.method}:{res.decision}"
    db.flush()
    refresh_search(db, comp)
    significant = [c for c in result.changes if c.is_significant]
    if significant and comp.publication_state in ("published", "disputed"):
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(c.id) for c in significant]})
    return {
        "state": "resolved",
        "competition_id": str(comp.id),
        "decision": res.decision,
        "accepted": result.accepted,
        "conflicts": result.conflicts,
        "changes": [c.kind for c in result.changes],
        "publication": comp.publication_state,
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


def ingest_catalog_evidence(db: Session, doc: SourceDocument, parsed: ParsedDocument, match: dict) -> dict:
    """Attach a curated source to an existing edition after the fetched identity and publisher agree."""
    comp = db.scalar(select(Competition).where(Competition.slug == match["slug"]).with_for_update())
    source = doc.source
    identity = fold(match["identity"])
    lead = f"{parsed.title or ''}\n{parsed.text[:900]}"
    fields = set(match["fields"])
    if (
        not comp
        or doc.competition_id not in (None, comp.id)
        or not source
        or source.key != match["source"]
        or source.reliability != "official"
        or not _on_domain(doc.final_url or parsed.url, source.domain)
        or len(identity) < 8
        or identity not in fold(lead)
        or not fields
        or not fields <= FIELD_NAMES - {"title", "categories", "disciplines"}
    ):
        doc.state = "needs_review"
        _review(db, "duplicate_candidate", doc, "Nguồn bổ sung cần xác minh ấn bản", {"target_slug": match["slug"]})
        return {"state": doc.state, "reason": "catalog_identity_not_confirmed"}

    today = local_now().date()
    doc.published_at = parsed.published_at or doc.published_at
    ref = doc.published_at.date() if doc.published_at else today
    if match.get("kind") == "final_report":
        date_claim = actual_final(parsed, min(ref, today))
        if not date_claim or fields != {"event_ends_on"}:
            doc.state = "needs_review"
            _review(db, "low_confidence", doc, "Chưa xác minh ngày chung kết đã diễn ra", {"target_slug": comp.slug})
            return {"state": doc.state, "reason": "no_unambiguous_actual_final"}
        ex = Extraction(fields={"event_ends_on": date_claim})
        doc.classification = "competition_update"
    else:
        ex = extract_all(parsed, reference=ref, institutions=_institutions(db), site_name=parsed.site_name)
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
        and not comp.eligibility_rules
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
    comp.last_checked_at, comp.summary = utcnow(), build_summary(comp)
    decide_publication(comp, "official", 0, result.conflicts)
    refresh_search(db, comp)
    return {
        "state": doc.state,
        "competition_id": str(comp.id),
        "decision": "existing",
        "accepted": result.accepted,
        "conflicts": result.conflicts,
        "changes": [c.kind for c in result.changes],
        "publication": comp.publication_state,
    }


def _semantic_calls_today(db: Session, today: date) -> int:
    n = db.scalar(
        text(
            "SELECT coalesce(sum((extraction->'semantic'->>'calls')::int), 0) FROM source_documents "
            "WHERE extraction->'semantic'->>'read_on' = :d"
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
) -> dict | None:
    """Merge an evidence-checked LLM reading of the page into `ex` (see ingestion/semantic.py) and return the record
    kept on the document. The reading of an unchanged page is reused, never paid for twice; with no provider, over
    the daily budget or on provider failure the rules extraction stands alone and the record says why."""
    settings = get_settings()
    if settings.semantic_reading != "on":
        return None
    content = doc.content_hash or hashlib.sha256(parsed.text.encode()).digest()
    key = f"{semantic.VERSION}:{content.hex()}"
    today = local_now().date()
    prev = (previous or {}).get("semantic") or {}
    if prev.get("key") == key and prev.get("result"):
        # The model's answer is kept; the current validator is re-run on it, so a stricter or corrected check applies
        # to pages read earlier without asking the model again.
        stored = semantic.Semantic.from_json(prev["result"])
        if stored.raw:
            _, links = semantic.page_input(parsed, ref)
            sem = semantic.validate(stored.raw, parsed, links, ref)
            sem.raw, sem.usage = stored.raw, stored.usage
        else:
            sem = stored
        record = {**prev, "reused": True, "result": sem.as_json()}
    else:
        if _semantic_calls_today(db, today) >= settings.semantic_daily_calls:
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
    expected_competition_id: uuid.UUID | None = None,
) -> dict:
    doc = db.get(SourceDocument, doc_id)
    if doc is None:
        raise jobs.PermanentError("document not found")
    previous_match = (doc.extraction or {}).get("catalog_match")
    catalog_match = catalog_match or previous_match
    if catalog_match and (excerpt := catalog_match.get("verified_excerpt")):
        if catalog_match.get("kind") != "final_report" or len(excerpt) > 280:
            raise jobs.PermanentError("manual evidence must be a short final report excerpt")
        if previous_match == catalog_match and doc.state == "resolved" and not reprocess:
            return {"state": doc.state, "unchanged": True, "input": "reviewed_excerpt"}
        parsed = parse_plain_text(excerpt, doc.url, catalog_match["verified_title"])
        doc.title, doc.language = parsed.title, parsed.language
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
    delay = doc.source.crawl_delay_s if doc.source else 2.0
    try:
        res = f.get(doc.url, delay=delay, use_cache=not (catalog_match or fresh))
    except BlockedByPolicy as exc:
        doc.state, doc.error = "failed", str(exc)
        db.commit()
        raise jobs.PermanentError(str(exc)) from exc
    except FetchError as exc:
        doc.error, doc.http_status = str(exc), exc.status
        if exc.permanent:
            doc.state = "failed"
        db.commit()
        raise (jobs.PermanentError if exc.permanent else jobs.RetryableError)(str(exc)) from exc

    digest = hashlib.sha256(res.body).digest()
    doc.fetched_at, doc.http_status, doc.content_type = utcnow(), res.status, res.content_type[:120]
    doc.final_url = res.final_url
    if (
        not force
        and not reprocess
        and doc.content_hash == digest
        and doc.state in ("resolved", "skipped", "needs_review")
        and (not catalog_match or catalog_match == previous_match)
    ):
        if doc.competition_id:
            comp = db.get(Competition, doc.competition_id)
            if comp:
                comp.last_checked_at = utcnow()
        db.commit()
        return {"state": doc.state, "unchanged": True}
    if doc.content_hash is not None:
        doc.changed_at = utcnow()
    doc.content_hash = digest
    try:
        parsed = parse(res)
    except ValueError as exc:
        doc.state, doc.error = "failed", str(exc)
        db.commit()
        raise jobs.PermanentError(str(exc)) from exc
    if not doc.title and parsed.title:
        doc.title = parsed.title[:500]
    retain = bool(doc.source and doc.source.store_full_text)
    doc.text, doc.text_retained = (parsed.text if retain else None), retain
    doc.language = parsed.language
    doc.error = None
    out = (
        ingest_catalog_evidence(db, doc, parsed, catalog_match)
        if catalog_match
        else ingest_parsed(db, doc, parsed, force=force, expected_competition_id=expected_competition_id)
    )
    db.commit()
    return out


def _review(db: Session, kind: str, doc: SourceDocument, summary: str, payload: dict) -> None:
    key = f"{kind}:{doc.id}"
    item = db.scalar(select(ReviewItem).where(ReviewItem.dedupe_key == key))
    if item is None:
        db.add(
            ReviewItem(
                kind=kind,
                document_id=doc.id,
                dedupe_key=key,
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


@jobs.handler("notify.changes")
def _job_notify_changes(db: Session, payload: dict) -> dict:
    from conexus.models import CompetitionInterest
    from conexus.notify import notify

    sent = 0
    for cid in payload["change_ids"]:
        ch = db.get(CompetitionChange, uuid.UUID(cid))
        if ch is None:
            continue
        comp = db.get(Competition, ch.competition_id)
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
    from urllib.parse import urlsplit

    host = (urlsplit(url).hostname or "").lower()
    best = None
    for src in db.scalars(select(Source).where(Source.permission != "prohibited")):
        d = src.domain.lower().removeprefix("www.")
        owns = host == d or host.endswith("." + d) or host.removeprefix("www.") == d
        if owns and (best is None or len(d) > len(best.domain)):
            best = src
    return best


def submit_url(db: Session, url: str, user_id: uuid.UUID | None) -> SourceDocument:
    norm = normalize_url(url)
    doc = db.scalar(select(SourceDocument).where(SourceDocument.url == norm))
    if doc is None:
        src = source_for_url(db, norm)
        doc = SourceDocument(url=norm, submitted_by=user_id, source_id=src.id if src else None)
        db.add(doc)
        db.flush()
    jobs.enqueue(db, "document.process", {"document_id": str(doc.id)}, dedupe_key=f"doc:{doc.id}", priority=20)
    return doc


def submit_text(db: Session, text_body: str, title: str | None, user_id: uuid.UUID) -> SourceDocument:
    doc = SourceDocument(
        url=f"submission:{uuid.uuid4()}",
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
