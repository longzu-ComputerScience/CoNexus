"""Shared helpers for the evaluation scripts (run from backend/: `python -m eval.<name>`)."""

from __future__ import annotations

import json
import math
import statistics
from pathlib import Path

import yaml

EVAL_DIR = Path(__file__).resolve().parent
GOLD = EVAL_DIR / "gold"
RESULTS = EVAL_DIR / "results"


def load_gold(name: str) -> dict:
    with open(GOLD / name, encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def write_result(name: str, data: dict, *, exclusive: bool = False) -> Path:
    RESULTS.mkdir(exist_ok=True)
    path = RESULTS / name
    with path.open("x" if exclusive else "w", encoding="utf-8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2, default=str)
    return path


def prf(tp: float, fp: float, fn: float) -> dict:
    p = tp / (tp + fp) if tp + fp else None
    r = tp / (tp + fn) if tp + fn else None
    f = 2 * p * r / (p + r) if p and r else (0.0 if p is not None and r is not None else None)
    return {"precision": _r(p), "recall": _r(r), "f1": _r(f), "tp": _r(tp), "fp": _r(fp), "fn": _r(fn)}


def percentile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    k = (len(s) - 1) * q
    lo, hi = math.floor(k), math.ceil(k)
    return s[lo] if lo == hi else s[lo] + (s[hi] - s[lo]) * (k - lo)


def summary_ms(values: list[float]) -> dict:
    return {
        "n": len(values),
        "p50_ms": _r(percentile(values, 0.5), 1),
        "p95_ms": _r(percentile(values, 0.95), 1),
        "mean_ms": _r(statistics.fmean(values), 1) if values else None,
    }


def _r(x, nd: int = 3):
    return None if x is None else round(x, nd)


def table(rows: list[list], header: list[str]) -> str:
    cells = [[str(c) for c in header]] + [["" if c is None else str(c) for c in r] for r in rows]
    widths = [max(len(r[i]) for r in cells) for i in range(len(header))]
    out = []
    for j, r in enumerate(cells):
        out.append("  ".join(c.ljust(widths[i]) for i, c in enumerate(r)))
        if j == 0:
            out.append("  ".join("-" * w for w in widths))
    return "\n".join(out)
