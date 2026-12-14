"""Classification and field-extraction accuracy on the developer-labelled document sample.

    python -m eval.documents [--gold documents.yaml] [--out documents.json]

Reads each URL offline from CONEXUS_FETCH_CACHE_DIR (missing pages are errors), then runs the same
classify + extract_all used by the pipeline. Nothing is written to the database.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import date

from conexus.ingestion.classify import classify
from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import Fetcher, FetchError
from conexus.ingestion.parse import parse
from eval.common import load_gold, prf, table, write_result

FIELDS = ("deadline", "deadline_time", "team_min", "team_max", "mode", "fee")


def predicted_fields(ex) -> dict:
    f = ex.fields
    dl = f.get("registration_deadline")
    team = f.get("team_size")
    fee = f.get("fee_vnd")
    return {
        "deadline": dl.value["date"] if dl else None,
        "deadline_time": dl.value["time"][:5] if dl and dl.value.get("time") else None,
        # The gold labels follow the convention "individual entry allowed -> min 1" (see the gold header). A reading
        # that keeps individual entry beside a team range ("cá nhân hoặc nhóm 3–5": solo, 3..5) is compared in it.
        "team_min": (1 if team.value.get("solo") else team.value.get("min")) if team else None,
        "team_max": team.value.get("max") if team else None,
        "mode": f["participation_mode"].value if "participation_mode" in f else None,
        "fee": None if fee is None else ("free" if fee.value == 0 else "paid"),
    }


def _norm(v):
    if isinstance(v, date):
        return v.isoformat()
    return None if v is None else str(v)


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gold", default="documents.yaml")
    ap.add_argument("--out", help="Optional new result file. Existing files are never overwritten.")
    args = ap.parse_args(argv)
    gold = load_gold(args.gold)
    ref_default = gold["reference_date"]
    strata = gold.get("strata") or {}
    n_sample = Counter(d.get("stratum", "all") for d in gold["documents"])
    weight = {s: (strata[s] / n_sample[s]) if s in strata else 1.0 for s in n_sample}

    fetcher = Fetcher(cache="replay")
    rows, field_rows, errors = [], [], []
    w = defaultdict(float)  # weighted confusion counts
    raw = Counter()
    field_stats = {k: Counter() for k in FIELDS}
    for d in gold["documents"]:
        try:
            parsed = parse(fetcher.get(d["url"]))
        except FetchError as e:
            errors.append({"url": d["url"], "error": str(e)})
            continue
        cls = classify(parsed.title, parsed.text)
        # accept = becomes a competition listing; update = attached to an existing one; review = moderator queue.
        outcome = {"competition": "accept", "competition_update": "update", "unknown": "review"}.get(
            cls.label, "reject"
        )
        gold_pos = d["label"] == "competition"
        key = ("pos" if gold_pos else "neg", outcome)
        w[key] += weight[d.get("stratum", "all")]
        raw[key] += 1
        rows.append([d["url"][8:70], d["label"], cls.label, outcome, "" if gold_pos == (outcome == "accept") else "x"])
        if gold_pos and d.get("fields") is not None:
            ref = parsed.published_at.date() if parsed.published_at else ref_default
            ex = extract_all(parsed, reference=ref, institutions=[], site_name=parsed.site_name)
            pred = predicted_fields(ex)
            for k in FIELDS:
                g, p = _norm(d["fields"].get(k)), _norm(pred[k])
                alt = _norm((d.get("alt") or {}).get(k))
                if alt is not None and p == alt:  # the page states the same value two ways
                    g = p
                verdict = (
                    "correct"
                    if g == p and g is not None
                    else "correct_null"
                    if g is None and p is None
                    else "invented"
                    if g is None
                    else "missed"
                    if p is None
                    else "wrong"
                )
                field_stats[k][verdict] += 1
                if verdict not in ("correct", "correct_null"):
                    field_rows.append([d["url"][8:60], k, g, p, verdict])

    def metrics(c):
        return {
            "accept": prf(
                c[("pos", "accept")],
                c[("neg", "accept")],
                c[("pos", "review")] + c[("pos", "reject")] + c[("pos", "update")],
            ),
            # Review and update documents are seen by a moderator or attached, so they are not lost.
            "not_lost_recall": round(
                (c[("pos", "accept")] + c[("pos", "review")] + c[("pos", "update")])
                / max(1e-9, sum(v for (g, _), v in c.items() if g == "pos")),
                3,
            ),
            "review_share": round((c[("pos", "review")] + c[("neg", "review")]) / max(1e-9, sum(c.values())), 3),
        }

    fields_out = {}
    for k, c in field_stats.items():
        stated = c["correct"] + c["wrong"] + c["missed"]
        predicted = c["correct"] + c["wrong"] + c["invented"]
        fields_out[k] = {
            **dict(c),
            "accuracy": round((c["correct"] + c["correct_null"]) / max(1, sum(c.values())), 3),
            "precision": round(c["correct"] / predicted, 3) if predicted else None,
            "recall": round(c["correct"] / stated, 3) if stated else None,
        }
    result = {
        "gold": args.gold,
        "documents": len(gold["documents"]),
        "fetch_errors": errors,
        "classification": {
            "sample_counts": {f"{a}/{b}": n for (a, b), n in sorted(raw.items())},
            "sample": metrics(raw),
            "population_weighted": metrics(w),
            "weights": weight,
        },
        "fields": fields_out,
        "field_errors": field_rows,
        "classification_rows": rows,
    }
    print(table([r for r in rows if r[-1]], ["url", "gold", "predicted", "outcome", "err"]))
    print()
    print("classification (sample):", result["classification"]["sample"])
    print("classification (population-weighted):", result["classification"]["population_weighted"])
    print()
    print(
        table(
            [
                [
                    k,
                    v.get("correct", 0),
                    v.get("correct_null", 0),
                    v.get("wrong", 0),
                    v.get("missed", 0),
                    v.get("invented", 0),
                    v["accuracy"],
                    v["precision"],
                    v["recall"],
                ]
                for k, v in fields_out.items()
            ],
            ["field", "correct", "null_ok", "wrong", "missed", "invented", "acc", "prec", "rec"],
        )
    )
    print()
    print(table(field_rows, ["url", "field", "gold", "predicted", "verdict"]))
    if args.out:
        path = write_result(args.out, result, exclusive=True)
        print(f"\nwrote {path}")
    return result


if __name__ == "__main__":
    main()
