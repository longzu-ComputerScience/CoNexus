"""Re-evaluate detail claims on single-source editions using verified identical input bytes."""

import hashlib
from collections import Counter

from sqlalchemy import select

from conexus.competitions.service import build_summary, refresh_search, replace_eligibility
from conexus.ingestion.extract import extract_all
from conexus.ingestion.parse import parse
from conexus.ingestion.reconcile import reconcile
from conexus.models import FieldValue, SourceDocument

DETAIL_FIELDS = {"overview", "target_participants", "prize_text", "deliverables", "judging_criteria", "rules_url"}


def replay_detail(db, c, institutions, *, apply=False):
    from conexus.ingestion.pipeline import fetcher

    stats = Counter()
    stats["visible"] += 1
    docs = db.scalars(select(SourceDocument).where(SourceDocument.competition_id == c.id)).all()
    if len(docs) != 1 or c.publication_state != "published" or c.data_origin != "ingested":
        return stats
    doc = docs[0]
    paths = fetcher()._cache_paths(doc.url)
    if not paths or not all(p.is_file() for p in paths) or not doc.fetched_at or doc.state != "resolved":
        return stats
    response = fetcher().get(doc.url)
    if hashlib.sha256(response.body).digest() != doc.content_hash:
        return stats
    if db.scalar(
        select(FieldValue.id)
        .where(FieldValue.competition_id == c.id, FieldValue.origin.in_(("moderator", "organizer")))
        .limit(1)
    ):
        return stats
    ex = extract_all(parse(response), reference=(doc.published_at or doc.fetched_at).date(), institutions=institutions)
    stats["comparable"] += 1
    changed = {k for k in DETAIL_FIELDS if k in ex.fields and ex.fields[k].value != getattr(c, k)}
    withdraw_overview = (
        c.overview
        and "overview" not in ex.fields
        and doc.extraction.get("fields", {}).get("overview", {}).get("value") == c.overview
    )
    if withdraw_overview:
        changed.add("overview")
    # Leave historical rule edits alone when the current rows do not match this document's prior extraction.
    old_rules = doc.extraction.get("eligibility", [])
    current = [
        {"kind": r.kind, "raw_text": r.raw_text, "params": r.params, "origin": r.origin} for r in c.eligibility_rules
    ]
    if c.eligibility_edited or (current != old_rules and ex.eligibility != current):
        changed.discard("target_participants")
    rules_changed = (
        not c.eligibility_edited
        and current == old_rules
        and ex.eligibility != current
        and "target_participants" in ex.fields
        and (c.target_participants == ex.fields["target_participants"].value or "target_participants" in changed)
    )
    proposals = {
        name: value for name, value in ex.section_candidates.items() if not getattr(c, name) and name not in changed
    }
    if proposals != doc.extraction.get("section_candidates", {}):
        doc.extraction = {**doc.extraction, "section_candidates": proposals}
        stats["candidate_snapshot_updated"] += 1
    if not changed and not rules_changed:
        return stats
    result = reconcile(
        db,
        c,
        doc,
        ex,
        reliability=doc.source.reliability if doc.source else "community",
        is_update_doc=False,
        fields=changed,
    )
    snapshot = dict(doc.extraction)
    extracted = ex.as_json()
    snapshot["fields"] = {**snapshot.get("fields", {}), **{k: extracted["fields"][k] for k in result.accepted}}
    if withdraw_overview and c.overview is None:
        snapshot["fields"].pop("overview", None)
        stats["overview_withdrawn"] += 1
    if rules_changed and c.target_participants == ex.fields["target_participants"].value:
        replace_eligibility(db, c, ex.eligibility)
        snapshot["eligibility"] = ex.eligibility
        stats["eligibility"] += 1
    doc.extraction = snapshot
    c.summary = build_summary(c)
    refresh_search(db, c, with_embedding=apply)
    stats.update(result.accepted)
    stats["updated_competitions"] += 1
    return stats
