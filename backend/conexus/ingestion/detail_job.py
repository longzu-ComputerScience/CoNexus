"""Bounded additive reads for active dossiers. Same access checks at planning and execution."""

from __future__ import annotations

import hashlib
import re
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.competitions.service import build_summary, current_value, refresh_search
from conexus.competitions.status import ACTIVE_STATUSES, local_now, status_of, status_sql
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import details, editions, pipeline, policy, sections
from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import BlockedByPolicy
from conexus.ingestion.parse import parse
from conexus.ingestion.prospects import public_link
from conexus.ingestion.reconcile import reconcile
from conexus.ingestion.resolve import check_edition, series_key
from conexus.models import Competition, CompetitionRound, Job, SourceDocument
from conexus.text import fold

_ALLOWED = ("terms_allowed", "robots_allowed", "permission_granted")


def _sources():
    return {k.strip() for k in get_settings().detail_sources.split(",") if k.strip()}


def _candidates(comp, docs):
    urls = [comp.official_url, comp.rules_url, comp.registration_url]
    for doc in docs:
        urls.extend((doc.extraction or {}).get("evidence_links", [])[:5])
    return list(dict.fromkeys(s for u in urls if u and (s := public_link(u))))[:8]


def _documents(db, comp):
    return db.scalars(
        select(SourceDocument).where(
            SourceDocument.competition_id == comp.id,
            SourceDocument.superseded_at.is_(None),
            SourceDocument.state == "resolved",
            SourceDocument.submitted_by.is_(None),
        )
    ).all()


def _due(doc):
    record = (doc.extraction or {}).get("details") or {}
    sem = record.get("semantic") or {}
    transient = sem.get("error") in ("unavailable", "timeout") and not record.get("retried")
    cooldown = timedelta(minutes=2) if transient else timedelta(days=7)
    return record.get("checked", "") < (utcnow() - cooldown).isoformat()


@jobs.handler("catalog.details")
def plan(db: Session, payload: dict):
    keys = _sources()
    if get_settings().notify_changes_hold or not keys:
        return {"skipped": "disabled"}
    queued = 0
    recent = set(
        db.scalars(
            select(Job.payload["url"].astext).where(
                Job.kind == "document.details", Job.created_at >= utcnow() - timedelta(days=2)
            )
        )
    )
    for c in db.scalars(
        select(Competition)
        .where(Competition.publication_state == "published", status_sql().in_(ACTIVE_STATUSES))
        .order_by(Competition.registration_deadline_on, Competition.slug)
    ):
        if all(
            (
                c.overview,
                c.deliverables,
                c.judging_criteria,
                c.prize_breakdown,
                c.rounds,
                c.rules_url,
                c.official_url,
                c.topics,
            )
        ):
            continue
        docs = _documents(db, c)
        existing = {d.url: d for d in docs}
        for url in dict.fromkeys([*_candidates(c, docs), *existing]):
            if url in recent and url not in existing:
                continue
            doc = existing.get(url)
            src = doc.source if doc else pipeline.source_for_url(db, url)
            if not src or src.key not in keys or src.status != "active" or src.permission not in _ALLOWED:
                continue
            if not doc and src.reliability != "official":
                continue
            if doc and (
                not _due(doc)
                or (
                    "catalog_match" in (doc.extraction or {})
                    and doc.extraction["catalog_match"].get("kind") != "details"
                )
            ):
                continue
            if public_link(url) != url or policy.hostname(url) != src.domain:
                continue
            queued += jobs.enqueue(
                db,
                "document.details",
                {"slug": c.slug, "url": url},
                dedupe_key="details:" + hashlib.sha256(url.encode()).hexdigest(),
                priority=66,
                max_attempts=2,
            )
            break
        if queued >= 5:
            break
    return {"queued": queued}


def same_edition(comp, base, linked):
    candidate = editions.identity(base)
    if not candidate["title"] or check_edition(comp, **candidate, is_update=True).decision != "existing":
        return False
    if any(
        a and b and a != b
        for a, b in (
            (candidate["deadline"], comp.registration_deadline_on),
            (candidate["event_end"], comp.event_ends_on),
        )
    ):
        return False
    if linked:
        return True
    # A new document must independently identify both this series and this edition.
    common = set(series_key(candidate["title"]).split()) & set(series_key(comp.title).split())
    return len(common) >= 2 and bool(
        (candidate["deadline"] and candidate["deadline"] == comp.registration_deadline_on)
        or (candidate["event_end"] and candidate["event_end"] == comp.event_ends_on)
    )


def _rounds(comp, ex):
    if comp.rounds_edited or len(ex.rounds) > 8:
        return []
    for row in ex.rounds:
        if (comp.registration_opens_on and row["ends_on"] < comp.registration_opens_on) or (
            comp.event_ends_on and row["ends_on"] > comp.event_ends_on
        ):
            ex.notes.append("outside_edition_dates")
            return []
    # Keep all previous rows and metadata. Only extend an unambiguous, ordered prefix.
    current = sorted(comp.rounds, key=lambda r: r.position)
    if current:

        def signature(r):
            return r.kind, fold(r.name), r.starts_on, r.ends_on

        expected = [(r["kind"], fold(r["name"]), r["starts_on"], r["ends_on"]) for r in ex.rounds]
        if [signature(r) for r in current] != expected[: len(current)]:
            return []
    return ex.rounds[len(current) :]


def _official(ex, base, page):
    for key in ("topics", "prize_total_vnd", "team_size", "rules_url"):
        item = base.fields.get(key)
        if not item:
            continue
        if key == "team_size" and not re.search(
            r"\b(?:hinh thuc (?:du )?thi ca nhan|thi theo (?:nhom|doi)|individual entries only|team of)\b",
            fold(page.text),
        ):
            continue
        if key == "rules_url" and (
            not item.value.startswith("https://") or policy.hostname(item.value) != policy.hostname(page.url)
        ):
            continue
        ex.fields[key] = item
    if "prize_breakdown" in ex.fields and "prize_total_vnd" in ex.fields:
        breakdown = ex.fields["prize_breakdown"].value
        total = ex.fields["prize_total_vnd"].value
        amounts = [re.fullmatch(r"([\d.,]+)\s*(?:VND|VNĐ|đ)", t["value"], re.I) for t in breakdown["tiers"]]
        if all(amounts):
            actual = sum(
                t["count"] * int(re.sub(r"\D", "", m[1])) for t, m in zip(breakdown["tiers"], amounts, strict=True)
            )
            if actual == total:
                breakdown["total"] = f"{total:,}".replace(",", ".") + " VNĐ"
            else:
                ex.notes.append("inconsistent_prize_total")
                ex.fields.pop("prize_breakdown")
                ex.fields.pop("prize_total_vnd")
    if page.kind == "html":
        ex.set("official_url", page.url, page.title, 0.95, details.METHOD)
    elif page.kind == "pdf":
        ex.set("rules_url", page.url, page.title, 0.95, details.METHOD)


@jobs.handler("document.details")
def process(db: Session, payload: dict, *, f=None):
    if get_settings().notify_changes_hold:
        return {"skipped": "delivery_hold"}
    url = payload["url"]
    comp = db.scalar(select(Competition).where(Competition.slug == payload["slug"]))
    if not comp or comp.publication_state != "published" or status_of(comp) not in ACTIVE_STATUSES:
        return {"skipped": "not_active"}
    doc = db.scalar(
        select(SourceDocument)
        .where(SourceDocument.url == url, SourceDocument.superseded_at.is_(None))
        .with_for_update()
    )
    scope = (doc.extraction or {}).get("catalog_match") if doc else None
    if doc and (
        doc.competition_id != comp.id
        or doc.state != "resolved"
        or doc.submitted_by
        or doc.match_method == "reused_url:review"
        or (scope and scope.get("kind") != "details")
    ):
        return {"skipped": "document_scope"}
    src = doc.source if doc else pipeline.source_for_url(db, url)
    if not src or src.status != "active" or public_link(url) != url or policy.hostname(url) != src.domain:
        return {"skipped": "source_policy"}
    manual = (
        src.access_method == "manual"
        and src.permission == "manual_only"
        and payload.get("reviewed") is True
        and src.config.get("reviewed_url") == url
    )
    if not manual and (src.key not in _sources() or src.permission not in _ALLOWED):
        return {"skipped": "source_policy"}
    if manual and src.reliability != "official":
        return {"skipped": "source_policy"}
    if not doc and (src.reliability != "official" or url not in _candidates(comp, _documents(db, comp))):
        return {"skipped": "not_linked"}
    if doc and not _due(doc):
        return {"skipped": "cooldown"}
    f = f or pipeline.fetcher()
    if getattr(f, "replay_dir", None) is not None:
        return {"skipped": "replay"}
    try:
        with policy.registry(db, manual=manual), policy.same_origin(src.domain):
            res = f.get(url, delay=src.crawl_delay_s, use_cache=False)
    except BlockedByPolicy:
        return {"skipped": "blocked"}
    if res.from_cache or res.final_url != url or res.status != 200:
        return {"skipped": "unverified"}
    parsed = parse(res)
    ref = parsed.published_at.date() if parsed.published_at else local_now().date()
    base = extract_all(parsed, reference=ref, institutions=pipeline._institutions(db), site_name=parsed.site_name)
    if not same_edition(comp, base, bool(doc)):
        return {"skipped": "edition"}
    page = sections.expand(parsed, res)
    ex = details.read(page)
    if len(parsed.jsonld_events) > 1:
        return {"skipped": "multiple_events"}
    if src.reliability == "official":
        _official(ex, base, page)
    if not doc:
        doc = SourceDocument(
            url=url,
            source=src,
            competition_id=comp.id,
            state="resolved",
            classification="competition",
            match_method="details:existing",
            extraction={"catalog_match": {"kind": "details"}},
        )
        db.add(doc)
        db.flush()
    prior = doc.extraction or {}
    if prior.get("catalog_match"):
        editions.record_fetch(doc, parsed, res)
    previous = prior.get("details") or {}
    prev_read = previous.get("semantic") or {}
    retry = prev_read.get("error") in ("unavailable", "timeout") and not previous.get("retried")
    missing = [
        k for k in ("overview", "deliverables", "judging_criteria") if not getattr(comp, k) and k not in ex.fields
    ]
    context = sections.context(page)
    reading = pipeline.semantic_reading(
        db,
        doc,
        context,
        ref,
        ex,
        [],
        previous,
        allow_call=bool(
            not manual
            and missing
            and not (prior.get("semantic") or {}).get("result")
            and len(page.text) >= 200
            and context.text
        ),
        descriptions_only=True,
    )
    if retry and reading and reading is not prev_read and prev_read.get("read_on") == local_now().date().isoformat():
        reading.setdefault("read_on", prev_read["read_on"])
        reading["calls"] = reading.get("calls", 0) + prev_read.get("calls", 0)
    db.refresh(comp, with_for_update=True)
    if (
        comp.publication_state != "published"
        or status_of(comp) not in ACTIVE_STATUSES
        or not same_edition(comp, base, not bool(prior.get("catalog_match")))
    ):
        raise jobs.PermanentError("competition changed during reading")
    fields = {k for k in ex.fields if current_value(comp, k) in (None, [])}
    if comp.eligibility_edited:
        fields.discard("team_size")
    if (
        comp.prize_total_vnd
        and "prize_total_vnd" in ex.fields
        and comp.prize_total_vnd != ex.fields["prize_total_vnd"].value
    ):
        fields.discard("prize_breakdown")
        ex.notes.append("existing_prize_total_conflict")
    result = reconcile(db, comp, doc, ex, reliability=src.reliability, is_update_doc=False, fields=fields)
    rounds = _rounds(comp, ex)
    if rounds:
        for r in rounds:
            comp.rounds.append(
                CompetitionRound(
                    position=len(comp.rounds),
                    name=r["name"],
                    kind=r["kind"],
                    starts_on=r["starts_on"],
                    ends_on=r["ends_on"],
                    mode=r["mode"],
                    time_text=" ".join(filter(None, [r.get("time"), r.get("timezone")])) or None,
                )
            )
    doc.extraction = {
        **prior,
        "details": {
            **ex.as_json(),
            "checked": utcnow().isoformat(),
            "digest": hashlib.sha256(res.body).hexdigest(),
            "semantic": reading,
            "retried": retry,
            "accepted": sorted(set(previous.get("accepted", [])) | set(result.accepted)),
        },
    }
    if result.accepted or rounds:
        comp.summary = build_summary(comp)
        refresh_search(db, comp)
    return {
        "accepted": result.accepted,
        "rounds": len(rounds),
        "notes": ex.notes,
        "document_id": str(doc.id),
        "semantic": {k: v for k, v in (reading or {}).items() if k in ("usage", "error", "skipped", "reused")},
    }
