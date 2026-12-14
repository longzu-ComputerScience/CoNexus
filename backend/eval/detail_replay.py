"""Replay new detail fields on unchanged cached public documents; default to a rolled-back preview."""

import argparse
import hashlib
from collections import Counter

from sqlalchemy import select
from sqlalchemy.engine import make_url

from conexus.competitions.service import build_summary, refresh_search, replace_eligibility
from conexus.config import get_settings
from conexus.db import session_factory
from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import Fetcher, FetchError
from conexus.ingestion.parse import parse
from conexus.ingestion.pipeline import _institutions
from conexus.ingestion.reconcile import reconcile
from conexus.models import Competition, FieldValue, SourceDocument

DETAIL_FIELDS = {"overview", "target_participants", "prize_text", "deliverables", "judging_criteria", "rules_url"}


def run(apply: bool) -> Counter:
    url = make_url(get_settings().database_url)
    if url.host not in ("localhost", "127.0.0.1", "::1") or url.database != "conexus":
        raise SystemExit("This replay requires the local conexus database.")
    stats = Counter()
    replay = Fetcher(cache="replay")
    with session_factory()() as db:
        query = select(Competition).where(Competition.publication_state.in_(("published", "disputed")))
        institutions = _institutions(db)
        for c in db.scalars(query.order_by(Competition.id).with_for_update()):
            stats["visible"] += 1
            docs = db.scalars(select(SourceDocument).where(SourceDocument.competition_id == c.id)).all()
            if len(docs) != 1 or c.publication_state != "published" or c.data_origin != "ingested":
                continue
            doc = docs[0]
            if not doc.fetched_at or doc.state != "resolved":
                continue
            try:
                response = replay.get(doc.url)
            except FetchError:
                stats["missing_or_invalid"] += 1
                continue
            if hashlib.sha256(response.body).digest() != doc.content_hash:
                continue
            if db.scalar(
                select(FieldValue.id)
                .where(FieldValue.competition_id == c.id, FieldValue.origin.in_(("moderator", "organizer")))
                .limit(1)
            ):
                continue
            ex = extract_all(
                parse(response), reference=(doc.published_at or doc.fetched_at).date(), institutions=institutions
            )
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
                {"kind": r.kind, "raw_text": r.raw_text, "params": r.params, "origin": r.origin}
                for r in c.eligibility_rules
            ]
            if c.eligibility_edited or (current != old_rules and ex.eligibility != current):
                changed.discard("target_participants")
            rules_changed = (
                not c.eligibility_edited
                and current == old_rules
                and ex.eligibility != current
                and "target_participants" in ex.fields
                and (
                    c.target_participants == ex.fields["target_participants"].value or "target_participants" in changed
                )
            )
            if not changed and not rules_changed:
                continue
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
        if apply:
            db.commit()
        else:
            db.rollback()
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    print(dict(run(args.apply)))
