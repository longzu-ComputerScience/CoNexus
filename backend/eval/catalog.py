"""Capture a read-only per-record coverage matrix for the visible competition catalog."""

import argparse
from collections import Counter

from sqlalchemy import select

from conexus.competitions.awards import award_tiers
from conexus.competitions.status import local_now, status_of
from conexus.db import session_factory
from conexus.models import Competition, FieldValue, ReviewItem, Source, SourceDocument
from eval.common import write_result


def snapshot(db):
    rows = []
    competitions = db.scalars(
        select(Competition)
        .where(Competition.publication_state.in_(("published", "disputed")))
        .order_by(Competition.slug)
    )
    for comp in competitions:
        docs = db.scalars(select(SourceDocument).where(SourceDocument.competition_id == comp.id)).all()
        fields = {
            "overview": bool(comp.overview),
            "eligibility": bool(comp.target_participants or comp.eligibility_rules),
            "milestones": bool(comp.rounds),
            "round_instructions": any(row.instructions for row in comp.rounds),
            "registration_resource": bool(comp.registration_url or comp.entry_forms),
            "registration_deadline": bool(comp.registration_deadline_on),
            "prizes": bool(comp.prize_text or comp.prize_total_vnd),
            "awards": bool(award_tiers(comp.prize_text)),
            "deliverables": bool(comp.deliverables),
            "judging": bool(comp.judging_criteria),
            "official_resource": bool(comp.official_url),
            "rules": bool(comp.rules_url),
        }
        claims = db.scalars(select(FieldValue).where(FieldValue.competition_id == comp.id)).all()
        rows.append(
            {
                "slug": comp.slug,
                "status": status_of(comp),
                "publication": comp.publication_state,
                "fields": fields,
                "sources": [
                    {"url": doc.url, "trust": doc.source.reliability if doc.source else "community", "state": doc.state}
                    for doc in sorted(docs, key=lambda item: item.url)
                ],
                "conflicts": sorted({claim.field_name for claim in claims if claim.state == "conflict"}),
            }
        )
    totals = Counter()
    for row in rows:
        totals.update(row["fields"])
    return {
        "as_of": local_now().isoformat(timespec="minutes"),
        "size": len(rows),
        "source_registry_size": len(db.scalars(select(Source.id)).all()),
        "review_open": dict(Counter(db.scalars(select(ReviewItem.kind).where(ReviewItem.status == "open")))),
        "totals": dict(totals),
        "rows": rows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True)
    with session_factory()() as db:
        write_result(parser.parse_args().out, snapshot(db))


if __name__ == "__main__":
    main()
