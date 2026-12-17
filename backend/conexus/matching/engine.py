"""Team composition engine (pure Python, no database).

Objective (identical for every solver, and the source of every chart and explanation):

  J(T) = a * SkillCoverage(T) + b * mean RoleFit + c * mean Reciprocity + d * mean Availability
         - e * (share of selected candidates whose eligibility is unknown)

  credit(p, s)      = max over p's skills q of support(q) * rel(q, s)
                       rel = 1 (same), 0.85 (q is a narrower skill of s), 0.4 (q is broader than s),
                       0.8 * related-weight (taxonomy "related"), else 0
  RoleFit(p, r)     = sum_s w_rs * credit(p, s) / sum_s w_rs              (one role per person)
  SkillCoverage(T)  = sum_s W_s * max_{m in T} credit(m, s) / sum_s W_s   (W_s = max weight over roles)
  Reciprocity(p, r) = harmonic mean of RoleFit(p, r) and the candidate-side preference for (team, role)
  Availability(p)   = overlap of p's weekly slots with slots shared by the current members (0.5 if unknown),
                      scaled by min(1, RoleFit / 0.5) so schedule overlap never outweighs relevance

Means are taken over the k slots being filled, so leaving a slot empty costs the role/reciprocity terms.
Hard constraints: at most k new members, at most `slots` people per role, one role per person, a minimum
RoleFit of MIN_FIT for any suggested assignment, forced inclusions/exclusions; ineligible or blocked candidates
never enter the pool.
"""

from __future__ import annotations

import itertools
import math
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field

IMPORTANCE_WEIGHT = {"critical": 3.0, "important": 2.0, "nice": 1.0}
MIN_FIT = 0.15  # below this a person brings almost nothing to the role; the solver will not propose it


@dataclass(frozen=True)
class Weights:
    coverage: float = 0.5
    role_fit: float = 0.25
    reciprocity: float = 0.15
    availability: float = 0.1
    unknown_penalty: float = 0.05


@dataclass
class Role:
    key: str
    title: str
    slots: int
    skills: dict[int, float]  # skill_id -> importance weight
    role_key: str | None = None  # taxonomy role template, used for candidate preferences


@dataclass
class Person:
    user_id: uuid.UUID
    name: str
    skills: dict[int, float]  # skill_id -> support weight (evidence strength, not proficiency)
    strength: dict[int, str] = field(default_factory=dict)  # skill_id -> strongest evidence label
    desired_roles: list[str] = field(default_factory=list)
    goals: list[str] = field(default_factory=list)
    work_mode: str = "any"
    availability: str | None = None
    weekly_hours: int | None = None
    eligibility: str = "eligible"
    institution_id: uuid.UUID | None = None
    role_key: str | None = None  # existing members: assigned team role key


@dataclass
class Problem:
    roles: list[Role]
    members: list[Person]
    candidates: list[Person]
    k: int
    relations: dict[tuple[int, int], float]  # (have_skill, required_skill) -> rel in (0, 1]
    team_goals: list[str] = field(default_factory=list)
    team_mode: str | None = None
    weights: Weights = field(default_factory=Weights)
    include: set[uuid.UUID] = field(default_factory=set)
    exclude: set[uuid.UUID] = field(default_factory=set)

    def __post_init__(self) -> None:
        self.required: dict[int, float] = {}
        for r in self.roles:
            for s, w in r.skills.items():
                self.required[s] = max(self.required.get(s, 0.0), w)
        self._credit: dict[tuple[uuid.UUID, int], float] = {}

    def credit(self, p: Person, s: int) -> float:
        key = (p.user_id, s)
        if key not in self._credit:
            best = 0.0
            for q, sup in p.skills.items():
                rel = 1.0 if q == s else self.relations.get((q, s), 0.0)
                if rel:
                    best = max(best, sup * rel)
            self._credit[key] = best
        return self._credit[key]

    def role_fit(self, p: Person, r: Role) -> float:
        tot = sum(r.skills.values())
        if not tot:
            return 0.0
        return sum(w * self.credit(p, s) for s, w in r.skills.items()) / tot

    def base_coverage(self) -> dict[int, float]:
        return {s: max((self.credit(m, s) for m in self.members), default=0.0) for s in self.required}


# ----------------------------------------------------------------------------------------------- components
def _bits(a: str | None) -> set[int]:
    return {i for i, ch in enumerate(a or "") if ch == "1"}


def availability_score(p: Person, members: list[Person]) -> float | None:
    mine = _bits(p.availability)
    known = [_bits(m.availability) for m in members if m.availability]
    if not mine or not known:
        return None
    shared = set.intersection(*known) if known else set()
    target = shared if shared else set.union(*known)
    if not target:
        return 0.0
    return len(mine & target) / len(target)


def candidate_preference(p: Person, role: Role, prob: Problem) -> float:
    """How well the (team, role) matches what the candidate said they want. 0.5 means 'no stated preference'."""
    parts = []
    if p.desired_roles:
        parts.append(1.0 if role.role_key and role.role_key in p.desired_roles else 0.25)
    if p.goals and prob.team_goals:
        inter = len(set(p.goals) & set(prob.team_goals))
        parts.append(inter / len(set(p.goals) | set(prob.team_goals)) if inter else 0.2)
    if p.work_mode != "any" and prob.team_mode and prob.team_mode != "any":
        parts.append(1.0 if p.work_mode == prob.team_mode or "hybrid" in (p.work_mode, prob.team_mode) else 0.3)
    return sum(parts) / len(parts) if parts else 0.5


def harmonic(a: float, b: float) -> float:
    return 0.0 if a <= 0 or b <= 0 else 2 * a * b / (a + b)


@dataclass
class Assignment:
    person: Person
    role: Role
    fit: float
    preference: float
    reciprocity: float
    availability: float | None


def assignment(prob: Problem, p: Person, r: Role) -> Assignment:
    fit = prob.role_fit(p, r)
    pref = candidate_preference(p, r, prob)
    return Assignment(p, r, fit, pref, harmonic(fit, pref), availability_score(p, prob.members))


def availability_term(a: Assignment) -> float:
    av = a.availability if a.availability is not None else 0.5
    return av * min(1.0, a.fit / 0.5)


def evaluate(prob: Problem, chosen: list[Assignment]) -> dict:
    """Objective value and its parts for members + chosen assignments."""
    w = prob.weights
    team = prob.members + [a.person for a in chosen]
    tot_w = sum(prob.required.values()) or 1.0
    per_skill = {s: max((prob.credit(m, s) for m in team), default=0.0) for s in prob.required}
    coverage = sum(prob.required[s] * v for s, v in per_skill.items()) / tot_w
    k = max(prob.k, 1)
    fit = sum(a.fit for a in chosen) / k
    rec = sum(a.reciprocity for a in chosen) / k
    av = sum(availability_term(a) for a in chosen) / k
    unknown = sum(1 for a in chosen if a.person.eligibility == "unknown") / k
    j = (
        w.coverage * coverage
        + w.role_fit * fit
        + w.reciprocity * rec
        + w.availability * av
        - w.unknown_penalty * unknown
    )
    return {
        "objective": round(j, 4),
        "coverage": round(coverage, 4),
        "role_fit": round(fit, 4),
        "reciprocity": round(rec, 4),
        "availability": round(av, 4),
        "unknown_share": round(unknown, 4),
        "per_skill": per_skill,
    }


def _role_capacity(prob: Problem) -> dict[str, int]:
    cap = {r.key: r.slots for r in prob.roles}
    for m in prob.members:
        if m.role_key in cap:
            cap[m.role_key] = max(0, cap[m.role_key] - 1)
    return cap


# ----------------------------------------------------------------------------------------------- solvers
@dataclass
class Solution:
    method: str
    status: str  # optimal | feasible | infeasible | empty
    chosen: list[Assignment]
    score: dict
    runtime_ms: float
    note: str | None = None


def _pool(prob: Problem) -> list[Person]:
    return [c for c in prob.candidates if c.user_id not in prob.exclude and c.eligibility != "ineligible"]


def solve_greedy(prob: Problem) -> Solution:
    t0 = time.perf_counter()
    cap = _role_capacity(prob)
    pool = _pool(prob)
    chosen: list[Assignment] = []
    used: set[uuid.UUID] = set()
    # Forced inclusions first, each into its best open role.
    for c in pool:
        if c.user_id in prob.include:
            opts = [assignment(prob, c, r) for r in prob.roles if cap[r.key] > 0]
            if not opts:
                return Solution(
                    "greedy", "infeasible", [], evaluate(prob, []), _ms(t0), "no open role for a required candidate"
                )
            best = max(opts, key=lambda a: evaluate(prob, chosen + [a])["objective"])
            chosen.append(best)
            used.add(c.user_id)
            cap[best.role.key] -= 1
    current = evaluate(prob, chosen)["objective"]
    while len(chosen) < prob.k:
        best, best_val = None, current
        for c in pool:
            if c.user_id in used:
                continue
            for r in prob.roles:
                if cap[r.key] <= 0:
                    continue
                a = assignment(prob, c, r)
                if a.fit < MIN_FIT:
                    continue
                val = evaluate(prob, chosen + [a])["objective"]
                if val > best_val + 1e-9:
                    best, best_val = a, val
        if best is None:
            break
        chosen.append(best)
        used.add(best.person.user_id)
        cap[best.role.key] -= 1
        current = best_val
    status = "feasible" if chosen else "empty"
    return Solution("greedy", status, chosen, evaluate(prob, chosen), _ms(t0))


def solve_exhaustive(prob: Problem, max_states: int = 2_000_000) -> Solution:
    """Exact search over all candidate subsets and role assignments; for verification on small instances."""
    t0 = time.perf_counter()
    cap = _role_capacity(prob)
    pool = _pool(prob)
    best: list[Assignment] = []
    best_val = evaluate(prob, [])["objective"] if not prob.include else -math.inf
    states = 0
    roles = [r for r in prob.roles if cap[r.key] > 0]
    for size in range(0, min(prob.k, len(pool)) + 1):
        for subset in itertools.combinations(pool, size):
            ids = {c.user_id for c in subset}
            if not prob.include <= ids:
                continue
            for roles_choice in itertools.product(roles, repeat=size):
                states += 1
                if states > max_states:
                    return Solution("exhaustive", "aborted", best, evaluate(prob, best), _ms(t0), "state limit")
                counts: dict[str, int] = {}
                ok = True
                for r in roles_choice:
                    counts[r.key] = counts.get(r.key, 0) + 1
                    if counts[r.key] > cap[r.key]:
                        ok = False
                        break
                if not ok:
                    continue
                chosen = [assignment(prob, c, r) for c, r in zip(subset, roles_choice, strict=True)]
                if any(a.fit < MIN_FIT and a.person.user_id not in prob.include for a in chosen):
                    continue
                val = evaluate(prob, chosen)["objective"]
                if val > best_val + 1e-12:
                    best, best_val = chosen, val
    if best_val == -math.inf:
        return Solution("exhaustive", "infeasible", [], evaluate(prob, []), _ms(t0))
    return Solution("exhaustive", "optimal", best, evaluate(prob, best), _ms(t0))


SCALE = 10_000


def warm() -> None:
    """Load the solver ahead of its first use: importing it takes seconds, and opening the composer comes before asking
    it for a plan. Runs in the background and does nothing once the solver is loaded or being loaded."""
    if "ortools.sat.python.cp_model" not in sys.modules:
        threading.Thread(target=_load_solver, name="solver-warm-up", daemon=True).start()


def _load_solver() -> None:
    from ortools.sat.python import cp_model  # noqa: F401


def solve_cpsat(
    prob: Problem, *, time_limit_s: float = 2.0, avoid: list[set[uuid.UUID]] | None = None, workers: int = 8
) -> Solution:
    """Exact MILP-style model on CP-SAT. Coverage max() is linearised with one 'provider' indicator per skill."""
    from ortools.sat.python import cp_model

    t0 = time.perf_counter()
    cap = _role_capacity(prob)
    pool = _pool(prob)
    roles = [r for r in prob.roles if cap[r.key] > 0]
    w = prob.weights
    k = max(prob.k, 1)
    m = cp_model.CpModel()
    x = {(i, j): m.NewBoolVar(f"x{i}_{j}") for i in range(len(pool)) for j in range(len(roles))}
    sel = [m.NewBoolVar(f"sel{i}") for i in range(len(pool))]
    for i, c in enumerate(pool):
        m.Add(sum(x[i, j] for j in range(len(roles))) == sel[i])
        if c.user_id in prob.include:
            m.Add(sel[i] == 1)
    for j, r in enumerate(roles):
        m.Add(sum(x[i, j] for i in range(len(pool))) <= cap[r.key])
    m.Add(sum(sel) <= prob.k)
    for banned in avoid or []:
        idx = [i for i, c in enumerate(pool) if c.user_id in banned]
        if idx and len(idx) == len(banned):
            m.Add(sum(sel[i] for i in idx) <= len(idx) - 1)

    base = prob.base_coverage()
    tot_w = sum(prob.required.values()) or 1.0
    terms = []
    for s, ws in prob.required.items():
        gains = [(i, prob.credit(c, s) - base[s]) for i, c in enumerate(pool) if prob.credit(c, s) > base[s] + 1e-9]
        if not gains:
            continue
        u = {i: m.NewBoolVar(f"u{s}_{i}") for i, _ in gains}
        m.Add(sum(u.values()) <= 1)
        for i, g in gains:
            m.Add(u[i] <= sel[i])
            terms.append(int(round(w.coverage * ws / tot_w * g * SCALE)) * u[i])
    for (i, j), var in x.items():
        a = assignment(prob, pool[i], roles[j])
        if a.fit < MIN_FIT and pool[i].user_id not in prob.include:
            m.Add(var == 0)
            continue
        unknown = 1.0 if pool[i].eligibility == "unknown" else 0.0
        coef = (
            w.role_fit * a.fit
            + w.reciprocity * a.reciprocity
            + w.availability * availability_term(a)
            - w.unknown_penalty * unknown
        ) / k
        terms.append(int(round(coef * SCALE)) * var)
    m.Maximize(sum(terms))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit_s
    solver.parameters.num_workers = workers
    status = solver.Solve(m)
    name = {
        cp_model.OPTIMAL: "optimal",
        cp_model.FEASIBLE: "feasible",
        cp_model.INFEASIBLE: "infeasible",
        cp_model.MODEL_INVALID: "invalid",
        cp_model.UNKNOWN: "timeout",
    }[status]
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return Solution(
            "cpsat",
            name,
            [],
            evaluate(prob, []),
            _ms(t0),
            "no feasible composition under the current constraints" if name == "infeasible" else name,
        )
    chosen = [assignment(prob, pool[i], roles[j]) for (i, j), var in x.items() if solver.Value(var)]
    return Solution("cpsat", name, chosen, evaluate(prob, chosen), _ms(t0))


def assign_roles(
    prob: Problem, people: list[Person], fixed: dict[uuid.UUID, str] | None = None
) -> tuple[list[Assignment], list[str]]:
    """Best role for each hand-picked person (exhaustive; scenarios are small). Returns assignments and the titles
    of roles that had to exceed their open slots because the user asked for more people than the role allows."""
    fixed = fixed or {}
    cap = _role_capacity(prob)
    roles = [r for r in prob.roles]
    by_key = {r.key: r for r in roles}
    free = [p for p in people if p.user_id not in fixed]
    best, best_val, best_over = None, -math.inf, []
    for combo in itertools.product(roles, repeat=len(free)):
        chosen, counts = [], {}
        it = iter(combo)
        for p in people:
            r = by_key.get(fixed[p.user_id]) if p.user_id in fixed else next(it)
            if r is None:
                r = next(iter(roles))
            counts[r.key] = counts.get(r.key, 0) + 1
            chosen.append(assignment(prob, p, r))
        over = [by_key[k].title for k, n in counts.items() if n > cap.get(k, 0)]
        val = evaluate(prob, chosen)["objective"] - 10.0 * len(over)
        if val > best_val:
            best, best_val, best_over = chosen, val, over
    return best or [], best_over


def alternatives(prob: Problem, n: int = 3, time_limit_s: float = 1.5) -> list[Solution]:
    """Best composition plus up to n-1 next-best compositions with a different set of people."""
    out: list[Solution] = []
    banned: list[set[uuid.UUID]] = []
    for _ in range(n):
        sol = solve_cpsat(prob, time_limit_s=time_limit_s, avoid=banned)
        if sol.status not in ("optimal", "feasible") or not sol.chosen:
            if not out:
                # Fall back to greedy so the user still gets a usable answer and a clear status.
                g = solve_greedy(prob)
                g.note = f"cpsat status: {sol.status}"
                out.append(g)
            break
        out.append(sol)
        banned.append({a.person.user_id for a in sol.chosen})
    return out


def _ms(t0: float) -> float:
    return round((time.perf_counter() - t0) * 1000, 2)


# ----------------------------------------------------------------------------------------------- explain
def rank_candidates(prob: Problem, limit: int = 20) -> list[dict]:
    """Marginal value of adding each candidate (in their best open role) to the current team."""
    cap = _role_capacity(prob)
    base = evaluate(prob, [])
    out = []
    for c in _pool(prob):
        opts = [assignment(prob, c, r) for r in prob.roles if cap[r.key] > 0]
        if not opts:
            continue
        best = max(opts, key=lambda a: evaluate(prob, [a])["objective"])
        after = evaluate(prob, [best])
        gains = {s: after["per_skill"][s] - base["per_skill"][s] for s in prob.required}
        out.append(
            {
                "person": c,
                "assignment": best,
                "objective_gain": round(after["objective"] - base["objective"], 4),
                "coverage_gain": round(after["coverage"] - base["coverage"], 4),
                "skill_gains": {s: round(g, 3) for s, g in gains.items() if g > 0.01},
            }
        )
    out.sort(key=lambda d: -d["objective_gain"])
    return out[:limit]


def explain(prob: Problem, sol: Solution, skill_names: dict[int, str]) -> dict:
    before = evaluate(prob, [])
    after = sol.score
    gaps = [
        {"skill_id": s, "name": skill_names.get(s, str(s)), "coverage": round(v, 3), "weight": prob.required[s]}
        for s, v in after["per_skill"].items()
        if v < 0.5
    ]
    gaps.sort(key=lambda g: (-g["weight"], g["coverage"]))
    added = []
    for a in sol.chosen:
        top = sorted(((s, prob.credit(a.person, s), w) for s, w in a.role.skills.items()), key=lambda t: -(t[1] * t[2]))
        added.append(
            {
                "user_id": str(a.person.user_id),
                "name": a.person.name,
                "role": a.role.title,
                "role_key": a.role.key,
                "role_fit": round(a.fit, 3),
                "preference": round(a.preference, 3),
                "availability": None if a.availability is None else round(a.availability, 3),
                "eligibility": a.person.eligibility,
                "skills_brought": [
                    {
                        "skill_id": s,
                        "name": skill_names.get(s, str(s)),
                        "credit": round(cr, 3),
                        "evidence": _evidence_for(a.person, s, prob),
                    }
                    for s, cr, _ in top
                    if cr >= 0.3
                ][:6],
                "skills_missing_for_role": [skill_names.get(s, str(s)) for s, cr, _ in top if cr < 0.3],
            }
        )
    unknowns = [x["name"] for x in added if x["eligibility"] == "unknown"]
    unknowns += [x["name"] for x in added if x["availability"] is None]
    return {
        "status": sol.status,
        "method": sol.method,
        "runtime_ms": sol.runtime_ms,
        "note": sol.note,
        "before": {k: v for k, v in before.items() if k != "per_skill"},
        "after": {k: v for k, v in after.items() if k != "per_skill"},
        "per_skill": [
            {
                "skill_id": s,
                "name": skill_names.get(s, str(s)),
                "weight": prob.required[s],
                "before": round(before["per_skill"][s], 3),
                "after": round(after["per_skill"][s], 3),
            }
            for s in prob.required
        ],
        "added": added,
        "remaining_gaps": gaps[:8],
        "unknowns": sorted(set(unknowns)),
    }


def _evidence_for(p: Person, s: int, prob: Problem) -> dict:
    if s in p.skills:
        return {"via_skill_id": s, "strength": p.strength.get(s)}
    best, via = 0.0, None
    for q, sup in p.skills.items():
        rel = prob.relations.get((q, s), 0.0)
        if sup * rel > best:
            best, via = sup * rel, q
    return {"via_skill_id": via, "strength": p.strength.get(via) if via else None, "indirect": True}
