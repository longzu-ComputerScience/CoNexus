"""Replay of the auto-publication policy over the current corpus (read-only shadow evaluation).

    python -m eval.publication [--out publication.json]

For every competition the pipeline created, reports what the baseline policy (pipeline.decide_publication) did and
which risks it does not look at (pipeline.publication_risks). Human evidence of a wrong publication: a moderator
later corrected a field, archived it, or a critical conflict was raised on it. Nothing is written to the database.
"""

from __future__ import annotations

import argparse
from collections import Counter

from sqlalchemy import select

from conexus.competitions.status import status_of
from conexus.db import session_factory
from conexus.ingestion.pipeline import HOLDING_RISKS, publication_risks
from conexus.models import Competition, FieldValue, ReviewItem
from eval.common import write_result


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="publication.json")
    args = ap.parse_args(argv)
    with session_factory()() as db:
        comps = db.scalars(select(Competition).where(Competition.data_origin == "ingested")).all()
        corrected = set(
            db.scalars(select(FieldValue.competition_id).where(FieldValue.origin == "moderator").distinct())
        )
        conflicted = set(
            db.scalars(select(ReviewItem.competition_id).where(ReviewItem.kind == "field_conflict").distinct())
        )
        rows, flags, by_state = [], Counter(), Counter()
        held = Counter()
        for c in comps:
            auto = c.publication_state in ("published", "disputed") and c.verification == "unverified"
            by_state[(c.publication_state, c.verification)] += 1
            risks = publication_risks(c, db=db)
            if auto:
                for r in risks:
                    flags[r] += 1
                if any(r in HOLDING_RISKS for r in risks):
                    held["would_hold_for_review"] += 1
            rows.append(
                {
                    "title": c.title[:90],
                    "state": c.publication_state,
                    "verification": c.verification,
                    "status": status_of(c),
                    "auto_published": auto,
                    "risks": risks,
                    "moderator_corrected": c.id in corrected,
                    "had_field_conflict": c.id in conflicted,
                }
            )
        auto_rows = [r for r in rows if r["auto_published"]]
        result = {
            "competitions_ingested": len(comps),
            "by_state_and_verification": {f"{s}/{v}": n for (s, v), n in sorted(by_state.items())},
            "auto_published_unreviewed": len(auto_rows),
            "auto_published_with_risk_flags": dict(flags),
            "shadow_policy_would_hold": held["would_hold_for_review"],
            "auto_published_later_corrected_or_conflicted": sum(
                1 for r in auto_rows if r["moderator_corrected"] or r["had_field_conflict"]
            ),
            "rows": sorted(rows, key=lambda r: (not r["auto_published"], -len(r["risks"]))),
        }
    write_result(args.out, result)
    print({k: v for k, v in result.items() if k != "rows"})
    return result


if __name__ == "__main__":
    main()
