"""Matching engine: correctness against exhaustive search, constraints, eligibility logic."""

import random
import uuid
from datetime import date, datetime, time

import pytest

from conexus.competitions.status import VN_TZ, compute_status
from conexus.matching.eligibility import PersonFacts, check_person, check_team
from conexus.matching.engine import (
    MIN_FIT,
    Person,
    Problem,
    Role,
    alternatives,
    assign_roles,
    evaluate,
    solve_cpsat,
    solve_exhaustive,
    solve_greedy,
)


def person(name, skills, **kw):
    return Person(uuid.uuid4(), name, skills, **kw)


def random_problem(rng: random.Random, n_candidates=8, k=3):
    skills = list(range(1, 11))
    roles = [
        Role(
            f"r{i}",
            f"Role {i}",
            rng.choice([1, 1, 2]),
            {s: rng.choice([1.0, 2.0, 3.0]) for s in rng.sample(skills, 3)},
            f"role{i}",
        )
        for i in range(3)
    ]

    def rand_person(i):
        return person(
            f"P{i}",
            {s: rng.choice([0.35, 0.55, 0.8, 0.95]) for s in rng.sample(skills, rng.randint(1, 4))},
            desired_roles=rng.sample([f"role{j}" for j in range(3)], rng.randint(0, 1)),
            availability="".join(rng.choice("01") for _ in range(21)),
            eligibility=rng.choice(["eligible"] * 4 + ["unknown"]),
        )

    return Problem(
        roles, [rand_person(-1)], [rand_person(i) for i in range(n_candidates)], k, {(1, 2): 0.85, (3, 4): 0.4}
    )


def test_cpsat_matches_exhaustive_optimum():
    rng = random.Random(42)
    for _ in range(25):
        prob = random_problem(rng)
        assert abs(solve_cpsat(prob).score["objective"] - solve_exhaustive(prob).score["objective"]) < 2e-3


def test_greedy_never_beats_optimum_and_respects_capacity():
    rng = random.Random(7)
    for _ in range(25):
        prob = random_problem(rng)
        g, e = solve_greedy(prob), solve_exhaustive(prob)
        assert g.score["objective"] <= e.score["objective"] + 1e-9
        assert len(g.chosen) <= prob.k
        counts = {}
        for a in g.chosen:
            counts[a.role.key] = counts.get(a.role.key, 0) + 1
        assert all(counts[k] <= next(r.slots for r in prob.roles if r.key == k) for k in counts)


def test_complementarity_prefers_missing_skill_over_redundant_strength():
    ai, backend, design = 1, 2, 3
    roles = [Role("dev", "Dev", 1, {ai: 3.0, backend: 2.0}), Role("design", "Design", 1, {design: 3.0})]
    member = person("Existing AI + backend", {ai: 0.95, backend: 0.95})
    another_ai = person("Second AI engineer", {ai: 0.95, backend: 0.8})
    designer = person("Designer", {design: 0.8})
    prob = Problem(roles, [member], [another_ai, designer], k=1, relations={})
    best = solve_cpsat(prob).chosen
    assert [a.person.name for a in best] == ["Designer"]


def test_minimum_fit_blocks_irrelevant_assignments():
    roles = [Role("design", "Design", 2, {3: 3.0})]
    prob = Problem(roles, [], [person("No design skill", {1: 0.95}, availability="1" * 21)], k=1, relations={})
    assert solve_cpsat(prob).chosen == []
    assert solve_greedy(prob).chosen == []
    assert MIN_FIT > 0


def test_ineligible_candidates_never_selected():
    roles = [Role("r", "R", 1, {1: 3.0})]
    prob = Problem(roles, [], [person("Ineligible", {1: 0.95}, eligibility="ineligible")], k=1, relations={})
    assert solve_cpsat(prob).chosen == []


def test_alternatives_are_distinct_sets():
    rng = random.Random(3)
    prob = random_problem(rng, n_candidates=9)
    sols = alternatives(prob, n=3)
    sets = [frozenset(a.person.user_id for a in s.chosen) for s in sols]
    assert len(sets) == len(set(sets))
    objs = [s.score["objective"] for s in sols]
    assert objs == sorted(objs, reverse=True)


def test_assign_roles_finds_best_mapping():
    roles = [Role("a", "A", 1, {1: 3.0}), Role("b", "B", 1, {2: 3.0})]
    p1, p2 = person("Skill 2", {2: 0.95}), person("Skill 1", {1: 0.95})
    prob = Problem(roles, [], [p1, p2], k=2, relations={})
    chosen, over = assign_roles(prob, [p1, p2])
    assert {(a.person.name, a.role.key) for a in chosen} == {("Skill 2", "b"), ("Skill 1", "a")}
    assert over == []


def test_related_skill_gives_partial_credit():
    roles = [Role("ml", "ML", 1, {10: 3.0})]
    p = person("PyTorch user", {11: 0.8})
    prob = Problem(roles, [], [p], k=1, relations={(11, 10): 0.85})
    assert prob.credit(p, 10) == pytest.approx(0.68)
    assert evaluate(prob, solve_cpsat(prob).chosen)["coverage"] == pytest.approx(0.68)


def facts(**kw):
    base = dict(
        user_id=uuid.uuid4(),
        institution_id=uuid.uuid4(),
        institution_name="Trường Đại học Kinh tế TP.HCM",
        institution_city="TP.HCM",
        city="TP.HCM",
        study_year=2,
        disciplines=["business"],
        student_verified=False,
    )
    base.update(kw)
    return PersonFacts(**base)


def test_eligibility_tristate():
    rules = [
        {"kind": "student_status", "params": {"levels": ["undergraduate"]}},
        {"kind": "study_year_range", "params": {"min": 2, "max": 4}},
        {"kind": "city_in", "params": {"cities": ["TP.HCM"]}},
    ]
    assert check_person(rules, facts()).status == "eligible"
    assert check_person(rules, facts(study_year=1)).status == "ineligible"
    assert check_person(rules, facts(study_year=None)).status == "unknown"
    assert (
        check_person(rules + [{"kind": "other", "params": {}, "raw_text": "Có xác nhận của khoa"}], facts()).status
        == "unknown"
    )
    hn = facts(institution_city="Hà Nội", city="Hà Nội")
    assert check_person(rules, hn).status == "ineligible"


def test_team_eligibility_size_and_same_institution():
    a, b = facts(), facts()
    res = check_team([], [a, b], team_min=3, team_max=5, cross_university="same_institution_only")
    statuses = {r.kind: r.status for r in res.rules}
    assert statuses["cross_university"] == "not_met" and res.status == "ineligible"
    same = facts(institution_id=a.institution_id)
    student = [{"kind": "student_status", "params": {"levels": ["undergraduate"]}}]
    assert (
        check_team(student, [a, same], team_min=1, team_max=2, cross_university="same_institution_only").status
        == "eligible"
    )
    assert check_team([], [a, same, facts()], team_min=1, team_max=2, cross_university="allowed").status == "ineligible"
    # Without any individual condition the team cannot be called eligible: the sources simply did not say.
    unstated = check_team([], [a, same], team_min=1, team_max=2, cross_university="same_institution_only")
    assert unstated.status == "unknown" and not unstated.rules_stated
    assert [r.kind for r in unstated.rules if r.status == "unknown"] == ["rules_unstated"]


def test_empty_rule_list_is_unknown_not_eligible():
    res = check_person([], facts())
    assert res.status == "unknown" and not res.rules_stated
    assert res.person_status == "unstated"
    # Team-level rules alone say nothing about the individual either.
    res = check_person([{"kind": "team_size", "params": {"min": 2, "max": 3}}], facts())
    assert res.status == "unknown" and res.rules[0].kind == "rules_unstated"
    # A stated rule the profile cannot answer stays a person-level unknown.
    res = check_person([{"kind": "study_year_range", "params": {"min": 2, "max": 4}}], facts(study_year=None))
    assert res.status == "unknown" and res.rules_stated and res.person_status == "unknown"


@pytest.mark.parametrize(
    "now, kw, expected",
    [
        (datetime(2026, 12, 1, 10, tzinfo=VN_TZ), dict(deadline_on=date(2026, 12, 30)), "open"),
        (datetime(2026, 12, 25, 10, tzinfo=VN_TZ), dict(deadline_on=date(2026, 12, 30)), "closing_soon"),
        (
            datetime(2026, 12, 30, 23, 59, 30, tzinfo=VN_TZ),
            dict(deadline_on=date(2026, 12, 30), deadline_time=time(23, 59)),
            "closed",
        ),
        # Date-only deadline is open for the whole day: no invented 23:59.
        (datetime(2026, 12, 30, 23, 59, 30, tzinfo=VN_TZ), dict(deadline_on=date(2026, 12, 30)), "closing_soon"),
        (
            datetime(2026, 11, 1, tzinfo=VN_TZ),
            dict(deadline_on=date(2026, 12, 30), opens_on=date(2026, 11, 15)),
            "upcoming",
        ),
        (
            datetime(2027, 2, 1, tzinfo=VN_TZ),
            dict(deadline_on=date(2026, 12, 30), event_ends_on=date(2027, 1, 10)),
            "ended",
        ),
        (
            datetime(2027, 1, 5, tzinfo=VN_TZ),
            dict(deadline_on=date(2026, 12, 30), event_ends_on=date(2027, 1, 10)),
            "closed",
        ),
        (datetime(2027, 1, 5, tzinfo=VN_TZ), dict(), "unknown"),
        (datetime(2026, 12, 1, tzinfo=VN_TZ), dict(deadline_on=date(2026, 12, 30), flag="cancelled"), "cancelled"),
    ],
)
def test_status(now, kw, expected):
    assert (
        compute_status(
            lifecycle_flag=kw.get("flag", "none"),
            opens_on=kw.get("opens_on"),
            deadline_on=kw.get("deadline_on"),
            deadline_time=kw.get("deadline_time"),
            event_ends_on=kw.get("event_ends_on"),
            now=now,
        )
        == expected
    )


def test_verdict_basis_is_verified_only_when_every_met_condition_is():
    rules = [
        {"kind": "student_status", "params": {"levels": ["undergraduate"]}},
        {"kind": "study_year_range", "params": {"min": 2, "max": 4}},
    ]
    # Verified student status, but the study year is only declared: the verdict rests on declared data.
    mixed = check_person(rules, facts(student_verified=True))
    assert mixed.status == "eligible"
    assert [r.basis for r in mixed.rules] == ["verified", "declared"]
    assert mixed.basis == "declared" and mixed.as_json()["basis"] == "declared"
    only_verified = check_person(rules[:1], facts(student_verified=True))
    assert only_verified.basis == "verified"
    assert check_person([], facts()).basis is None


def test_rule_results_say_what_is_required_and_why_unknown():
    rules = [
        {"kind": "study_year_range", "params": {"min": 1, "max": 2}},
        {"kind": "other", "params": {}, "raw_text": "Có thư giới thiệu của khoa"},
        {"kind": "age_range", "params": {"min": 18, "max": 23}},
    ]
    res = check_person(rules, facts(study_year=3, date_of_birth=None))
    by_kind = {r.kind: r for r in res.rules}
    assert res.status == "ineligible"
    assert by_kind["study_year_range"].requirement == "Sinh viên năm 1–2"
    assert by_kind["other"].gap == "organizer" and by_kind["other"].requirement == "Có thư giới thiệu của khoa"
    assert by_kind["age_range"].gap == "profile" and by_kind["age_range"].requirement == "Độ tuổi 18–23"
    assert check_person([], facts()).rules[0].gap == "source"
