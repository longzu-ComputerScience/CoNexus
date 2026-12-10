"""Topic lists on competition pages: rules on the page text vs the stored semantic reading's quotes vs both.

    python -m eval.topics --split dev|validation|heldout [--out name.json]

Same 22 cached pages and splits as eval/gold/semantic_dossier.json; labels in eval/gold/topics.json. No network and
no model calls: the semantic variant reads the quotes stored in eval/results/semantic_dossier.<split>.final.json.

Per page: whether a list was found when the page has one (detection), item precision/recall with the gold matching
rule, whether the whole list is right (exact), kind and open flag; pages labelled "none" count false lists. A list the
gold records under "also" is scored as correct. When the taxonomy has topic domains, domain accuracy per gold item.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from conexus.ingestion.parse import parse
from conexus.ingestion.topics import METHOD, read_topics
from conexus.text import fold
from eval.common import prf, write_result
from eval.semantic_dossier import cached

GOLD = Path(__file__).parent / "gold" / "topics.json"
PAGES = Path(__file__).parent / "gold" / "semantic_dossier.json"
RESULTS = Path(__file__).parent / "results"


def same(a: str, b: str) -> bool:
    a, b = fold(a).strip(), fold(b).strip()
    if not a or not b:
        return False
    if a in b or b in a:
        return True
    wa, wb = set(a.split()), set(b.split())
    return len(wa & wb) / max(len(wa), len(wb)) >= 0.6


def match(pred: list[str], gold: list[str]) -> int:
    left, hits = list(gold), 0
    for p in pred:
        for g in left:
            if same(p, g):
                left.remove(g)
                hits += 1
                break
    return hits


def score(doc: dict, found: dict | None) -> dict:
    names = [i["name"] for i in found["items"]] if found else []
    lists = []
    if doc["kind"] != "none":
        lists.append({"kind": doc["kind"], "open": doc.get("open", False), "items": [i["name"] for i in doc["items"]]})
    lists += [{"kind": a["kind"], "open": a.get("open", False), "items": a["items"]} for a in doc.get("also", [])]
    if not lists:
        return {"has": False, "found": bool(found), "tp": 0, "fp": len(names), "fn": 0, "exact": not found}
    best = max(lists, key=lambda g: (match(names, g["items"]), -len(g["items"])))
    tp = match(names, best["items"])
    out = {
        "has": True,
        "found": bool(found),
        "tp": tp,
        "fp": len(names) - tp,
        "fn": len(best["items"]) - tp,
        "exact": tp == len(names) == len(best["items"]),
        "primary": best is lists[0] and doc["kind"] != "none",
    }
    if found and tp:
        out["kind_ok"] = found["kind"] == best["kind"]
        out["open_ok"] = found["open"] == best["open"]
    return out


def summarise(rows: list[dict], method: str) -> dict:
    s = [r["scores"][method] for r in rows]
    pos, neg = [x for x in s if x["has"]], [x for x in s if not x["has"]]
    with_list = [x for x in pos if x["found"] and x["tp"]]
    return {
        "pages": len(s),
        "positive_pages": len(pos),
        "detected": sum(x["found"] and x["tp"] > 0 for x in pos),
        "false_lists_on_negative_pages": sum(x["found"] for x in neg),
        "items": prf(sum(x["tp"] for x in s), sum(x["fp"] for x in s), sum(x["fn"] for x in s)),
        "exact_lists": sum(x["exact"] for x in pos),
        "kind_correct": sum(x.get("kind_ok", False) for x in with_list),
        "open_correct": sum(x.get("open_ok", False) for x in with_list),
    }


def domain_scores(rows: list[dict], gold: dict) -> dict | None:
    try:
        from conexus.matching.topics import topic_domains
    except ImportError:
        return None
    total = exact = tp = fp = fn = 0
    misses = []
    for d in gold["documents"]:
        if d["key"] not in {r["key"] for r in rows}:
            continue
        for item in d["items"]:
            want, got = set(item["domains"]), set(topic_domains(item["name"]))
            total += 1
            exact += want == got
            tp, fp, fn = tp + len(want & got), fp + len(got - want), fn + len(want - got)
            if want != got:
                misses.append({"key": d["key"], "item": item["name"], "gold": sorted(want), "pred": sorted(got)})
    return {"items": total, "exact": exact, "labels": prf(tp, fp, fn), "misses": misses}


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", required=True)
    ap.add_argument("--out")
    args = ap.parse_args(argv)
    gold = json.loads(GOLD.read_text(encoding="utf-8"))
    pages = {p["key"]: p for p in json.loads(PAGES.read_text(encoding="utf-8"))["documents"]}
    stored = RESULTS / f"semantic_dossier.{args.split}.final.json"
    readings = {r["key"]: r.get("semantic") for r in json.loads(stored.read_text(encoding="utf-8"))["rows"]}
    rows, errors = [], []
    for d in (x for x in gold["documents"] if x["split"] == args.split):
        page = pages[d["key"]]
        try:
            fetched, sha = cached(page["url"])
        except FileNotFoundError:
            errors.append({"key": d["key"], "error": "not_in_cache"})
            continue
        if page.get("sha256") and page["sha256"] != sha:
            errors.append({"key": d["key"], "error": "input_changed"})
            continue
        parsed = parse(fetched)
        rules = read_topics(parsed.text)
        sem = readings.get(d["key"]) or {}
        quotes = "\n".join(p["quote"] for p in sem.get("overview_points") or [] if p.get("quote"))
        semantic = read_topics(quotes) if quotes else None
        views = {"rules": rules, "semantic_quotes": semantic, "hybrid": rules or semantic}
        rows.append(
            {
                "key": d["key"],
                "found": {m: (v[0] if v else None) for m, v in views.items()},
                "evidence": rules[1] if rules else None,
                "scores": {m: score(d, v[0] if v else None) for m, v in views.items()},
            }
        )
    result = {
        "split": args.split,
        "method": METHOD,
        "summary": {m: summarise(rows, m) for m in ("rules", "semantic_quotes", "hybrid")},
        "domains": domain_scores(rows, gold),
        "errors": errors,
        "rows": rows,
    }
    path = write_result(args.out or f"topics.{args.split}.json", result)
    print(json.dumps(result["summary"], ensure_ascii=False, indent=1))
    print(f"wrote {path}")
    return result


if __name__ == "__main__":
    main()
