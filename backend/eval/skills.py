"""Skill-mention extraction: the diacritic-aware matcher vs a naive diacritic-folding matcher.

    python -m eval.skills

The naive baseline is what a straightforward implementation does: strip diacritics and lower-case everything,
then look every phrase up in the folded alias index, with no case rule for short aliases. It is the obvious way
to support unaccented Vietnamese, and the comparison shows what it costs ("hoàn toàn" -> "toán", "Ai" -> AI).
"""

from __future__ import annotations

import argparse

from conexus.skills.taxonomy import load_taxonomy, match_skills
from conexus.text import fold
from eval.common import load_gold, prf, table, write_result


def naive(text: str, tax) -> set[str]:
    tokens = fold(text).split()
    out: set[str] = set()
    i = 0
    while i < len(tokens):
        for n in range(min(6, len(tokens) - i), 0, -1):
            hit = tax.alias_index.get(" ".join(tokens[i : i + n]))
            if hit:
                out.update(hit)
                i += n
                break
        else:
            i += 1
    return out


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gold", default="skills.yaml")
    ap.add_argument("--out", default="skills.json")
    args = ap.parse_args(argv)
    gold = load_gold(args.gold)["items"]
    tax = load_taxonomy()
    methods = {
        "diacritic_aware": lambda t: {m.slug for m in match_skills(t, tax)},
        "naive_fold": lambda t: naive(t, tax),
    }
    result: dict = {"items": len(gold), "methods": {}}
    for name, fn in methods.items():
        tp = fp = fn_ = 0
        trap_fp = 0
        errors = []
        for item in gold:
            g, p = set(item["gold"]), fn(item["text"])
            tp += len(g & p)
            fp += len(p - g)
            fn_ += len(g - p)
            if item["kind"] == "trap":
                trap_fp += len(p - g)
            if g != p:
                errors.append({"text": item["text"], "missed": sorted(g - p), "spurious": sorted(p - g)})
        result["methods"][name] = {**prf(tp, fp, fn_), "false_positives_on_trap_sentences": trap_fp, "errors": errors}
    rows = [
        [n, m["precision"], m["recall"], m["f1"], m["tp"], m["fp"], m["fn"], m["false_positives_on_trap_sentences"]]
        for n, m in result["methods"].items()
    ]
    print(table(rows, ["method", "precision", "recall", "f1", "tp", "fp", "fn", "trap_fp"]))
    for n, m in result["methods"].items():
        print(f"\n{n} errors:")
        for e in m["errors"]:
            print(f"  {e['text'][:70]:70}  missed={e['missed']} spurious={e['spurious']}")
    print(f"\nwrote {write_result(args.out, result)}")
    return result


if __name__ == "__main__":
    main()
