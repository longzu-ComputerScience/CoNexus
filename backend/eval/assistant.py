"""Assistant task evaluation: does each representative request reach the right tool, and is the answer grounded?

    python -m eval.assistant              # development set (eval/gold/assistant.yaml)
    python -m eval.assistant assistant_heldout   # held-out set, written before the router was revised

Runs every task in eval/gold/assistant.yaml in-process against the development database:
- direct path (no model): keyword routing to one tool, always measured;
- model path: only when a provider is configured (CONEXUS_LLM_*); otherwise reported as not run, never estimated.
Metrics: tool selection accuracy (the expected tool was called), grounded share (a UI block built from tool data was
returned), tool errors, latency, and for the model path token usage. Needs `python -m conexus.cli dev-fixtures`.
"""

from __future__ import annotations

import time

from sqlalchemy import select

from conexus.assistant import providers, service
from conexus.assistant.tools import Ctx
from conexus.config import get_settings
from conexus.db import session_factory
from conexus.models import User
from eval.common import load_gold, summary_ms, write_result


def run_path(name: str, db, user, gold: dict, call) -> dict:
    rows, times = [], []
    for t in gold["tasks"]:
        ctx = Ctx(
            db=db, user=user if t.get("login") else None, focus_slug=gold["focus_slug"] if t.get("focus") else None
        )
        t0 = time.perf_counter()
        out = call(ctx, t["text"])
        times.append((time.perf_counter() - t0) * 1000)
        used = [x["name"] for x in out["tools"]]
        rows.append(
            {
                "id": t["id"],
                "expected": t["tool"],
                "called": used,
                "correct": t["tool"] in used,
                "grounded": bool(out["blocks"]),
                "tool_errors": sum(1 for x in out["tools"] if not x["ok"]),
                "usage": out.get("usage"),
                "mode": out.get("mode"),
            }
        )
        db.rollback()
    n = len(rows)
    tokens = [r["usage"] for r in rows if r["usage"]]
    return {
        "path": name,
        "tasks": n,
        "tool_selection_accuracy": round(sum(r["correct"] for r in rows) / n, 3),
        "grounded_share": round(sum(r["grounded"] for r in rows) / n, 3),
        # Model path only: how many answers really came from the model rather than the deterministic fallback.
        "answered_by_model": sum(1 for r in rows if r["mode"] == "llm"),
        "tool_errors": sum(r["tool_errors"] for r in rows),
        "latency_ms": summary_ms(times),
        "tokens": {
            "input": sum(u["input_tokens"] for u in tokens),
            "output": sum(u["output_tokens"] for u in tokens),
        }
        if tokens
        else None,
        "misses": [{"id": r["id"], "expected": r["expected"], "called": r["called"]} for r in rows if not r["correct"]],
    }


def main() -> None:
    import sys

    name = sys.argv[1] if len(sys.argv) > 1 else "assistant"
    gold = load_gold(f"{name}.yaml")
    with session_factory()() as db:
        user = db.scalar(select(User).where(User.email == gold["user"]))
        assert user is not None, "load the development fixtures first"
        results = [run_path("direct", db, user, gold, lambda ctx, text: service.direct(ctx, text))]
        s = get_settings()
        if providers.build(s, "primary") is None:
            results.append({"path": "llm", "not_run": "no provider configured on this machine"})
        else:
            results.append(
                run_path(
                    f"llm:{s.llm_provider}:{s.llm_model}",
                    db,
                    user,
                    gold,
                    lambda ctx, text: service.answer(ctx, [{"role": "user", "content": text}]),
                )
            )
    for r in results:
        print(r)
    path = write_result(f"{name}.json", {"gold": f"eval/gold/{name}.yaml", "results": results})
    print("wrote", path)


if __name__ == "__main__":
    main()
