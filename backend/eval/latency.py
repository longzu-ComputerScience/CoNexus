"""API latency (p50/p95) against a running local API, sequential requests, after warm-up.

    python -m eval.latency [--base http://127.0.0.1:8010] [--n 40]

Needs the development fixtures (`python -m conexus.cli dev-fixtures`) for the signed-in composer calls. It creates
one temporary team for the fixture user and disbands it afterwards. Numbers are wall-clock times measured by the
client on the same machine: a laptop, one uvicorn worker, no reverse proxy. They are not production figures.
"""

from __future__ import annotations

import argparse
import platform
import time

import httpx

from conexus.devdata import DEV_PASSWORD
from eval.common import summary_ms, table, write_result

HEADERS = {"X-Requested-With": "conexus"}


def timed(client: httpx.Client, method: str, url: str, n: int, warmup: int = 5, **kw) -> list[float]:
    for _ in range(warmup):
        client.request(method, url, **kw).raise_for_status()
    out = []
    for _ in range(n):
        t0 = time.perf_counter()
        r = client.request(method, url, **kw)
        out.append((time.perf_counter() - t0) * 1000)
        r.raise_for_status()
    return out


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8010")
    ap.add_argument("--n", type=int, default=40)
    ap.add_argument("--email", default="ngochan@example.com")
    args = ap.parse_args(argv)
    c = httpx.Client(base_url=args.base, headers=HEADERS, timeout=30)
    results: dict[str, list[float]] = {}

    listing = c.get("/api/competitions").json()
    slug = listing["items"][0]["slug"]
    results["GET /api/competitions (browse)"] = timed(c, "GET", "/api/competitions", args.n)
    for q in ("cuộc thi khởi nghiệp online", "hackathon AI miễn phí cho sinh viên", "thiet ke do hoa"):
        results[f"GET /api/competitions?q={q}"] = timed(c, "GET", "/api/competitions", args.n, params={"q": q})
    results["GET /api/competitions/{slug}"] = timed(c, "GET", f"/api/competitions/{slug}", args.n)
    results["GET /api/skills?q=pyth"] = timed(c, "GET", "/api/skills", args.n, params={"q": "pyth"})

    c.post("/api/auth/login", json={"email": args.email, "password": DEV_PASSWORD}).raise_for_status()
    team_id = None
    try:
        comp = next(
            (
                it["slug"]
                for it in listing["items"]
                if c.get(f"/api/competitions/{it['slug']}/pool").status_code == 200
                and c.get(f"/api/competitions/{it['slug']}/pool").json().get("people")
            ),
            None,
        )
        if comp is None:
            raise SystemExit("no competition with a visible pool; run `python -m conexus.cli dev-fixtures` first")
        for t in c.get("/api/me/teams").json()["teams"]:
            if t["competition"]["slug"] == comp:
                c.post(f"/api/teams/{t['id']}/leave")
        team = c.post(
            "/api/teams",
            json={"competition_slug": comp, "name": "Latency probe", "max_members": 4, "use_suggested_roles": True},
        )
        team.raise_for_status()
        team_id = team.json()["id"]
        results["GET /api/teams/{id}/composer"] = timed(c, "GET", f"/api/teams/{team_id}/composer", args.n)
        pool = c.get(f"/api/teams/{team_id}/composer").json()
        picks = [p["user_id"] for p in (pool.get("candidates") or [])[:2]]
        results["POST composer/evaluate (2 picked)"] = timed(
            c, "POST", f"/api/teams/{team_id}/composer/evaluate", args.n, json={"candidate_ids": picks}
        )
        results["POST composer/optimize (3 alternatives)"] = timed(
            c,
            "POST",
            f"/api/teams/{team_id}/composer/optimize",
            max(10, args.n // 4),
            warmup=2,
            json={"alternatives": 3},
        )
    finally:
        if team_id:
            c.post(f"/api/teams/{team_id}/leave")

    rows = [{"endpoint": k, **summary_ms(v)} for k, v in results.items()]
    out = {
        "machine": {"platform": platform.platform(), "python": platform.python_version()},
        "note": "sequential, client-side wall time, local single uvicorn worker, after warm-up",
        "rows": rows,
    }
    print(
        table(
            [[r["endpoint"], r["n"], r["p50_ms"], r["p95_ms"], r["mean_ms"]] for r in rows],
            ["endpoint", "n", "p50_ms", "p95_ms", "mean_ms"],
        )
    )
    print(f"\nwrote {write_result('latency.json', out)}")
    return out


if __name__ == "__main__":
    main()
