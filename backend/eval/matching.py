"""Team-matching benchmark on SYNTHETIC instances built from the real skill taxonomy.

    python -m eval.matching [--instances 40] [--seed 2026]

No real students are involved: candidates are generated from the taxonomy's role templates with random evidence
strengths, preferences and availability. The numbers say how the solvers behave on this generator, not how well
CoNexus matches real people (that needs outcome data the project does not have).

Methods
  random      k random eligible candidates, roles assigned optimally afterwards
  keyword     top-k by number of exactly-matching required skills (ignores strength, taxonomy and overlap)
  similarity  top-k by cosine similarity between the required-skill vector and the candidate's skill vector
  greedy      engine.solve_greedy: adds the candidate/role with the best marginal objective
  cpsat       engine.solve_cpsat: CP-SAT model of the same objective
  exhaustive  engine.solve_exhaustive (small instances only): the true optimum, used to measure the gap
Every method is scored with the same engine.evaluate(), plus objective-independent metrics: weighted coverage
of required skills, share of critical skills covered at >= 0.5 credit, and mean candidate preference.
"""

from __future__ import annotations

import argparse
import math
import random
import statistics
import time
import uuid
from dataclasses import replace

from conexus.matching.engine import (
    MIN_FIT,
    Person,
    Problem,
    Role,
    Weights,
    assign_roles,
    candidate_preference,
    evaluate,
    solve_cpsat,
    solve_exhaustive,
    solve_greedy,
)
from conexus.skills.taxonomy import load_taxonomy
from eval.common import summary_ms, table, write_result

STRENGTH = [0.35, 0.45, 0.55, 0.8, 0.95]  # claimed .. demonstrated (internal weights, never shown to users)
GOALS = ["win", "learn", "network", "portfolio"]


class Generator:
    def __init__(self, seed: int):
        self.rng = random.Random(seed)
        self.tax = load_taxonomy()
        self.slugs = sorted(self.tax.skills)
        self.sid = {s: i + 1 for i, s in enumerate(self.slugs)}
        self.roles = list(self.tax.roles.values())
        related = {}
        for a, b, w in self.tax.related:
            related[(a, b)] = related[(b, a)] = w
        self.related = related

    def relations(self, have: set[int], need: set[int]) -> dict[tuple[int, int], float]:
        """Same rules as matching.build.relations, computed from the taxonomy file instead of the database."""
        inv = {v: k for k, v in self.sid.items()}
        out = {}
        for q in have:
            qs = inv[q]
            anc_q = set(self.tax.ancestors(qs))
            for s in need:
                if q == s:
                    continue
                ss = inv[s]
                if ss in anc_q:
                    out[(q, s)] = 0.85
                elif qs in set(self.tax.ancestors(ss)):
                    out[(q, s)] = 0.4
                elif (qs, ss) in self.related:
                    out[(q, s)] = round(0.8 * self.related[(qs, ss)], 3)
        return out

    def person(self, name: str, template, noise: int) -> Person:
        rng = self.rng
        skills: dict[int, float] = {}
        for slug in template.skills:
            if rng.random() < 0.65:
                kids = self.tax.children.get(slug, [])
                pick = rng.choice(kids) if kids and rng.random() < 0.5 else slug
                skills[self.sid[pick]] = rng.choice(STRENGTH)
        for slug in rng.sample(self.slugs, noise):
            skills.setdefault(self.sid[slug], rng.choice(STRENGTH))
        return Person(
            user_id=uuid.UUID(int=rng.getrandbits(128)),
            name=name,
            skills=skills,
            desired_roles=[template.key] if rng.random() < 0.7 else [],
            goals=rng.sample(GOALS, rng.randint(1, 2)) if rng.random() < 0.8 else [],
            availability="".join("1" if rng.random() < 0.4 else "0" for _ in range(21)),
            eligibility="unknown" if rng.random() < 0.15 else "eligible",
        )

    def problem(self, pool: int) -> Problem:
        rng = self.rng
        templates = rng.sample(self.roles, rng.randint(3, 4))
        imp = {"critical": 3.0, "important": 2.0, "nice": 1.0}
        roles = [
            Role(f"r{i}", t.name_en, rng.choice([1, 1, 2]), {self.sid[s]: imp[v] for s, v in t.skills.items()}, t.key)
            for i, t in enumerate(templates)
        ]
        owner = self.person("owner", templates[0], 1)
        roles[0] = replace(roles[0], slots=max(1, roles[0].slots))
        k = min(sum(r.slots for r in roles) - 1, rng.randint(2, 4))
        cands = []
        for i in range(pool):
            t = rng.choice(templates) if rng.random() < 0.5 else rng.choice(self.roles)
            cands.append(self.person(f"c{i}", t, rng.randint(0, 3)))
        need = {s for r in roles for s in r.skills}
        have = {s for p in [owner, *cands] for s in p.skills}
        prob = Problem(roles, [owner], cands, k, self.relations(have, need), team_goals=rng.sample(GOALS, 2))
        # The owner already holds the first role.
        prob.roles[0] = replace(prob.roles[0], slots=prob.roles[0].slots)
        return prob


# ------------------------------------------------------------------------------------------------ baselines
def _eligible(prob: Problem) -> list[Person]:
    return [c for c in prob.candidates if c.eligibility != "ineligible"]


def _finish(prob: Problem, people: list[Person]) -> list:
    chosen, _over = assign_roles(prob, people)
    return chosen


def solve_random(prob: Problem, rng: random.Random) -> list:
    pool = _eligible(prob)
    return _finish(prob, rng.sample(pool, min(prob.k, len(pool))))


def solve_keyword(prob: Problem) -> list:
    need = set(prob.required)
    ranked = sorted(_eligible(prob), key=lambda c: (-len(need & set(c.skills)), c.name))
    return _finish(prob, ranked[: prob.k])


def solve_similarity(prob: Problem) -> list:
    need = prob.required

    def cos(c: Person) -> float:
        dot = sum(w * c.skills.get(s, 0.0) for s, w in need.items())
        na = math.sqrt(sum(w * w for w in need.values()))
        nb = math.sqrt(sum(v * v for v in c.skills.values())) or 1.0
        return dot / (na * nb)

    ranked = sorted(_eligible(prob), key=lambda c: (-cos(c), c.name))
    return _finish(prob, ranked[: prob.k])


# ------------------------------------------------------------------------------------------------ metrics
def metrics(prob: Problem, chosen: list) -> dict:
    full = Problem(prob.roles, prob.members, prob.candidates, prob.k, prob.relations, prob.team_goals)
    ev = evaluate(full, chosen)
    critical = [s for s, w in full.required.items() if w >= 3.0]
    crit_cov = sum(1 for s in critical if ev["per_skill"][s] >= 0.5) / len(critical) if critical else 1.0
    prefs = [candidate_preference(a.person, a.role, full) for a in chosen]
    return {
        "objective": ev["objective"],
        "coverage": ev["coverage"],
        "critical_covered": round(crit_cov, 4),
        "preference": round(statistics.fmean(prefs), 4) if prefs else 0.0,
        "low_fit_picks": sum(1 for a in chosen if a.fit < MIN_FIT),
        "size": len(chosen),
    }


def run(instances: int, seed: int, pools: list[int], exhaustive_max_pool: int) -> dict:
    gen = Generator(seed)
    rng = random.Random(seed + 1)
    rows: dict[tuple[int, str], list[dict]] = {}
    times: dict[tuple[int, str], list[float]] = {}
    gaps: dict[tuple[int, str], list[float]] = {}
    optimal_hits: dict[tuple[int, str], int] = {}
    ablation: dict[str, list[dict]] = {}
    for pool in pools:
        for _ in range(instances):
            prob = gen.problem(pool)
            results = {}
            for name in ("random", "keyword", "similarity", "greedy", "cpsat"):
                t0 = time.perf_counter()
                if name == "random":
                    chosen = solve_random(prob, rng)
                elif name == "keyword":
                    chosen = solve_keyword(prob)
                elif name == "similarity":
                    chosen = solve_similarity(prob)
                elif name == "greedy":
                    chosen = solve_greedy(prob).chosen
                else:
                    chosen = solve_cpsat(prob, time_limit_s=5.0, workers=4).chosen
                times.setdefault((pool, name), []).append((time.perf_counter() - t0) * 1000)
                results[name] = metrics(prob, chosen)
                rows.setdefault((pool, name), []).append(results[name])
            if pool <= exhaustive_max_pool:
                t0 = time.perf_counter()
                ex = solve_exhaustive(prob)
                times.setdefault((pool, "exhaustive"), []).append((time.perf_counter() - t0) * 1000)
                if ex.status == "optimal":
                    opt = metrics(prob, ex.chosen)
                    rows.setdefault((pool, "exhaustive"), []).append(opt)
                    for name, m in results.items():
                        gap = (opt["objective"] - m["objective"]) / opt["objective"] if opt["objective"] else 0.0
                        gaps.setdefault((pool, name), []).append(gap)
                        optimal_hits[(pool, name)] = optimal_hits.get((pool, name), 0) + (gap <= 1e-6)
            if pool == pools[len(pools) // 2]:
                # Ablation: solve with a term removed, score with the full objective and metrics.
                variants = {
                    "full": prob,
                    "no_reciprocity": replace_weights(prob, reciprocity=0.0),
                    "no_availability": replace_weights(prob, availability=0.0),
                    "no_taxonomy_credit": Problem(
                        prob.roles, prob.members, prob.candidates, prob.k, {}, prob.team_goals
                    ),
                    "coverage_only": replace_weights(
                        prob, role_fit=0.0, reciprocity=0.0, availability=0.0, unknown_penalty=0.0
                    ),
                }
                for vname, vprob in variants.items():
                    sol = solve_cpsat(vprob, time_limit_s=5.0, workers=4)
                    ablation.setdefault(vname, []).append(metrics(prob, sol.chosen))

    def mean(vals: list[dict], key: str) -> float:
        return round(statistics.fmean(v[key] for v in vals), 4) if vals else None

    summary = []
    for (pool, name), vals in sorted(rows.items(), key=lambda kv: (kv[0][0], _ORDER.index(kv[0][1]))):
        g = gaps.get((pool, name))
        summary.append(
            {
                "pool": pool,
                "method": name,
                "instances": len(vals),
                "objective": mean(vals, "objective"),
                "coverage": mean(vals, "coverage"),
                "critical_covered": mean(vals, "critical_covered"),
                "preference": mean(vals, "preference"),
                "low_fit_picks_per_team": mean(vals, "low_fit_picks"),
                "optimal_share": round(optimal_hits.get((pool, name), 0) / len(g), 3) if g else None,
                "mean_gap": round(statistics.fmean(g), 4) if g else None,
                "max_gap": round(max(g), 4) if g else None,
                **{k: v for k, v in summary_ms(times[(pool, name)]).items() if k != "n"},
            }
        )
    abl = [
        {
            "variant": v,
            "objective": mean(vals, "objective"),
            "coverage": mean(vals, "coverage"),
            "critical_covered": mean(vals, "critical_covered"),
            "preference": mean(vals, "preference"),
        }
        for v, vals in ablation.items()
    ]
    return {"seed": seed, "instances_per_pool": instances, "pools": pools, "summary": summary, "ablation": abl}


_ORDER = ["random", "keyword", "similarity", "greedy", "cpsat", "exhaustive"]


def replace_weights(prob: Problem, **kw) -> Problem:
    w = Weights(**{**prob.weights.__dict__, **kw})
    return Problem(prob.roles, prob.members, prob.candidates, prob.k, prob.relations, prob.team_goals, weights=w)


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--instances", type=int, default=40)
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--pools", default="10,20,60")
    ap.add_argument("--exhaustive-max-pool", type=int, default=20)
    args = ap.parse_args(argv)
    res = run(args.instances, args.seed, [int(x) for x in args.pools.split(",")], args.exhaustive_max_pool)
    cols = [
        "pool",
        "method",
        "objective",
        "coverage",
        "critical_covered",
        "preference",
        "low_fit_picks_per_team",
        "optimal_share",
        "mean_gap",
        "p50_ms",
        "p95_ms",
    ]
    print(table([[r[c] for c in cols] for r in res["summary"]], cols))
    print()
    acols = ["variant", "objective", "coverage", "critical_covered", "preference"]
    print(table([[r[c] for c in acols] for r in res["ablation"]], acols))
    print(f"\nwrote {write_result('matching.json', res)}")
    return res


if __name__ == "__main__":
    main()
