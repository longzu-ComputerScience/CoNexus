"""Entity-resolution accuracy over all record pairs of eval/gold/resolution.yaml.

    python -m eval.resolution

Methods
  exact_title  folded titles are identical
  fuzzy_title  token_sort_ratio of folded titles >= 0.85
  scorer       ingestion.resolve.score_pair: auto-merge at >= AUTO_MERGE unless the titles name other editions;
               REVIEW <= score < AUTO_MERGE goes to a moderator (counted separately, never as a merge)
"""

from __future__ import annotations

import itertools
import uuid
from datetime import date
from types import SimpleNamespace

from rapidfuzz import fuzz

from conexus.ingestion.resolve import AUTO_MERGE, REVIEW, score_pair, series_key
from conexus.text import fold
from eval.common import load_gold, prf, table, write_result


def _as_competition(r: dict) -> SimpleNamespace:
    dl = r.get("deadline")
    return SimpleNamespace(
        id=uuid.uuid4(),
        title=r["title"],
        series_key=series_key(r["title"]),
        registration_url=r.get("reg_url"),
        organizer_name=r.get("organizer"),
        registration_deadline_on=date.fromisoformat(str(dl)) if dl else None,
    )


def _scorer(a: dict, b: dict) -> tuple[str, float]:
    best = None
    for x, y in ((a, b), (b, a)):  # the pipeline compares the newer document with the stored competition
        dl = x.get("deadline")
        c = score_pair(
            title=x["title"],
            organizer=x.get("organizer"),
            deadline=date.fromisoformat(str(dl)) if dl else None,
            reg_url=x.get("reg_url"),
            other=_as_competition(y),
        )
        if best is None or c.score > best.score:
            best = c
    if best.same_series_other_edition:
        return "separate", best.score
    if best.score >= AUTO_MERGE:
        return "merge", best.score
    if best.score >= REVIEW:
        return "review", best.score
    return "separate", best.score


def main(argv: list[str] | None = None) -> dict:
    recs = load_gold("resolution.yaml")["records"]
    methods = {
        "exact_title": lambda a, b: ("merge" if fold(a["title"]) == fold(b["title"]) else "separate", None),
        "fuzzy_title": lambda a, b: (
            "merge" if fuzz.token_sort_ratio(fold(a["title"]), fold(b["title"])) >= 85 else "separate",
            None,
        ),
        "scorer": _scorer,
    }
    pairs = list(itertools.combinations(recs, 2))
    out: dict = {"records": len(recs), "pairs": len(pairs), "positive_pairs": 0, "methods": {}}
    out["positive_pairs"] = sum(1 for a, b in pairs if a["cluster"] == b["cluster"])
    for name, fn in methods.items():
        tp = fp = fn_ = 0
        review_pos = review_neg = 0
        errors = []
        for a, b in pairs:
            same = a["cluster"] == b["cluster"]
            decision, score = fn(a, b)
            if decision == "review":
                review_pos += same
                review_neg += not same
            merged = decision == "merge"
            tp += merged and same
            fp += merged and not same
            fn_ += (not merged) and same
            if merged != same:
                errors.append(
                    {
                        "a": a["id"],
                        "b": b["id"],
                        "gold": "same" if same else "different",
                        "decision": decision,
                        "score": score,
                        "titles": [a["title"][:70], b["title"][:70]],
                    }
                )
        out["methods"][name] = {
            **prf(tp, fp, fn_),
            "positive_pairs_sent_to_review": review_pos,
            "negative_pairs_sent_to_review": review_neg,
            "errors": errors,
        }
    rows = [
        [
            n,
            m["precision"],
            m["recall"],
            m["f1"],
            m["tp"],
            m["fp"],
            m["fn"],
            m["positive_pairs_sent_to_review"],
            m["negative_pairs_sent_to_review"],
        ]
        for n, m in out["methods"].items()
    ]
    print(f"{out['records']} records, {out['pairs']} pairs, {out['positive_pairs']} positive\n")
    print(table(rows, ["method", "precision", "recall", "f1", "tp", "fp", "fn", "review_pos", "review_neg"]))
    print("\nscorer errors:")
    for e in out["methods"]["scorer"]["errors"]:
        print(f"  {e['gold']:9} {e['decision']:8} {e['score']}  {e['titles'][0]}  <>  {e['titles'][1]}")
    if argv:
        print(f"\nwrote {write_result(argv[0], out, exclusive=True)}")
    return out


if __name__ == "__main__":
    import sys

    main(sys.argv[1:])
