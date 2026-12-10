"""Re-read chosen fields of resolved documents after the rule that reads them was corrected.

A corrected rule otherwise reaches the catalog only when a page changes. Here a daily, model-free job finds the
accepted values that an older version of a field's rule produced, on competitions still worth showing, and sends
each such document back through extraction and `reconcile`, limited to those fields. Everything else on the page is
left to the normal processing, so a page that changed meanwhile cannot move a deadline through this path.

Organizer and moderator values stay (reconcile keeps them and opens a review item when the source now disagrees).
A new value from an unchanged page is a correction of our own reading, not news: it is logged and audited, never
notified. The stored semantic reading is applied only when it belongs to the same page bytes; no model is called.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.competitions.service import FIELD_NAMES, build_summary
from conexus.competitions.status import local_now
from conexus.db import utcnow
from conexus.ingestion import semantic
from conexus.ingestion.extract import TEAM_SIZE_METHOD, extract_all
from conexus.ingestion.fetch import BlockedByPolicy, FetchError
from conexus.ingestion.parse import parse
from conexus.ingestion.reconcile import reconcile
from conexus.models import AuditEvent, Competition, FieldValue, SourceDocument

# Field -> the method its current rule records. A field appears here when its rule changes meaning.
CURRENT_METHODS = {"team_size": TEAM_SIZE_METHOD}
LIVE_STATES = ("published", "disputed", "review")
RECENT = timedelta(days=60)  # editions that ended this long ago are history, not worth a re-read


def stale(db: Session) -> dict[uuid.UUID, set[str]]:
    """Documents whose accepted value of a listed field came from an older rule, on live or recent competitions."""
    today = local_now().date()
    out: dict[uuid.UUID, set[str]] = {}
    for name, method in CURRENT_METHODS.items():
        rows = db.execute(
            select(FieldValue.source_document_id, Competition)
            .join(Competition, Competition.id == FieldValue.competition_id)
            .where(
                FieldValue.field_name == name,
                FieldValue.state == "accepted",
                FieldValue.origin == "extracted",
                FieldValue.source_document_id.is_not(None),
                FieldValue.extraction_method != method,
                Competition.publication_state.in_(LIVE_STATES),
            )
        ).all()
        for doc_id, comp in rows:
            end = comp.event_ends_on or comp.registration_deadline_on
            if end is None or end >= today - RECENT:
                out.setdefault(doc_id, set()).add(name)
    return out


def plan(db: Session) -> dict:
    queued = 0
    work = stale(db)
    for doc_id, fields in work.items():
        queued += jobs.enqueue(
            db,
            "document.reread",
            {"document_id": str(doc_id), "fields": sorted(fields)},
            dedupe_key=f"reread:{doc_id}:{','.join(CURRENT_METHODS[f] for f in sorted(fields))}",
            priority=80,
        )
    db.commit()
    return {"documents": len(work), "queued": queued}


def reread(db: Session, doc_id: uuid.UUID, fields: set[str], f=None) -> dict:
    from conexus.ingestion.pipeline import _institutions, _reliability, fetcher, semantic_reading

    doc = db.get(SourceDocument, doc_id)
    fields = fields & FIELD_NAMES
    if doc is None or doc.state != "resolved" or doc.competition_id is None or not fields:
        return {"skipped": "not_a_resolved_document_or_no_fields"}
    comp = db.get(Competition, doc.competition_id)
    f = f or fetcher()
    try:
        res = f.get(doc.url, delay=doc.source.crawl_delay_s if doc.source else 2.0)
    except BlockedByPolicy as exc:
        raise jobs.PermanentError(str(exc)) from exc
    except FetchError as exc:
        raise (jobs.PermanentError if exc.permanent else jobs.RetryableError)(str(exc)) from exc
    digest = hashlib.sha256(res.body).digest()
    unchanged = doc.content_hash == digest
    parsed = parse(res)
    ref = doc.published_at.astimezone(UTC).date() if doc.published_at else local_now().date()
    institutions = _institutions(db)
    ex = extract_all(parsed, reference=ref, institutions=institutions, site_name=parsed.site_name)
    prev = (doc.extraction or {}).get("semantic") or {}
    if prev.get("key") == f"{semantic.VERSION}:{digest.hex()}" and prev.get("result"):
        semantic_reading(db, doc, parsed, ref, ex, institutions, doc.extraction)  # reuse only: same bytes, no call
    before = {n: _value(comp, n) for n in fields}
    result = reconcile(db, comp, doc, ex, reliability=_reliability(doc), is_update_doc=False, fields=fields)
    for ch in result.changes:
        if unchanged:
            ch.is_significant = False  # the page said the same thing; only our reading of it changed
    db.flush()
    for name in fields & CURRENT_METHODS.keys():
        # The current rule's reading of this page replaces the older rule's, also when both say the same.
        rows = db.scalars(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id,
                FieldValue.source_document_id == doc.id,
                FieldValue.field_name == name,
                FieldValue.state == "accepted",
            )
        ).all()
        if any(r.extraction_method == CURRENT_METHODS[name] for r in rows):
            for r in rows:
                if r.extraction_method != CURRENT_METHODS[name]:
                    r.state = "superseded"
    significant = [c for c in result.changes if c.is_significant]
    if significant and comp.publication_state in ("published", "disputed"):
        db.flush()
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(c.id) for c in significant]})
    comp.summary = build_summary(comp)
    changed = {n: {"from": before[n], "to": _value(comp, n)} for n in fields if before[n] != _value(comp, n)}
    db.add(
        AuditEvent(
            action="competition.reread",
            target_type="competition",
            target_id=str(comp.id),
            data={
                "document_id": str(doc.id),
                "fields": sorted(fields),
                "methods": {n: CURRENT_METHODS.get(n) for n in sorted(fields)},
                "page_unchanged": unchanged,
                "changed": changed,
                "conflicts": result.conflicts,
                "at": utcnow().isoformat(timespec="seconds"),
            },
        )
    )
    db.commit()
    return {"competition_id": str(comp.id), "changed": changed, "conflicts": result.conflicts, "unchanged": unchanged}


def _value(comp: Competition, name: str):
    from conexus.competitions.service import current_value

    return current_value(comp, name)


@jobs.handler("document.reread")
def _job_reread(db: Session, payload: dict) -> dict:
    return reread(db, uuid.UUID(payload["document_id"]), set(payload.get("fields") or []))


@jobs.handler("catalog.reread")
def _job_plan(db: Session, payload: dict) -> dict:
    return plan(db)
