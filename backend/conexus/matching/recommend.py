"""Personalised recommendations with grounded reasons.

User -> competition: hard filters (published, still open, not ineligible), then a transparent score:
  0.35 topic affinity + 0.35 best role fit (evidence-weighted) + 0.15 goal fit + 0.15 timing.
User -> team (reciprocal): harmonic mean of the team-side fit (best open role) and the user's preference.
Each reason string is produced from the same numbers that create the score.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.competitions.status import ACTIVE_STATUSES, local_now, status_of, status_sql
from conexus.matching.build import (
    competition_rules,
    person,
    person_facts,
    relations,
    roles_for_competition,
    roles_for_team,
    skill_names,
)
from conexus.matching.eligibility import check_person
from conexus.matching.engine import Problem, assignment
from conexus.models import Competition, Profile, Team, TeamMember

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
GOAL_CATEGORIES = {"startup": {"startup"}, "research": {"research", "science"}}


def _topic_affinity(prof: Profile, comp: Competition) -> tuple[float, str | None]:
    cats = set(comp.categories or [])
    explicit = set(prof.interest_categories or []) & cats
    if explicit:
        return 1.0, "Thuộc lĩnh vực bạn quan tâm: " + ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in explicit)
    implied = set()
    for d in prof.disciplines or []:
        implied |= DISCIPLINE_CATEGORIES.get(d, set())
    hit = implied & cats
    if hit:
        return 0.7, "Phù hợp chuyên ngành của bạn (" + ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in hit) + ")"
    return 0.0, None


def recommend_competitions(db: Session, user_id: uuid.UUID, limit: int = 12) -> list[dict]:
    prof = db.get(Profile, user_id)
    if prof is None or not prof.personalization_enabled:
        return []
    today = local_now().date()
    comps = (
        db.execute(
            select(Competition).where(
                Competition.publication_state.in_(("published", "disputed")), status_sql(today).in_(ACTIVE_STATUSES)
            )
        )
        .scalars()
        .all()
    )
    me = person(db, prof)
    facts = person_facts(db, prof)
    out = []
    for comp in comps:
        elig = check_person(competition_rules(db, comp.id), facts)
        if elig.status == "ineligible":
            continue
        reasons, cautions = [], []
        topic, why = _topic_affinity(prof, comp)
        if why:
            reasons.append(why)
        roles = roles_for_competition(db, comp)
        fit, best_role, brought = 0.0, None, []
        if roles and me.skills:
            need = {s for r in roles for s in r.skills}
            prob = Problem(roles=roles, members=[], candidates=[me], k=1, relations=relations(set(me.skills), need))
            for r in roles:
                f = prob.role_fit(me, r)
                if f > fit:
                    fit, best_role = f, r
            if best_role and fit >= 0.25:
                names = skill_names(db, set(best_role.skills))
                brought = [names[s] for s in best_role.skills if prob.credit(me, s) >= 0.5][:3]
                if brought:
                    reasons.append(f"Kỹ năng của bạn phù hợp vai trò {best_role.title}: {', '.join(brought)}")
        goal = 0.0
        goals = set(prof.goals or [])
        for g, cats in GOAL_CATEGORIES.items():
            if g in goals and cats & set(comp.categories or []):
                goal = 1.0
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
            cautions.append("Cần kiểm tra thêm điều kiện tham gia")
        score = 0.35 * topic + 0.35 * fit + 0.15 * goal + 0.15 * timing
        if not reasons:
            continue
        out.append(
            {
                "competition": comp,
                "score": round(score, 4),
                "reasons": reasons,
                "cautions": cautions,
                "eligibility": elig.status,
                "best_role": best_role.title if best_role else None,
                "status": status_of(comp),
            }
        )
    out.sort(key=lambda d: -d["score"])
    return out[:limit]


def recommend_teams(db: Session, user_id: uuid.UUID, comp: Competition, limit: int = 10) -> list[dict]:
    prof = db.get(Profile, user_id)
    me = person(db, prof)
    teams = db.scalars(
        select(Team).where(Team.competition_id == comp.id, Team.recruitment_open.is_(True), Team.status == "forming")
    ).all()
    out = []
    for team in teams:
        members = db.scalars(
            select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")
        ).all()
        if any(m.user_id == user_id for m in members) or len(members) >= team.max_members:
            continue
        roles = roles_for_team(db, team, comp)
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
