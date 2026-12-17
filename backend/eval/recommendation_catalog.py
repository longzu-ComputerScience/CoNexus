"""Recommendations on the real catalogue, looking back (eval/gold/recommendation_catalog.yaml).

    python -m eval.recommendation_catalog [--out name.json]

Every published competition is a candidate with its registration date set aside, so past calls count as if they
were open: would the right ones have been found? Invented people and their follows are created in one transaction and
rolled back; nothing is stored and nothing is shown. Also reported: how many labelled competitions are still open,
because a list cannot be better than what there is to list.
"""

from __future__ import annotations

import argparse
import time

from sqlalchemy import func, select

from conexus.competitions.status import ACTIVE_STATUSES, local_now, status_sql
from conexus.db import session_factory
from conexus.matching import recommend
from conexus.matching.build import person_facts
from conexus.matching.eligibility import check_person
from conexus.models import Competition, Profile, Watch
from eval.common import load_gold, summary_ms, write_result
from eval.recommendation import build, ndcg

K = 5


def diversity(ranked: list[Competition]) -> float:
    """Distinct categories among the first K, over what they could be."""
    seen = {c for comp in ranked[:K] for c in comp.categories or []}
    return len(seen) / max(1, sum(len(c.categories or []) for c in ranked[:K]))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="recommendation-catalog.json")
    ap.add_argument("--show", help="print the first ten for this profile")
    args = ap.parse_args()
    gold = load_gold("recommendation_catalog.yaml")
    methods = {
        "baseline (2026-12-03)": {"version": "baseline"},
        "before": {"ablate": {"neighbours", "main_work", "grounds"}},
        "current": {},
        "without neighbouring fields": {"ablate": {"neighbours"}},
        "without main work first": {"ablate": {"main_work"}},
        "without grounds": {"ablate": {"grounds"}},
    }
    results: dict = {}
    with session_factory()() as db:
        today = local_now().date()
        pool = db.scalars(select(Competition).where(Competition.publication_state.in_(("published", "disputed")))).all()
        open_ids = set(db.scalars(select(Competition.id).where(status_sql(today).in_(ACTIVE_STATUSES))))
        by_prefix: dict = {}
        for p in gold["profiles"].values():
            for prefix in [*p["relevant"], *p.get("follows", [])]:
                found = [c for c in pool if c.slug.startswith(prefix)]
                if len(found) != 1:
                    raise SystemExit(f"{prefix}: {len(found)} competitions")
                by_prefix[prefix] = found[0]
        people = {k: {"skills": [], **p} for k, p in gold["profiles"].items()}
        _, users = build(db, {"competitions": {}, "profiles": people})
        for key, p in people.items():
            db.get(Profile, users[key]).city = "TP.HCM"
            for prefix in p.get("follows", []):
                db.add(Watch(user_id=users[key], competition_id=by_prefix[prefix].id))
        for c in pool:
            c.registration_deadline_on = None  # rolled back below
        db.flush()
        for name, options in methods.items():
            splits: dict = {}
            times: list[float] = []
            for key, p in people.items():
                uid = users[key]
                t0 = time.perf_counter()
                ranked = [
                    r["competition"] for r in recommend.recommend_competitions(db, uid, 500, pool=pool, **options)
                ]
                times.append((time.perf_counter() - t0) * 1000)
                if args.show == key:
                    print(name, *(f"\n   {c.slug[:60]}" for c in ranked[:10]))
                rel = {by_prefix[s].id: g for s, g in p["relevant"].items()}
                ids = [c.id for c in ranked]
                facts = person_facts(db, db.get(Profile, uid))
                leak = sum(
                    check_person(
                        [{"kind": r.kind, "params": r.params, "raw_text": r.raw_text} for r in c.eligibility_rules],
                        facts,
                    ).status
                    == "ineligible"
                    for c in ranked[:10]
                )
                row = {
                    f"ndcg@{K}": ndcg(ids, rel, K),
                    f"precision@{K}": sum(i in rel for i in ids[:K]) / K,
                    "recall@10": sum(i in rel for i in ids[:10]) / min(10, len(rel)),
                    "candidates": sum(i in rel for i in ids) / len(rel),
                    "listed_but_unfit": sum(i not in rel for i in ids),
                    "diversity": diversity(ranked),
                    "ineligible_in_top10": leak,
                }
                for split in (p["split"], key):
                    splits.setdefault(split, []).append(row)
            results[name] = {
                s: {m: round(sum(r[m] for r in rows) / len(rows), 3) for m in rows[0]} for s, rows in splits.items()
            } | {"latency_ms": summary_ms(times)}
        openings = {
            k: f"{sum(by_prefix[s].id in open_ids for s in p['relevant'])}/{len(p['relevant'])}"
            for k, p in people.items()
        }
        size = {
            "published": len(pool),
            "open": db.scalar(
                select(func.count()).where(
                    Competition.publication_state.in_(("published", "disputed")), Competition.id.in_(open_ids)
                )
            ),
        }
        db.rollback()
    for name, r in results.items():
        print(f"{name:30}", "dev", r["dev"], "\n", " " * 29, "test", r["test"], r["latency_ms"])
    print("per profile nDCG", {k: [results[m][k][f"ndcg@{K}"] for m in results] for k in gold["profiles"]})
    print("labelled competitions open today", openings, size)
    print("wrote", write_result(args.out, {"pool": size, "open_labelled": openings, "results": results}))


if __name__ == "__main__":
    main()
