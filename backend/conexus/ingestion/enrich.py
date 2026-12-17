"""Catalog enrichment: find live competitions whose dossier has gaps and re-read their official documents.

One path for the existing catalog and for anything ingested later. Nothing here writes competition fields: the job
only decides which documents to send back through `document.process`, where the page is fetched (robots.txt and the
source's crawl delay apply), its identity is resolved against the catalog, the evidence-checked reading is merged,
and `reconcile` keeps organizer and moderator values. What it decides is returned and stored on the job row.

Bounds: a per-run document limit, the reader's daily call budget (settings.semantic_daily_calls), a per-document
cooldown, and one queued job per document and reader version (dedupe key), so a re-run is idempotent.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from conexus import jobs
from conexus.competitions.status import local_now
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import semantic
from conexus.ingestion.fetch import normalize_url
from conexus.models import Competition, SourceDocument

LIVE_STATES = ("published", "disputed", "review")
TRUSTED = ("official", "semi_official")
COOLDOWN = timedelta(days=7)  # after an empty reading of the same page
RETRY_AFTER_ERROR = timedelta(hours=2)  # after a provider failure (unavailable, timeout, rate limit)
REFETCH_AFTER = timedelta(days=3)  # older fetched copies are fetched again rather than reused


def gaps(c: Competition) -> list[str]:
    """Facts a student needs that the dossier does not have yet."""
    out = []
    if not c.overview:
        out.append("overview")
    if not c.eligibility_rules:
        out.append("eligibility")
    if not c.rounds:
        out.append("rounds")
    if not (c.registration_url or c.entry_forms):
        out.append("registration")
    if c.registration_deadline_on is None:
        out.append("deadline")
    if not (c.prize_breakdown or c.prize_text):
        out.append("prizes")
    if not c.image_cached_at:
        out.append("poster")
    if c.team_min is None and c.team_max is None:
        out.append("team_size")
    if c.participation_mode in (None, "unknown"):
        out.append("participation_mode")
    if not c.organizer_name:
        out.append("organizer")
    if not c.categories:
        out.append("categories")
    if not c.deliverables:
        out.append("deliverables")
    if not c.judging_criteria:
        out.append("judging_criteria")
    if not c.rules_url:
        out.append("rules_url")
    return out


@dataclass
class Plan:
    today: date
    budget_left: int
    queued: list[dict] = field(default_factory=list)
    skipped: list[dict] = field(default_factory=list)
    discovered: list[dict] = field(default_factory=list)

    def as_json(self) -> dict:
        return {
            "today": self.today.isoformat(),
            "budget_left": self.budget_left,
            "queued": self.queued,
            "skipped": self.skipped,
            "discovered": self.discovered,
        }


def _live(c: Competition, today: date) -> bool:
    end = c.event_ends_on or c.registration_deadline_on
    if end is None:
        # No date known: an edition from an earlier year is history, not a gap to fill.
        return c.publication_state in LIVE_STATES and (c.edition_year is None or c.edition_year >= today.year)
    return c.publication_state in LIVE_STATES and end >= today


def _read_state(doc: SourceDocument, now: datetime) -> str | None:
    """Why this document needs no new reading, or None when it does."""
    rec = (doc.extraction or {}).get("semantic") or {}
    if (doc.extraction or {}).get("catalog_match"):
        return "reviewed_supplement"  # scoped evidence for chosen fields; its reading is not widened here
    if not rec.get("key", "").startswith(f"{semantic.VERSION}:"):
        return None
    if rec.get("result"):
        if doc.content_hash and rec["key"] != f"{semantic.VERSION}:{doc.content_hash.hex()}":
            return None
        return "read_current_version"
    if rec.get("error"):
        at = datetime.fromisoformat(rec["read_at"]) if rec.get("read_at") else None
        return f"retry_later:{rec['error']}" if at and now - at < RETRY_AFTER_ERROR else None
    read_on = rec.get("read_on")
    if read_on and now.date() - date.fromisoformat(read_on) < COOLDOWN:
        return f"cooldown:{rec.get('error') or rec.get('skipped') or 'empty'}"
    return None


def _official_links(c: Competition, known: set[str]) -> list[str]:
    urls = [c.official_url, c.rules_url, c.registration_url, *[f.get("url") for f in c.entry_forms or []]]
    out = []
    for u in urls:
        if not u or not u.startswith("https://"):
            continue
        n = normalize_url(u)
        if n not in known and n not in out and "docs.google.com/forms" not in n and "forms.gle" not in n:
            out.append(n)
    return out


def plan(db: Session, *, limit: int = 10, discover: bool = True) -> Plan:
    from conexus.ingestion.pipeline import _semantic_calls_today, source_for_url

    settings = get_settings()
    now = utcnow()
    today = local_now().date()
    budget = max(0, settings.semantic_daily_calls - _semantic_calls_today(db, today))
    p = Plan(today, budget)
    if settings.semantic_reading != "on" or settings.notify_changes_hold:
        p.skipped.append({"reason": "semantic_reading_off"})
        return p
    comps = db.scalars(
        select(Competition)
        .where(Competition.publication_state.in_(LIVE_STATES))
        .options(selectinload(Competition.eligibility_rules), selectinload(Competition.rounds))
        .order_by(Competition.registration_deadline_on.asc().nulls_last(), Competition.slug)
    ).all()
    # Readings cost up to two calls each (one repair); never plan more than the budget can pay for.
    room = min(max(limit, 0), budget // 2)
    for c in comps:
        if not _live(c, today):
            continue
        missing = gaps(c)
        # A missing poster or a field outside the semantic schema cannot justify a model call.
        if not set(missing).intersection({"overview", "eligibility", "rounds", "registration", "deadline", "prizes"}):
            continue
        docs = db.scalars(
            select(SourceDocument)
            .where(SourceDocument.superseded_at.is_(None), SourceDocument.submitted_by.is_(None))
            .where(SourceDocument.competition_id == c.id, ~SourceDocument.url.startswith("submission:"))
            .where(or_(SourceDocument.state == "resolved", SourceDocument.state == "needs_review"))
        ).all()
        trusted = [
            d
            for d in docs
            if d.source
            and d.source.reliability in TRUSTED
            and ((d.extraction or {}).get("catalog_match") or {}).get("kind") != "details"
        ]
        candidates = trusted or [d for d in docs if d.source]
        for d in candidates:
            why = _read_state(d, now)
            if why:
                p.skipped.append({"slug": c.slug, "document_id": str(d.id), "reason": why})
                continue
            if d.source.status != "active" or d.source.permission in ("prohibited", "manual_only", "unverified"):
                reason = f"permission:{d.source.permission}"
                p.skipped.append({"slug": c.slug, "document_id": str(d.id), "reason": reason})
                continue
            if len(p.queued) >= room:
                p.skipped.append({"slug": c.slug, "document_id": str(d.id), "reason": "run_limit_or_budget"})
                continue
            fresh = d.fetched_at is None or now - d.fetched_at > REFETCH_AFTER
            p.queued.append(
                {"slug": c.slug, "document_id": str(d.id), "url": d.url, "gaps": missing, "fresh_fetch": fresh}
            )
        if not discover:
            continue
        # Official pages the dossier already links to but that were never read (e.g. a rules PDF on the organiser's
        # site). Only registered official sources qualify; the page still has to resolve to this edition.
        known = {d.url for d in docs} | {d.final_url for d in docs if d.final_url}
        for url in _official_links(c, known):
            src = source_for_url(db, url)
            if (
                src is None
                or src.status != "active"
                or src.reliability != "official"
                or src.permission in ("prohibited", "manual_only", "unverified")
            ):
                continue
            if (
                db.scalar(
                    select(SourceDocument.id).where(SourceDocument.url == url, SourceDocument.superseded_at.is_(None))
                )
                is not None
            ):
                continue
            if len(p.queued) >= room:
                p.skipped.append({"slug": c.slug, "url": url, "reason": "run_limit_or_budget"})
                continue
            p.discovered.append({"slug": c.slug, "url": url, "source": src.key})
            p.queued.append(
                {
                    "slug": c.slug,
                    "url": url,
                    "gaps": missing,
                    "fresh_fetch": True,
                    "new": src.key,
                    "expected_competition_id": str(c.id),
                }
            )
    return p


def run(db: Session, *, limit: int = 10, dry_run: bool = False, discover: bool = True) -> dict:
    from conexus.ingestion.pipeline import source_for_url

    # Dry runs may inspect a larger pool. Real jobs stay under the per-run cap.
    p = plan(db, limit=limit if dry_run else min(10, limit), discover=discover)
    enqueued = 0
    if not dry_run:
        for item in p.queued:
            if "document_id" in item:
                doc_id = item["document_id"]
            else:
                src = source_for_url(db, item["url"])
                doc = SourceDocument(url=item["url"], source_id=src.id)
                db.add(doc)
                db.flush()
                doc_id = item["document_id"] = str(doc.id)
            enqueued += jobs.enqueue(
                db,
                "document.process",
                {
                    "document_id": doc_id,
                    "reprocess": True,
                    "fresh": item["fresh_fetch"],
                    "origin": "catalog.enrich",
                    **({"expected_competition_id": item["expected_competition_id"]} if "new" in item else {}),
                },
                dedupe_key=f"enrich:{doc_id}:{semantic.VERSION}",
                priority=60,
                max_attempts=2,
            )
        db.commit()
    return {**p.as_json(), "dry_run": dry_run, "enqueued": enqueued}


@jobs.handler("catalog.enrich")
def _job_enrich(db: Session, payload: dict) -> dict:
    return run(
        db,
        limit=int(payload.get("limit", 10)),
        dry_run=bool(payload.get("dry_run")),
        discover=bool(payload.get("discover", True)),
    )
