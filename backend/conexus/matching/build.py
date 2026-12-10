"""Build matching problems from the database: candidate retrieval with hard filters, then engine inputs."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from functools import lru_cache

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from conexus.matching.eligibility import PersonFacts, check_person
from conexus.matching.engine import IMPORTANCE_WEIGHT, Person, Problem, Role, Weights
from conexus.models import (
    Block,
    Competition,
    CompetitionInterest,
    CompetitionRequirement,
    EligibilityRule,
    FieldValue,
    Institution,
    Profile,
    Skill,
    Team,
    TeamMember,
)
from conexus.skills.profile import summarize
from conexus.skills.taxonomy import load_taxonomy


@lru_cache(maxsize=1)
def _skill_maps(version: str) -> tuple[dict[str, int], dict[int, str]]:
    from conexus.db import session_factory

    with session_factory()() as db:
        rows = db.execute(select(Skill.slug, Skill.id)).all()
    return {s: i for s, i in rows}, {i: s for s, i in rows}


def skill_maps() -> tuple[dict[str, int], dict[int, str]]:
    return _skill_maps(load_taxonomy().version)


def relations(have: set[int], need: set[int]) -> dict[tuple[int, int], float]:
    tax = load_taxonomy()
    slug_to_id, id_to_slug = skill_maps()
    related: dict[tuple[str, str], float] = {}
    for a, b, w in tax.related:
        related[(a, b)] = related[(b, a)] = w
    out = {}
    for q in have:
        qs = id_to_slug.get(q)
        if qs is None:
            continue
        anc_q = set(tax.ancestors(qs))
        for s in need:
            if q == s:
                continue
            ss = id_to_slug.get(s)
            if ss is None:
                continue
            if ss in anc_q:
                out[(q, s)] = 0.85
            elif qs in set(tax.ancestors(ss)):
                out[(q, s)] = 0.4
            elif (qs, ss) in related:
                out[(q, s)] = round(0.8 * related[(qs, ss)], 3)
    return out


def person_facts(db: Session, prof: Profile) -> PersonFacts:
    inst = db.get(Institution, prof.institution_id) if prof.institution_id else None
    return PersonFacts(
        user_id=prof.user_id,
        institution_id=prof.institution_id,
        institution_name=inst.name if inst else None,
        institution_city=inst.city if inst else None,
        city=prof.city,
        study_year=prof.study_year,
        disciplines=prof.disciplines or [],
        student_verified=prof.student_verified_at is not None,
        date_of_birth=prof.date_of_birth,
    )


def person(db: Session, prof: Profile, *, eligibility: str = "eligible", role_key: str | None = None) -> Person:
    sums = summarize(db, prof.user_id, include_hidden=False)
    return Person(
        user_id=prof.user_id,
        name=prof.display_name,
        skills={s.skill.id: s.weight for s in sums},
        strength={s.skill.id: s.support for s in sums},
        desired_roles=prof.desired_roles or [],
        goals=prof.goals or [],
        work_mode=prof.work_mode or "any",
        availability=prof.availability,
        weekly_hours=prof.weekly_hours,
        eligibility=eligibility,
        institution_id=prof.institution_id,
        role_key=role_key,
    )


# Fields whose disagreement between sources changes who may enter.
ELIGIBILITY_FIELDS = ("target_participants", "eligibility")


def disputed_competitions(db: Session, comp_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    """Competitions whose sources disagree about who may enter; no personal verdict is reliable for them."""
    if not comp_ids:
        return set()
    return set(
        db.scalars(
            select(FieldValue.competition_id)
            .where(
                FieldValue.competition_id.in_(comp_ids),
                FieldValue.field_name.in_(ELIGIBILITY_FIELDS),
                FieldValue.state == "conflict",
            )
            .distinct()
        )
    )


def is_disputed(db: Session, comp_id: uuid.UUID) -> bool:
    return bool(disputed_competitions(db, [comp_id]))


def competition_rules(db: Session, comp_id: uuid.UUID) -> list[dict]:
    return [
        {"kind": r.kind, "params": r.params, "raw_text": r.raw_text}
        for r in db.scalars(select(EligibilityRule).where(EligibilityRule.competition_id == comp_id))
    ]


def roles_for_team(db: Session, team: Team, comp: Competition) -> list[Role]:
    """Team-defined roles; when none exist, the plan for the team's size and topic acts as a starting point."""
    if team.roles:
        return [
            Role(
                key=str(r.id),
                title=r.title,
                slots=r.slots,
                role_key=r.role_key,
                skills={int(x["skill_id"]): IMPORTANCE_WEIGHT[x.get("importance", "important")] for x in r.skills},
            )
            for r in team.roles
            if r.skills
        ]
    from conexus.matching.topics import plan_roles  # builds on this module

    topic = (team.topic or {}).get("name")
    return [p.role for p in plan_roles(db, comp, topic=topic, size=team.max_members).roles]


def roles_for_competition(db: Session, comp: Competition, reqs: list | None = None) -> list[Role]:
    """Suggested roles of a competition. `reqs` may be passed preloaded (one query for many competitions)."""
    tax = load_taxonomy()
    slug_to_id, _ = skill_maps()
    if reqs is None:
        reqs = db.scalars(select(CompetitionRequirement).where(CompetitionRequirement.competition_id == comp.id)).all()
    roles = []
    for r in reqs:
        if r.role_key and r.role_key in tax.roles:
            t = tax.roles[r.role_key]
            roles.append(
                Role(
                    key=r.role_key,
                    title=t.name_vi,
                    slots=1,
                    role_key=r.role_key,
                    skills={slug_to_id[s]: IMPORTANCE_WEIGHT[i] for s, i in t.skills.items() if s in slug_to_id},
                )
            )
    # Only skills the organizer states (or a moderator/organizer adds) shape roles; inferred mentions stay context.
    explicit = {
        r.skill_id: IMPORTANCE_WEIGHT[r.importance]
        for r in reqs
        if r.skill_id and r.origin in ("official", "organizer")
    }
    if explicit and roles:
        # Officially required skills are added to every suggested role at their stated importance.
        for role in roles:
            for s, w in explicit.items():
                role.skills[s] = max(role.skills.get(s, 0.0), w)
    elif explicit:
        # The leader is a member too and needs the same skills, so the seat count is the whole team.
        roles.append(Role(key="member", title="Thành viên", slots=max(1, comp.team_max or 3), skills=explicit))
    return roles


@dataclass
class Pool:
    candidates: list[Person] = field(default_factory=list)
    excluded: dict[str, int] = field(default_factory=dict)


def candidate_pool(
    db: Session,
    comp: Competition,
    *,
    exclude_users: set[uuid.UUID],
    blocked_with: set[uuid.UUID],
    team_institution: uuid.UUID | None,
    limit: int = 200,
) -> Pool:
    """Hard filters before any scoring: consent (visible in pool), seeking status, no current team,
    not blocked, eligibility not failed, cross-university rule."""
    pool = Pool()
    rules = competition_rules(db, comp.id)
    disputed = is_disputed(db, comp.id)
    in_team = set(
        db.scalars(
            select(TeamMember.user_id).where(TeamMember.competition_id == comp.id, TeamMember.status == "active")
        )
    )
    blocks = set()
    if blocked_with:
        for a, b in db.execute(
            select(Block.blocker_id, Block.blocked_id).where(
                or_(Block.blocker_id.in_(blocked_with), Block.blocked_id.in_(blocked_with))
            )
        ):
            blocks.add(b if a in blocked_with else a)
    rows = db.execute(
        select(CompetitionInterest, Profile)
        .join(Profile, Profile.user_id == CompetitionInterest.user_id)
        .where(
            CompetitionInterest.competition_id == comp.id,
            CompetitionInterest.visible_in_pool.is_(True),
            CompetitionInterest.status.in_(("seeking_team", "open_to_invites")),
            Profile.seeking_status != "not_looking",
        )
        .limit(limit)
    ).all()
    counts = {"in_team": 0, "blocked": 0, "ineligible": 0, "cross_university": 0}
    for interest, prof in rows:
        uid = prof.user_id
        if uid in exclude_users:
            continue
        if uid in in_team:
            counts["in_team"] += 1
            continue
        if uid in blocks:
            counts["blocked"] += 1
            continue
        if (
            comp.cross_university == "same_institution_only"
            and team_institution
            and prof.institution_id != team_institution
        ):
            counts["cross_university"] += 1
            continue
        elig = check_person(rules, person_facts(db, prof), disputed=disputed)
        if elig.status == "ineligible":
            counts["ineligible"] += 1
            continue
        p = person(db, prof, eligibility=elig.person_status)
        if interest.desired_roles:
            p.desired_roles = list(dict.fromkeys([*interest.desired_roles, *p.desired_roles]))
        pool.candidates.append(p)
    pool.excluded = counts
    return pool


def team_problem(
    db: Session,
    team: Team,
    *,
    k: int | None = None,
    weights: Weights | None = None,
    include: set[uuid.UUID] | None = None,
    exclude: set[uuid.UUID] | None = None,
    role_weight_overrides: dict[str, dict[int, float]] | None = None,
    extra_candidates: list[uuid.UUID] | None = None,
) -> tuple[Problem, Pool, list[Role]]:
    comp = db.get(Competition, team.competition_id)
    members_rows = db.execute(
        select(TeamMember, Profile)
        .join(Profile, Profile.user_id == TeamMember.user_id)
        .where(TeamMember.team_id == team.id, TeamMember.status == "active")
    ).all()
    roles = roles_for_team(db, team, comp)
    for r in roles:
        if role_weight_overrides and r.key in role_weight_overrides:
            for s, w in role_weight_overrides[r.key].items():
                if w <= 0:
                    r.skills.pop(s, None)
                else:
                    r.skills[s] = w
    members = [person(db, prof, role_key=str(m.team_role_id) if m.team_role_id else None) for m, prof in members_rows]
    member_ids = {m.user_id for m in members}
    owner_prof = db.get(Profile, team.owner_id)
    pool = candidate_pool(
        db,
        comp,
        exclude_users=member_ids,
        blocked_with=member_ids,
        team_institution=owner_prof.institution_id if owner_prof else None,
    )
    if extra_candidates:
        have = {c.user_id for c in pool.candidates}
        rules, disputed = competition_rules(db, comp.id), is_disputed(db, comp.id)
        for uid in extra_candidates:
            if uid in have or uid in member_ids:
                continue
            prof = db.get(Profile, uid)
            if prof is not None:
                pool.candidates.append(
                    person(
                        db,
                        prof,
                        eligibility=check_person(rules, person_facts(db, prof), disputed=disputed).person_status,
                    )
                )
    open_slots = max(0, team.max_members - len(members))
    role_slots = sum(r.slots for r in roles) - sum(1 for m in members if m.role_key in {r.key for r in roles})
    k_eff = min(open_slots, k if k is not None else max(1, role_slots))
    need = {s for r in roles for s in r.skills}
    have = {s for p in members + pool.candidates for s in p.skills}
    team_goals = sorted({g for m in members for g in m.goals})
    prob = Problem(
        roles=roles,
        members=members,
        candidates=pool.candidates,
        k=k_eff,
        relations=relations(have, need),
        team_goals=team_goals,
        team_mode=team.preferred_work_mode,
        weights=weights or Weights(),
        include=include or set(),
        exclude=exclude or set(),
    )
    return prob, pool, roles


def skill_names(db: Session, ids: set[int]) -> dict[int, str]:
    if not ids:
        return {}
    return {
        i: (vi or en)
        for i, en, vi in db.execute(select(Skill.id, Skill.name_en, Skill.name_vi).where(Skill.id.in_(ids)))
    }
