"""Suggested roles against eval/gold/roles.yaml, on the catalog of the configured database. Read-only.

    python -m eval.roles [--out name.json]

precision  suggested roles a team for that competition could use (must or ok);
recall     roles the work cannot do without that were suggested;
empty      competitions that staff nothing (a quiz, a talent show) for which nothing is suggested;
clean      competitions with every must role and no wrong one.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import yaml
from sqlalchemy import select

from conexus.competitions.roles import suggest
from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.db import session_factory
from conexus.models import Competition
from eval.common import write_result

GOLD = Path(__file__).parent / "gold" / "roles.yaml"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    args = ap.parse_args()
    rows, good, given, hit, need, none_ok, none = [], 0, 0, 0, 0, 0, 0
    with session_factory()() as db:
        for g in yaml.safe_load(GOLD.read_text(encoding="utf-8")):
            c = db.scalar(select(Competition).where(Competition.slug.like(g["slug"] + "%")).limit(1))
            if c is None:
                print("not in this catalog:", g["slug"])
                continue
            got = [s.role_key for s in suggest(c, CATEGORY_LABELS_VI)]
            must, ok = set(g["must"]), set(g["must"]) | set(g.get("ok", []))
            wrong, missed = [r for r in got if r not in ok], sorted(must - set(got))
            given += len(got)
            good += len(got) - len(wrong)
            need += len(must)
            hit += len(must) - len(missed)
            if not must:
                none += 1
                none_ok += not got
            rows.append({"slug": c.slug[:60], "got": got, "wrong": wrong, "missed": missed})
    out = {
        "competitions": len(rows),
        "precision": round(good / max(1, given), 3),
        "recall": round(hit / max(1, need), 3),
        "empty": f"{none_ok}/{none}",
        "clean": f"{sum(not r['wrong'] and not r['missed'] for r in rows)}/{len(rows)}",
    }
    for r in rows:
        if r["wrong"] or r["missed"]:
            print(f"{r['slug']:60} got {','.join(r['got']) or '-'} | wrong {r['wrong']} | missed {r['missed']}")
    print(out)
    if args.out:
        write_result(args.out, {**out, "rows": rows})


if __name__ == "__main__":
    main()
