"""Role-level coverage of a team, from the same per-skill credit the optimiser uses.

RoleCoverage(T, r) = sum over skills s of role r of weight(r, s) * best credit among current members for s,
divided by the role's total weight. Credit is the engine's evidence-weighted credit (related skills count partly),
so the numbers match Team Composer.

What it is not: a proficiency score, a chance of winning, or an assignment. One member with evidence across
several roles raises each of those roles, although they can lead only one; `filled` reports the separate fact of
who has actually taken a role in the team.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.matching.build import person, relations, roles_for_team, skill_names
from conexus.matching.engine import Problem, evaluate
from conexus.models import Competition, Profile, Team, TeamMember

GAP_BELOW = 0.5


def team_coverage(db: Session, team: Team, comp: Competition) -> dict:
    rows = db.execute(
        select(TeamMember, Profile)
        .join(Profile, Profile.user_id == TeamMember.user_id)
        .where(TeamMember.team_id == team.id, TeamMember.status == "active")
    ).all()
    members = [person(db, p) for _, p in rows]
    roles = roles_for_team(db, team, comp)
    need = {s for r in roles for s in r.skills}
    have = {s for m in members for s in m.skills}
    prob = Problem(roles=roles, members=members, candidates=[], k=0, relations=relations(have, need))
    names = skill_names(db, need)
    taken = [str(m.team_role_id) for m, _ in rows if m.team_role_id]
    # The role the owner actually holds (the leader is a specialist too); none until the owner takes one.
    owner_role = next((str(m.team_role_id) for m, _ in rows if m.user_id == team.owner_id and m.team_role_id), None)
    out = []
    for r in roles:
        per = {s: max((prob.credit(m, s) for m in members), default=0.0) for s in r.skills}
        total = sum(r.skills.values()) or 1.0
        ordered = sorted(per, key=lambda s: -r.skills[s])
        out.append(
            {
                "key": r.key,
                "role": r.title,
                "coverage": round(sum(r.skills[s] * per[s] for s in r.skills) / total, 3),
                "gaps": [names.get(s, str(s)) for s in ordered if per[s] < GAP_BELOW],
                "slots": r.slots,
                "filled": taken.count(r.key),
            }
        )
    return {
        "team_id": str(team.id),
        "team": team.name,
        "members": len(members),
        "max_members": team.max_members,
        "topic": team.topic,
        "overall_coverage": round(evaluate(prob, [])["coverage"], 3) if need else 0.0,
        "roles_source": "team" if team.roles and any(r.skills for r in team.roles) else "competition",
        "owner_role": owner_role if any(r["key"] == owner_role for r in out) else None,
        "roles": out,
    }
