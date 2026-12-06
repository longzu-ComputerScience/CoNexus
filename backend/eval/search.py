"""Search quality and latency per retrieval method over the judged query set (eval/gold/search.yaml).

    python -m eval.search

Runs against the database configured in CONEXUS_DATABASE_URL (the ingested corpus). Methods share the same hard
filters parsed from the query (mode, fee, institution, ...), so differences come from candidate retrieval/ranking:
  lexical         Postgres full-text (simple config, unaccented), all query concepts required, synonyms OR-ed
  trigram         pg_trgm word similarity on titles
  dense           multilingual MiniLM embeddings, cosine distance < 0.55
  hybrid_nodense  lexical + trigram + topic lists fused with RRF (k=60)
  hybrid          hybrid_nodense + dense (the production default)
(lexical, trigram and the hybrids also receive the topic list when the query names a category.)
"""

from __future__ import annotations

import argparse
import math
import statistics
import time
from collections import defaultdict
from datetime import date

from conexus.db import session_factory
from conexus.search.retrieval import Filters, search
from eval.common import load_gold, summary_ms, table, write_result

METHODS = ["lexical", "trigram", "dense", "hybrid_nodense", "hybrid"]
TODAY = date(2026, 11, 30)


def ndcg(ranked: list[str], rel: dict[str, int], k: int = 10) -> float:
    dcg = sum((2 ** rel.get(s, 0) - 1) / math.log2(i + 2) for i, s in enumerate(ranked[:k]))
    ideal = sorted(rel.values(), reverse=True)[:k]
    idcg = sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(ideal))
    return dcg / idcg if idcg else 0.0


def main(argv: list[str] | None = None) -> dict:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="search.json")
    args = parser.parse_args(argv)
    gold = load_gold("search.yaml")
    alias = gold["competitions"]
    queries = gold["queries"]
    out: dict = {"queries": len(queries), "methods": {}, "per_type": {}, "per_query": []}
    with session_factory()() as db:
        corpus = {h.competition.slug for h in search(db, None, Filters(status="all"), page_size=500, today=TODAY)[0]}
        missing = sorted({v for v in alias.values() if v not in corpus})
        out["corpus_size"], out["missing_from_corpus"] = len(corpus), missing
        search(db, "khởi động", Filters(status="all"), method="hybrid", today=TODAY)  # load the embedding model
        for method in METHODS:
            agg = defaultdict(list)
            times = []
            for item in queries:
                rel = {alias[k]: g for k, g in item["relevant"].items()}
                t0 = time.perf_counter()
                hits, total, _parsed = search(
                    db, item["q"], Filters(status="all"), page_size=10, method=method, today=TODAY
                )
                times.append((time.perf_counter() - t0) * 1000)
                ranked = [h.competition.slug for h in hits]
                if not rel:
                    agg["no_answer_returned_any"].append(1.0 if ranked else 0.0)
                    agg["no_answer_results"].append(float(total))
                    continue
                relevant = {s for s, g in rel.items() if g > 0}
                first = next((i for i, s in enumerate(ranked) if s in relevant), None)
                m = {
                    "recall@5": len(relevant & set(ranked[:5])) / len(relevant),
                    "recall@10": len(relevant & set(ranked[:10])) / len(relevant),
                    "mrr": 1 / (first + 1) if first is not None else 0.0,
                    "ndcg@10": ndcg(ranked, rel),
                }
                for k, v in m.items():
                    agg[k].append(v)
                    out["per_type"].setdefault(method, {}).setdefault(item["type"], defaultdict(list))[k].append(v)
                if method == "hybrid":
                    out["per_query"].append(
                        {"q": item["q"], **{k: round(v, 3) for k, v in m.items()}, "top5": ranked[:5]}
                    )
            out["methods"][method] = {
                **{k: round(statistics.fmean(v), 3) for k, v in agg.items()},
                **{k: v for k, v in summary_ms(times).items() if k != "n"},
            }
    for method, types in out["per_type"].items():
        out["per_type"][method] = {
            t: {k: round(statistics.fmean(v), 3) for k, v in ms.items()} for t, ms in types.items()
        }
    cols = ["recall@5", "recall@10", "mrr", "ndcg@10", "no_answer_returned_any", "p50_ms", "p95_ms"]
    print(f"corpus {out['corpus_size']} competitions; judged slugs missing from corpus: {missing or 'none'}\n")
    print(table([[m, *[out["methods"][m].get(c) for c in cols]] for m in METHODS], ["method", *cols]))
    print("\nhybrid nDCG@10 by query type:")
    for t, ms in out["per_type"]["hybrid"].items():
        print(f"  {t:18} {ms['ndcg@10']}  (recall@10 {ms['recall@10']})")
    print("\nweakest hybrid queries:")
    for r in sorted(out["per_query"], key=lambda r: r["ndcg@10"])[:6]:
        print(f"  {r['q']:30} nDCG {r['ndcg@10']}  top: {[s[:28] for s in r['top5'][:3]]}")
    print(f"\nwrote {write_result(args.out, out)}")
    return out


if __name__ == "__main__":
    main()
