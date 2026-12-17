"""Re-read chosen fields of resolved documents after the rule that reads them was corrected or added.

A changed rule otherwise reaches the catalog only when a page changes. Here a daily, model-free job finds, on
competitions still worth showing, the pages whose stored reading carries no `read_with` mark of a field's current
rule (read by an older version of it, or before it existed), and sends each such document back through extraction and
`reconcile`, limited to those fields. Everything else on the page is left to the normal processing, so a page that
changed meanwhile cannot move a deadline through this path.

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
from conexus.competitions import posters, roles
from conexus.competitions.service import FIELD_NAMES, build_summary
from conexus.competitions.status import local_now
from conexus.db import utcnow
from conexus.ingestion import editions, policy, semantic
from conexus.ingestion.extract import READ_WITH, extract_all, tidy_title
from conexus.ingestion.fetch import BlockedByPolicy, FetchError
from conexus.ingestion.parse import parse
from conexus.ingestion.prospects import evidence_links
from conexus.ingestion.reconcile import reconcile
from conexus.ingestion.resolve import check_edition
from conexus.models import AuditEvent, Competition, FieldValue, SourceDocument

# Field -> the method its current rule records. A field appears here when its rule changes meaning or is new; raising
# the method sends every page whose stored reading carries an older mark (or none) through the rule once.
CURRENT_METHODS = READ_WITH
# Fields derived from another: re-read together, or the two would disagree.
DERIVED = {"categories": {"disciplines"}}
PER_RUN = 40  # documents queued at a time; the next batch follows on its own until every page has been read
NEXT_BATCH = timedelta(minutes=10)  # room for source syncs and submissions between two batches
LIVE_STATES = ("published", "disputed", "review")
RECENT = timedelta(days=60)  # editions that ended this long ago are history, not worth a re-read


def stale(db: Session) -> dict[uuid.UUID, set[str]]:
    """Documents not yet read by the current version of a listed field's rule, on live or recent competitions."""
    today = local_now().date()
    out: dict[uuid.UUID, set[str]] = {}
    rows = db.execute(
        select(SourceDocument.id, SourceDocument.extraction["read_with"], Competition)
        .join(Competition, Competition.id == SourceDocument.competition_id)
        .where(
            SourceDocument.state == "resolved",
            SourceDocument.extraction["catalog_match"]["kind"].astext.is_distinct_from("details"),
            SourceDocument.superseded_at.is_(None),
            Competition.publication_state.in_(LIVE_STATES),
        )
    ).all()
    for doc_id, marks, comp in rows:
        old = {name for name, method in CURRENT_METHODS.items() if (marks or {}).get(name) != method}
        if old and _recent(comp, today):
            out[doc_id] = old
    return out


def _recent(comp: Competition, today) -> bool:
    end = comp.event_ends_on or comp.registration_deadline_on
    return end is None or end >= today - RECENT


def rules_version() -> str:
    """Changes whenever a rule does. The scheduler keys its run on it, so a worker started with new rules re-reads the
    catalog at once, also when the older worker had already made that day's run."""
    marks = ",".join(f"{k}={v}" for k, v in sorted(CURRENT_METHODS.items()))
    return hashlib.sha256(marks.encode()).hexdigest()[:8]


def plan(db: Session, after: str = "") -> dict:
    """Queue the next batch. `after` is the last document of the batch before: a page that cannot be read (gone,
    blocked) is passed once per pass, and never holds back the pages behind it."""
    queued = 0
    work = stale(db)
    rest = sorted((kv for kv in work.items() if str(kv[0]) > after), key=lambda kv: str(kv[0]))
    for doc_id, fields in rest[:PER_RUN]:
        queued += jobs.enqueue(
            db,
            "document.reread",
            {"document_id": str(doc_id), "fields": sorted(fields)},
            dedupe_key=f"reread:{doc_id}:{','.join(CURRENT_METHODS[f] for f in sorted(fields))}",
            priority=80,
        )
    left = len(rest) - PER_RUN
    if left > 0:
        last = str(rest[PER_RUN - 1][0])
        jobs.enqueue(
            db,
            "catalog.reread",
            {"after": last},
            dedupe_key=f"catalog.reread:after:{last}",
            run_after=utcnow() + NEXT_BATCH,
        )
    db.commit()
    return {"documents": len(work), "queued": queued, "left": max(0, left), **refresh_derived(db)}


def refresh_derived(db: Session) -> dict:
    """What the current rules derive from stored values, without reading any page again."""
    return {
        "roles_updated": refresh_roles(db),
        "titles_updated": refresh_titles(db),
        "posters_queued": posters.recheck_waiting(db),
    }


def refresh_titles(db: Session) -> int:
    """Announcement wording the current rules strip ("Cơ hội nhận ... từ cuộc thi ...") leaves titles read earlier.

    Only titles taken from a page change; the earlier wording stays as an alias, so the next visit still matches.
    """
    today, changed = local_now().date(), 0
    for comp in db.scalars(select(Competition).where(Competition.publication_state.in_(LIVE_STATES))).all():
        old = comp.title
        new = tidy_title(old)[:300]
        if new == old or not _recent(comp, today):
            continue
        rows = db.scalars(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id, FieldValue.field_name == "title", FieldValue.state == "accepted"
            )
        ).all()
        if not rows or any(r.origin != "extracted" for r in rows):
            continue
        for r in rows:
            if r.value == old:
                r.value = new
        comp.title = new
        comp.aliases = [*(comp.aliases or []), *([old] if old not in (comp.aliases or []) else [])][:10]
        db.add(
            AuditEvent(
                action="competition.title_tidied",
                target_type="competition",
                target_id=str(comp.id),
                data={"from": old, "to": new},
            )
        )
        changed += 1
    db.commit()
    return changed


def refresh_roles(db: Session) -> int:
    """Suggested roles follow the current rules (conexus/competitions/roles.py) without reading any page again."""
    today = local_now().date()
    comps = db.scalars(select(Competition).where(Competition.publication_state.in_(LIVE_STATES))).all()
    changed = sum(roles.refresh(db, c) for c in comps if _recent(c, today))
    db.commit()
    return changed


def reread(db: Session, doc_id: uuid.UUID, fields: set[str], f=None) -> dict:
    from conexus.ingestion.pipeline import (
        DATE_FIELDS,
        _date_review,
        _hold_invalid_dates,
        _institutions,
        _reliability,
        _review,
        fetcher,
        semantic_reading,
        write_rounds,
    )

    doc = db.get(SourceDocument, doc_id, with_for_update=True, populate_existing=True)
    fields = fields & (FIELD_NAMES | CURRENT_METHODS.keys())
    if doc and doc.superseded_at:
        return {"skipped": "superseded_document"}
    if doc is None or doc.state != "resolved" or doc.competition_id is None or not fields:
        return {"skipped": "not_a_resolved_document_or_no_fields"}
    if ((doc.extraction or {}).get("catalog_match") or {}).get("kind") == "details":
        return {"skipped": "scoped_details"}
    if ((doc.extraction or {}).get("catalog_match") or {}).get("verified_excerpt"):
        return {"skipped": "reviewed_excerpt"}
    if doc.source and (
        doc.source.status != "active" or doc.source.permission in ("manual_only", "prohibited", "unverified")
    ):
        return {"skipped": "source_policy"}
    comp = db.get(Competition, doc.competition_id)
    f = f or fetcher()
    try:
        with policy.registry(db):
            res = f.get(doc.url, delay=doc.source.crawl_delay_s if doc.source else 2.0)
    except BlockedByPolicy as exc:
        raise jobs.PermanentError(str(exc)) from exc
    except FetchError as exc:
        db.commit()  # persist any host cooldown before the job rolls back
        raise (jobs.PermanentError if exc.permanent else jobs.RetryableError)(str(exc)) from exc
    if res.from_cache:
        return {"skipped": "replay"}
    digest = hashlib.sha256(res.body).digest()
    unchanged = doc.content_hash == digest
    parsed = parse(res)
    ref = doc.published_at.astimezone(UTC).date() if doc.published_at else local_now().date()
    institutions = _institutions(db)
    ex = extract_all(parsed, reference=ref, institutions=institutions, site_name=parsed.site_name)
    identity = editions.identity(ex)
    if not identity["title"]:
        # Some pages display the competition name as the first paragraph, without a title element.
        identity["title"] = parsed.text.partition("\n")[0][:300]
    if not unchanged and check_edition(comp, **identity, is_update=True).decision != "existing":
        # A field correction cannot decide what to do with a different edition. Delegate to full discovery.
        queued = jobs.enqueue(
            db, "document.process", {"document_id": str(doc.id), "fresh": True}, dedupe_key=f"doc:{doc.id}", priority=50
        )
        db.commit()
        return {"skipped": "edition_check", "queued": queued}
    prev = (doc.extraction or {}).get("semantic") or {}
    reused = prev.get("key") == f"{semantic.VERSION}:{digest.hex()}" and bool(prev.get("result"))
    if reused:
        semantic_reading(db, doc, parsed, ref, ex, institutions, doc.extraction)  # reuse only: same bytes, no call
    read = set().union(fields, *(DERIVED.get(n, ()) for n in fields)) & FIELD_NAMES
    if "dossier" in fields:
        info = (doc.extraction or {}).get("fields", {}).get("registration_url") or {}
        if (
            info.get("method") == semantic.METHOD
            and comp.registration_url
            and comp.registration_url == info.get("value")
            and "registration_url" not in ex.fields
            and semantic.information_only(info.get("evidence") or "")
        ):
            _review(
                db,
                "low_confidence",
                doc,
                "Cần xác minh liên kết đăng ký",
                {
                    "reason": "registration_evidence",
                    "fields": ["registration_url"],
                    "competition_id": str(comp.id),
                },
            )
        # Add evidence, never retract a field merely because this pass did not find it.
        for name in ("deliverables", "rules_url", "judging_criteria", "participation_mode"):
            if name in ex.fields and _value(comp, name) in (None, "unknown"):
                read.add(name)
        forms = ex.fields.get("entry_forms")
        # Keep the published link, and never change how a moderator-selected destination is presented.
        if (
            forms
            and not comp.entry_forms
            and comp.registration_url in {v["url"] for v in forms.value}
            and not db.scalar(
                select(FieldValue.id).where(
                    FieldValue.competition_id == comp.id,
                    FieldValue.field_name.in_(("registration_url", "entry_forms")),
                    FieldValue.state == "accepted",
                    FieldValue.origin != "extracted",
                )
            )
        ):
            read.add("entry_forms")
        mode = ex.fields.get("participation_mode")
        if mode and mode.value == "online" and comp.participation_mode == "hybrid":
            previous = (doc.extraction or {}).get("fields", {}).get("participation_mode", {})
            if "Giải thưởng:" in (previous.get("evidence") or "") and "trực tuyến" in (mode.evidence or "").lower():
                read.add("participation_mode")
    scope = (doc.extraction or {}).get("catalog_match")
    if scope:
        read &= set(scope["fields"])
    if not reused:
        # A value the semantic reading established, when that reading cannot be applied again here (other text, or an
        # older version of it): a rule alone must not replace it or take it away. Full processing decides.
        read -= set(
            db.scalars(
                select(FieldValue.field_name).where(
                    FieldValue.competition_id == comp.id,
                    FieldValue.source_document_id == doc.id,
                    FieldValue.state == "accepted",
                    FieldValue.extraction_method == semantic.METHOD,
                )
            )
        )
    before = {n: _value(comp, n) for n in read}
    if not doc.submitted_by and not scope and "dossier" in fields:
        posters.check_declared_preview(db, comp, doc.url, parsed.image_url)
    result = reconcile(db, comp, doc, ex, reliability=_reliability(doc), is_update_doc=False, fields=read)
    keep_rounds = bool(prev.get("result")) and not reused and bool(comp.rounds)
    rounds_changed = (
        ("rounds" in fields or ("dossier" in fields and not comp.rounds))
        and not keep_rounds
        and (not scope or scope.get("milestones"))
        and write_rounds(db, comp, ex.rounds, _reliability(doc), doc.extraction)
    )
    for ch in result.changes:
        if (
            unchanged
            or ch.field_name in CURRENT_METHODS
            or "dossier" in fields
            and ch.field_name == "participation_mode"
        ):
            # The page said the same thing; only our reading of it changed. Many pages differ in a few bytes at every
            # visit, so for a field whose rule changed the bytes do not show that the organizer announced anything.
            ch.is_significant = False
    db.flush()
    for name in read & CURRENT_METHODS.keys():
        # The current rule's reading of this page replaces the older rule's, also when both say the same.
        rows = db.scalars(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id,
                FieldValue.source_document_id == doc.id,
                FieldValue.field_name == name,
                FieldValue.state == "accepted",
                FieldValue.origin == "extracted",
            )
        ).all()
        if any(r.extraction_method == CURRENT_METHODS[name] for r in rows):
            for r in rows:
                if r.extraction_method != CURRENT_METHODS[name]:
                    r.state = "superseded"
    # This page has now been read for these fields by their current rules, whether or not it states them.
    stored = dict(doc.extraction or {})
    if "dossier" in fields and not doc.submitted_by and not scope:
        stored["evidence_links"] = evidence_links(parsed)
    if rounds_changed:
        stored["rounds"] = ex.as_json()["rounds"]
    stored["read_with"] = {
        **stored.get("read_with", {}),
        **{n: CURRENT_METHODS[n] for n in fields & CURRENT_METHODS.keys()},
    }
    doc.extraction = stored
    significant = [c for c in result.changes if c.is_significant]
    if fields & DATE_FIELDS and _hold_invalid_dates(comp):
        _date_review(db, doc, comp)
        if significant:
            jobs.hold_changes(db, {"change_ids": [str(c.id) for c in significant]})
    elif significant and comp.publication_state in ("published", "disputed"):
        db.flush()
        jobs.enqueue(db, "notify.changes", {"change_ids": [str(c.id) for c in significant]})
    comp.summary = build_summary(comp)
    roles.refresh(db, comp)  # the work a page describes may have been read differently
    changed = {n: {"from": before[n], "to": _value(comp, n)} for n in read if before[n] != _value(comp, n)}
    if rounds_changed:
        changed["rounds"] = {"to": [r["name"] for r in ex.rounds[:8]]}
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
    return plan(db, payload.get("after") or "")
