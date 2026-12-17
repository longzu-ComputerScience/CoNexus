"""Personalised recommendations with grounded reasons.

User -> competition: hard filters (published, still open, not ineligible), then a transparent score:
  0.35 topic affinity + 0.35 best role fit (evidence-weighted) + 0.15 goal fit + 0.15 timing.
Ranking is eligibility-first: competitions whose stated conditions the profile meets come before those that still
need checking ("unknown"), whatever the score. Within a tier the score orders. Unknown results say why: either the
sources did not state conditions, or the profile lacks a fact a stated rule needs.
User -> team (reciprocal): harmonic mean of the team-side fit (best open role) and the user's preference.
Lists are judged on two benchmarks (docs/evaluation.md, section 9): eval/recommendation.py and, on the real
catalogue looking back, eval/recommendation_catalog.py.
Each reason string is produced from the same numbers that create the score.
"""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.competitions.status import ACTIVE_STATUSES, local_now, status_of, status_sql
from conexus.matching.build import (
    disputed_competitions,
    person,
    person_facts,
    relations,
    roles_for_competition,
    roles_for_team,
    skill_names,
)
from conexus.matching.eligibility import _norm_city, check_person
from conexus.matching.engine import Problem, assignment
from conexus.models import Competition, CompetitionRequirement, EligibilityRule, Profile, Team, TeamMember
from conexus.skills.cv_fields import disciplines_from_major

DISCIPLINE_CATEGORIES = {
    "technology": {"hackathon", "programming", "ai_data", "engineering"},
    "ai_data": {"ai_data", "hackathon"},
    "engineering": {"engineering", "science"},
    "business": {"business", "case_study", "startup"},
    "finance": {"finance", "case_study"},
    "marketing": {"marketing", "communication", "case_study"},
    "design": {"design", "communication"},
    "research": {"research", "science"},
    "communication": {"communication", "marketing"},
    "science": {"science", "research"},
}
# Where the same training is used next door: worth listing, after everything in the field itself.
NEIGHBOUR_CATEGORIES = {
    "technology": {"startup", "science"},
    "ai_data": {"programming", "research", "engineering", "science"},
    "engineering": {"ai_data", "programming", "research"},
    "business": {"marketing", "finance", "social_impact"},
    "finance": {"business", "startup"},
    "marketing": {"business", "design", "startup"},
    "research": {"ai_data", "engineering", "social_impact"},
    "science": {"engineering", "social_impact"},
    "communication": {"social_impact"},
}
# A competition's first role is its main work (the film-maker of a film contest, not its script writer).
SECONDARY_ROLE = 0.8
GOAL_CATEGORIES = {"startup": {"startup"}, "research": {"research", "science"}}


def _topic_affinity(
    prof: Profile, comp: Competition, disciplines: list[str] | None = None, *, neighbours: bool = False
) -> tuple[float, str | None]:
    cats = set(comp.categories or [])
    explicit = set(prof.interest_categories or []) & cats
    if explicit:
        return 1.0, "Thuộc lĩnh vực bạn quan tâm: " + ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in explicit)
    implied = set()
    for d in (prof.disciplines or []) if disciplines is None else disciplines:
        implied |= DISCIPLINE_CATEGORIES.get(d, set())
    hit = implied & cats
    if hit:
        return 0.7, "Phù hợp chuyên ngành của bạn (" + ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in hit) + ")"
    if neighbours:
        near = {c for d in (disciplines or []) for c in NEIGHBOUR_CATEGORIES.get(d, ())} & cats
        if near:
            return 0.35, "Gần chuyên ngành của bạn (" + ", ".join(
                CATEGORY_LABELS_VI.get(x, x) for x in sorted(near)
            ) + ")"
    return 0.0, None


def _place_fit(prof: Profile, comp: Competition) -> tuple[float, str | None]:
    """1 when the person can take part where and how it happens; lower for an in-person event in another city."""
    if comp.participation_mode == "online" or not comp.venue_city:
        return 1.0, None
    mine = _norm_city(prof.city)
    if mine is None or _norm_city(comp.venue_city) == mine:
        return 1.0, None
    caution = f"Thi trực tiếp tại {comp.venue_city}"
    return (0.0 if prof.work_mode == "online" else 0.4), caution


def recommend_competitions(
    db: Session,
    user_id: uuid.UUID,
    limit: int = 12,
    *,
    version: str = "proposed",
    ablate: frozenset[str] | set[str] = frozenset(),
    only: Competition | None = None,
    pool: list[Competition] | None = None,
) -> list[dict]:
    """version="baseline" reproduces the 2026-12-03 scoring exactly (used by eval/recommendation.py); `ablate`
    switches off single parts of the proposed version ("place", "cold_start", "major") for the ablation study.
    `only` looks at one competition the person asked about, whatever its state: nothing is left out of the answer.
    `pool` ranks the given competitions instead of the open ones (retrospective evaluation, never the product)."""
    prof = db.get(Profile, user_id)
    if prof is None or not prof.personalization_enabled:
        return []
    proposed = version == "proposed"
    use_place = proposed and "place" not in ablate
    use_major = proposed and "major" not in ablate
    use_neighbours = proposed and "neighbours" not in ablate
    use_main_work = proposed and "main_work" not in ablate
    use_grounds = proposed and "grounds" not in ablate
    today = local_now().date()
    comps = (
        [only]
        if only
        else pool
        if pool is not None
        else db.scalars(
            select(Competition).where(
                Competition.publication_state.in_(("published", "disputed")), status_sql(today).in_(ACTIVE_STATUSES)
            )
        ).all()
    )
    me = person(db, prof)
    facts = person_facts(db, prof)
    rules_by_comp: dict = defaultdict(list)
    if comps:
        for r in db.scalars(select(EligibilityRule).where(EligibilityRule.competition_id.in_([c.id for c in comps]))):
            rules_by_comp[r.competition_id].append({"kind": r.kind, "params": r.params, "raw_text": r.raw_text})
    disputed = disputed_competitions(db, [c.id for c in comps])
    reqs_by_comp: dict = defaultdict(list)
    if comps:
        for r in db.scalars(
            select(CompetitionRequirement).where(CompetitionRequirement.competition_id.in_([c.id for c in comps]))
        ):
            reqs_by_comp[r.competition_id].append(r)
    disciplines = list(prof.disciplines or [])
    if use_major and not disciplines and prof.major:
        disciplines = disciplines_from_major(prof.major)  # the major the person typed, before they pick fields
    # A profile with no topic signal at all (no interests, fields of study or skills) gets the open competitions it
    # can enter, with a plain note that they are not personalised yet, instead of an empty list.
    cold = proposed and "cold_start" not in ablate and not (prof.interest_categories or disciplines or me.skills)
    out = []
    for comp in comps:
        elig = check_person(rules_by_comp[comp.id], facts, disputed=comp.id in disputed)
        if elig.status == "ineligible" and not only:
            continue
        reasons, cautions = [], []
        topic, why = _topic_affinity(prof, comp, disciplines if proposed else None, neighbours=use_neighbours)
        if why:
            reasons.append(why)
        roles = roles_for_competition(db, comp, reqs_by_comp[comp.id])
        fit, best_role, brought, lacking = 0.0, None, [], []
        if roles and me.skills:
            need = {s for r in roles for s in r.skills}
            prob = Problem(roles=roles, members=[], candidates=[me], k=1, relations=relations(set(me.skills), need))
            for n, r in enumerate(roles):
                f = prob.role_fit(me, r) * (SECONDARY_ROLE if use_main_work and n else 1.0)
                if f > fit:
                    fit, best_role = f, r
            if best_role and fit >= 0.25:
                names = skill_names(db, set(best_role.skills))
                brought = [names[s] for s in best_role.skills if prob.credit(me, s) >= 0.5][:3]
                lacking = [names[s] for s in best_role.skills if prob.credit(me, s) < 0.25][:3]
                if brought:
                    reasons.append(f"Kỹ năng của bạn phù hợp vai trò {best_role.title}: {', '.join(brought)}")
        grounded = bool(reasons)
        goal = 0.0
        goals = set(prof.goals or [])
        for g, cats in GOAL_CATEGORIES.items():
            if g in goals and cats & set(comp.categories or []):
                goal, grounded = 1.0, True
                reasons.append("Đúng mục tiêu " + ("khởi nghiệp" if g == "startup" else "nghiên cứu") + " của bạn")
        if "awards" in goals and (comp.prize_total_vnd or 0) >= 10_000_000:
            goal = max(goal, 0.8)
            reasons.append(f"Giải thưởng khoảng {comp.prize_total_vnd // 1_000_000} triệu đồng")
        if "networking" in goals and comp.cross_university == "allowed":
            goal = max(goal, 0.6)
            reasons.append("Cho phép đội liên trường")
        timing = 0.5
        if comp.registration_deadline_on:
            days = (comp.registration_deadline_on - today).days
            timing = 0.3 if days < 3 else (1.0 if days <= 30 else 0.7)
            if days < 3:
                cautions.append(f"Còn {days} ngày để đăng ký")
        else:
            cautions.append("Chưa xác định hạn đăng ký")
        if elig.status == "unknown":
            cautions.append(unknown_reason(elig))
        score = 0.35 * topic + 0.35 * fit + 0.15 * goal + 0.15 * timing
        if use_place:
            place, caution = _place_fit(prof, comp)
            score *= 0.5 + 0.5 * place
            if caution:
                cautions.append(caution)
        if use_grounds and not grounded and not cold and not only:
            continue  # a large prize or an open team is no reason by itself: a cooking contest for a programmer
        if not reasons and cold:
            days = (comp.registration_deadline_on - today).days if comp.registration_deadline_on else None
            reasons.append(f"Đang mở đăng ký, còn {days} ngày" if days is not None else "Đang mở đăng ký")
            cautions.append("Hồ sơ chưa có lĩnh vực quan tâm nên gợi ý chưa được cá nhân hóa")
        if not reasons and not only:
            continue
        out.append(
            {
                "competition": comp,
                "score": round(score, 4),
                "reasons": reasons,
                "cautions": cautions,
                "eligibility": elig.status,
                "tier": 0 if elig.status == "eligible" else 1,
                "best_role": best_role.title if best_role else None,
                "brought": brought,
                "lacking": lacking if brought else [],
                "status": status_of(comp),
            }
        )
    out.sort(key=lambda d: (d["tier"], -d["score"]))
    return out[:limit]


def unknown_reason(elig) -> str:
    """Why an eligibility result is unknown, in a form the person can act on."""
    if not elig.rules_stated:
        return "Nguồn chưa nêu điều kiện tham gia"
    if any(r.kind == "source_conflict" for r in elig.rules):
        return "Các nguồn ghi khác nhau về đối tượng tham gia"
    missing = [r for r in elig.rules if r.status == "unknown"]
    if len(missing) != 1:
        return f"Cần kiểm tra {len(missing)} điều kiện"
    if missing[0].kind == "other":
        return "Cần tự đối chiếu một điều kiện trong thể lệ"
    # The rule message may end with its own advice ("; cần tự đối chiếu"); the card keeps only what to check.
    return "Cần kiểm tra: " + missing[0].message.split(";")[0].rstrip(".")


def recommend_teams(db: Session, user_id: uuid.UUID, comp: Competition, limit: int = 10) -> list[dict]:
    prof = db.get(Profile, user_id)
    me = person(db, prof)
    teams = db.scalars(
        select(Team).where(
            Team.competition_id == comp.id,
            Team.recruitment_open.is_(True),
            Team.status == "forming",
            Team.visibility == "public",  # members-only teams are not shown to people outside them
        )
    ).all()
    out = []
    for team in teams:
        members = db.scalars(
            select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")
        ).all()
        if any(m.user_id == user_id for m in members) or len(members) >= team.max_members:
            continue
        # Only roles with a seat left: a role is taken by a member assigned to it (team-defined roles are keyed by
        # their id), so a filled role is never offered as "the role that fits you".
        assigned = Counter(str(m.team_role_id) for m in members if m.team_role_id)
        roles = [r for r in roles_for_team(db, team, comp) if r.slots - assigned.get(r.key, 0) > 0]
        if not roles:
            continue
        member_people = [person(db, db.get(Profile, m.user_id)) for m in members]
        need = {s for r in roles for s in r.skills}
        prob = Problem(
            roles=roles,
            members=member_people,
            candidates=[me],
            k=1,
            relations=relations(set(me.skills), need),
            team_goals=sorted({g for m in member_people for g in m.goals}),
            team_mode=team.preferred_work_mode,
        )
        best = max((assignment(prob, me, r) for r in roles), key=lambda a: a.reciprocity)
        base = {s: max((prob.credit(m, s) for m in member_people), default=0.0) for s in need}
        filled = [s for s in best.role.skills if prob.credit(me, s) > base.get(s, 0) + 0.2]
        names = skill_names(db, set(filled))
        reasons = []
        if filled:
            reasons.append("Bạn bổ sung: " + ", ".join(names[s] for s in filled[:4]))
        if best.role.role_key and best.role.role_key in me.desired_roles:
            reasons.append(f"Đúng vai trò bạn mong muốn ({best.role.title})")
        if best.availability is not None and best.availability >= 0.5:
            reasons.append("Lịch rảnh trùng nhiều với đội")
        out.append(
            {
                "team": team,
                "role": best.role.title,
                "team_fit": round(best.fit, 3),
                "your_preference": round(best.preference, 3),
                "score": round(best.reciprocity, 4),
                "reasons": reasons,
                "members": len(members),
            }
        )
    out.sort(key=lambda d: -d["score"])
    return out[:limit]
