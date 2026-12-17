"""Personalised recommendation benchmark on a fixed synthetic corpus (eval/gold/recommendation.yaml).

    python -m eval.recommendation

The corpus and profiles are created inside one transaction on the development database and rolled back at the end,
so nothing is stored. Rankings are restricted to the benchmark competitions. Metrics per split (dev, test):
nDCG@5 (graded), Precision@5 and Recall@10 (grade >= 1), coverage (profiles with at least one recommendation),
ineligible leakage in the top 10, and per-call latency and SQL statements. Relevance labels come from one annotator
and synthetic people; they show how methods compare on this data, not real-user impact.
"""

from __future__ import annotations

import math
import time
import uuid
from datetime import timedelta

from sqlalchemy import event, select

from conexus.competitions.status import local_now
from conexus.db import get_engine, session_factory
from conexus.matching import recommend
from conexus.matching.build import person_facts
from conexus.matching.eligibility import check_person
from conexus.models import Competition, CompetitionRequirement, EligibilityRule, Profile, Skill, UserSkill
from conexus.services import accounts
from eval.common import load_gold, summary_ms, write_result

K = 5


def _rules(spec: list) -> list[dict]:
    out = []
    for r in spec:
        if r == "student":
            out.append({"kind": "student_status", "params": {"levels": ["undergraduate"]}})
        elif "city" in r:
            out.append({"kind": "city_in", "params": {"cities": r["city"]}})
        elif "year" in r:
            out.append({"kind": "study_year_range", "params": {"min": r["year"][0], "max": r["year"][1]}})
    return out


def build(db, gold: dict) -> tuple[dict, dict]:
    today = local_now().date()
    comps = {}
    for key, c in gold["competitions"].items():
        comp = Competition(
            slug=f"bench-{key}-{uuid.uuid4().hex[:6]}",
            title=c["title"],
            data_origin="moderator",
            publication_state="published",
            categories=c["categories"],
            participation_mode=c["mode"],
            venue_city=c.get("city"),
            team_min=c["team"][0],
            team_max=c["team"][1],
            registration_deadline_on=today + timedelta(days=c["deadline"]),
            prize_total_vnd=c.get("prize"),
            cross_university="allowed",
        )
        db.add(comp)
        db.flush()
        for r in _rules(c.get("rules", [])):
            db.add(EligibilityRule(competition_id=comp.id, **r))
        for role in c.get("roles", []):
            db.add(CompetitionRequirement(competition_id=comp.id, role_key=role, origin="inferred"))
        comps[comp.id] = key
    skill_ids = dict(db.execute(select(Skill.slug, Skill.id)).all())
    users = {}
    for key, p in gold["profiles"].items():
        u = accounts.create_user(
            db,
            email=f"bench-{key}-{uuid.uuid4().hex[:6]}@example.com",
            password="bench-password-1",  # noqa: S106 (throwaway user, rolled back)
            display_name=key,
        )
        prof = db.get(Profile, u.id)
        prof.major, prof.study_year, prof.city = p.get("major"), p.get("year"), p.get("city")
        prof.disciplines, prof.interest_categories = p.get("disciplines", []), p.get("interests", [])
        prof.goals, prof.work_mode = p.get("goals", []), p.get("work_mode", "any")
        prof.institution_other = "Trường thử nghiệm"
        for slug in p.get("skills", []):
            db.add(UserSkill(user_id=u.id, skill_id=skill_ids[slug], self_level="intermediate"))
        db.flush()
        users[key] = u.id
    return comps, users


def simple(db, uid) -> list:
    """Category overlap with stated interests and study disciplines, then the nearest deadline; ineligible removed."""
    prof = db.get(Profile, uid)
    wanted = set(prof.interest_categories or [])
    for d in prof.disciplines or []:
        wanted |= recommend.DISCIPLINE_CATEGORIES.get(d, set())
    facts = person_facts(db, prof)
    rows = []
    for c in db.scalars(select(Competition).where(Competition.slug.like("bench-%"))):
        rules = [{"kind": r.kind, "params": r.params} for r in c.eligibility_rules]
        if check_person(rules, facts).status == "ineligible":
            continue
        overlap = len(wanted & set(c.categories or []))
        if overlap:
            rows.append((-overlap, c.registration_deadline_on, c.id))
    return [cid for *_, cid in sorted(rows)]


def ndcg(ranked: list[str], rel: dict, k: int) -> float:
    dcg = sum((2 ** rel.get(c, 0) - 1) / math.log2(i + 2) for i, c in enumerate(ranked[:k]))
    ideal = sorted(rel.values(), reverse=True)[:k]
    idcg = sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(ideal))
    return dcg / idcg if idcg else 0.0


def main() -> None:
    gold = load_gold("recommendation.yaml")
    methods = {
        "baseline (score, eligibility tiers)": lambda db, uid: [
            r["competition"].id for r in recommend.recommend_competitions(db, uid, limit=500, version="baseline")
        ],
        "simple (category overlap)": simple,
        "proposed": lambda db, uid: [r["competition"].id for r in recommend.recommend_competitions(db, uid, limit=500)],
        "proposed without mode/location fit": lambda db, uid: [
            r["competition"].id for r in recommend.recommend_competitions(db, uid, limit=500, ablate={"place"})
        ],
        "proposed without major-derived fields": lambda db, uid: [
            r["competition"].id for r in recommend.recommend_competitions(db, uid, limit=500, ablate={"major"})
        ],
        "proposed without neighbours, main work, grounds (2026-12-04)": lambda db, uid: [
            r["competition"].id
            for r in recommend.recommend_competitions(db, uid, limit=500, ablate={"neighbours", "main_work", "grounds"})
        ],
        "proposed without cold-start candidates": lambda db, uid: [
            r["competition"].id for r in recommend.recommend_competitions(db, uid, limit=500, ablate={"cold_start"})
        ],
    }
    count = {"n": 0}
    event.listen(get_engine(), "before_cursor_execute", lambda *a, **k: count.__setitem__("n", count["n"] + 1))
    results = {}
    with session_factory()() as db:
        comps, users = build(db, gold)
        for name, fn in methods.items():
            per_split: dict = {}
            times, queries = [], []
            for key, p in gold["profiles"].items():
                uid = users[key]
                count["n"] = 0
                t0 = time.perf_counter()
                ranked_ids = fn(db, uid)
                times.append((time.perf_counter() - t0) * 1000)
                queries.append(count["n"])
                ranked = [comps[i] for i in ranked_ids if i in comps]
                rel = {c: g for c, g in p["relevant"].items()}
                facts = person_facts(db, db.get(Profile, uid))
                leak = 0
                for cid in [i for i in ranked_ids if i in comps][:10]:
                    rules = [{"kind": r.kind, "params": r.params} for r in db.get(Competition, cid).eligibility_rules]
                    leak += check_person(rules, facts).status == "ineligible"
                s = per_split.setdefault(p["split"], {"ndcg": [], "p": [], "r": [], "covered": 0, "leak": 0, "n": 0})
                s["ndcg"].append(ndcg(ranked, rel, K))
                s["p"].append(sum(1 for c in ranked[:K] if rel.get(c, 0) >= 1) / K)
                s["r"].append(sum(1 for c in ranked[:10] if c in rel) / len(rel))
                s["covered"] += bool(ranked)
                s["leak"] += leak
                s["n"] += 1
            results[name] = {
                split: {
                    f"ndcg@{K}": round(sum(v["ndcg"]) / v["n"], 3),
                    f"precision@{K}": round(sum(v["p"]) / v["n"], 3),
                    "recall@10": round(sum(v["r"]) / v["n"], 3),
                    "coverage": f"{v['covered']}/{v['n']}",
                    "ineligible_in_top10": v["leak"],
                }
                for split, v in sorted(per_split.items())
            } | {"latency_ms": summary_ms(times), "sql_statements_max": max(queries)}
        db.rollback()
    for name, r in results.items():
        print(name, r)
    print("wrote", write_result("recommendation.json", {"gold": "eval/gold/recommendation.yaml", "results": results}))


if __name__ == "__main__":
    main()
