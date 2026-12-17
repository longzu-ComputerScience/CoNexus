from __future__ import annotations

import hashlib
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from conexus.api.deps import current_user, optional_user, verified_user
from conexus.competitions.views import card
from conexus.db import get_db
from conexus.errors import AppError, not_found
from conexus.matching import coverage, engine
from conexus.matching.build import (
    competition_rules,
    is_disputed,
    person_facts,
    skill_names,
    team_problem,
)
from conexus.matching.eligibility import check_person, check_team
from conexus.matching.topics import CUSTOM_MAX, IMPORTANCE_OF, plan_json, plan_roles, resolve_topic
from conexus.models import Competition, Profile, Skill, Team, TeamApplication, TeamMember, TeamRole, User
from conexus.security import rate_limit
from conexus.services import chat, recruitment
from conexus.services import teams as svc
from conexus.services.privacy import can_view_contact
from conexus.skills.taxonomy import load_taxonomy

router = APIRouter(prefix="/api", tags=["teams"])


def get_team(db: Session, team_id: str) -> Team:
    try:
        tid = uuid.UUID(team_id)
        team = db.get(Team, tid)
    except ValueError:
        team = db.scalar(select(Team).where(Team.slug == team_id))
    if team is None or team.status == "disbanded":
        raise not_found("Không tìm thấy đội")
    return team


def _can_see_team(db: Session, team: Team, viewer: User | None) -> bool:
    if team.visibility == "public":
        return True
    return viewer is not None and svc.membership(db, team.id, viewer.id) is not None


def team_payload(db: Session, team: Team, viewer: User | None) -> dict:
    comp = db.get(Competition, team.competition_id)
    tax = load_taxonomy()
    is_member = viewer is not None and svc.membership(db, team.id, viewer.id) is not None
    members = []
    for m in svc.active_members(db, team.id):
        prof = db.get(Profile, m.user_id)
        members.append(
            {
                "user_id": str(m.user_id),
                "handle": prof.handle,
                "display_name": prof.display_name,
                "role_title": m.role_title,
                "team_role_id": str(m.team_role_id) if m.team_role_id else None,
                "is_owner": m.user_id == team.owner_id,
                "joined_at": m.joined_at.isoformat(),
                "contact": prof.contact_info if is_member and can_view_contact(db, viewer, m.user_id) else None,
            }
        )
    skill_ids = {int(s["skill_id"]) for r in team.roles for s in r.skills}
    names = skill_names(db, skill_ids)
    out = {
        "id": str(team.id),
        "slug": team.slug,
        "name": team.name,
        "idea": team.idea,
        "looking_for": team.looking_for,
        "max_members": team.max_members,
        "recruitment_open": team.recruitment_open,
        "status": team.status,
        "visibility": team.visibility,
        "preferred_work_mode": team.preferred_work_mode,
        "topic": team.topic,
        "competition": card(comp),
        "members": members,
        "roles": [
            {
                "id": str(r.id),
                "title": r.title,
                "role_key": r.role_key,
                "slots": r.slots,
                "notes": r.notes,
                "role_name": tax.roles[r.role_key].name_vi if r.role_key in tax.roles else None,
                "filled": sum(1 for m in members if m["team_role_id"] == str(r.id)),
                "skills": [
                    {
                        "skill_id": int(s["skill_id"]),
                        "name": names.get(int(s["skill_id"])),
                        "importance": s.get("importance", "important"),
                    }
                    for s in r.skills
                ],
            }
            for r in team.roles
        ],
        "roles_version": roles_version(team),
        "viewer": {"is_member": is_member, "is_owner": viewer is not None and viewer.id == team.owner_id},
    }
    if viewer is not None and viewer.id == team.owner_id:
        apps = db.scalars(
            select(TeamApplication).where(TeamApplication.team_id == team.id, TeamApplication.status == "pending")
        ).all()
        out["pending"] = _app_payloads(db, apps)
    if is_member:
        rules = competition_rules(db, comp.id)
        disputed = is_disputed(db, comp.id)
        facts = {m["user_id"]: person_facts(db, db.get(Profile, uuid.UUID(m["user_id"]))) for m in members}
        out["eligibility"] = check_team(
            rules,
            list(facts.values()),
            team_min=comp.team_min,
            team_max=comp.team_max,
            cross_university=comp.cross_university,
            solo_allowed=bool(comp.solo_allowed),
            disputed=disputed,
        ).as_json()
        # The viewer's own result, shown only to them: the team verdict counts members without naming them.
        own = check_person(rules, facts[str(viewer.id)], disputed=disputed)
        out["eligibility"]["you"] = {
            "status": own.status,
            "profile_missing": sorted({r.kind for r in own.rules if r.status == "unknown" and r.gap == "profile"}),
        }
        m = svc.membership(db, team.id, viewer.id)
        out["viewer"]["chat_unread"] = chat.unread_count(db, team.id, viewer.id, m) if m else 0
    return out


def _by_id(db: Session, model, ids) -> dict:
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    key = model.user_id if model is Profile else model.id
    return {getattr(x, key.key): x for x in db.scalars(select(model).where(key.in_(ids)))}


def _app_payloads(db: Session, apps) -> list[dict]:
    """Applications with their person, team, role and competition, loaded in one query per kind."""
    profiles = _by_id(db, Profile, (a.user_id for a in apps))
    teams = _by_id(db, Team, (a.team_id for a in apps))
    roles = _by_id(db, TeamRole, (a.team_role_id for a in apps))
    comps = _by_id(db, Competition, (t.competition_id for t in teams.values()))
    out = []
    for a in apps:
        prof, team, role = profiles[a.user_id], teams[a.team_id], roles.get(a.team_role_id)
        out.append(
            {
                "id": str(a.id),
                "direction": a.direction,
                "status": a.status,
                "message": a.message,
                "role": role.title if role else None,
                "created_at": a.created_at.isoformat(),
                "expires_at": a.expires_at.isoformat() if a.expires_at else None,
                "user": {"user_id": str(a.user_id), "handle": prof.handle, "display_name": prof.display_name},
                "team": {
                    "id": str(team.id),
                    "name": team.name,
                    "slug": team.slug,
                    "competition": card(comps[team.competition_id]),
                },
            }
        )
    return out


def _app_payload(db: Session, a: TeamApplication) -> dict:
    return _app_payloads(db, [a])[0]


# ----------------------------------------------------------------------------------------------- CRUD
class TeamIn(BaseModel):
    competition_slug: str
    name: str = Field(min_length=2, max_length=120)
    idea: str | None = Field(default=None, max_length=3000)
    looking_for: str | None = Field(default=None, max_length=1000)
    max_members: int = Field(ge=1, le=20)
    visibility: Literal["public", "members"] = "public"
    preferred_work_mode: Literal["online", "offline", "hybrid", "any"] | None = None
    use_suggested_roles: bool = True
    # The topic the team works on: a listed topic's key, or the team's own wording. Neither = no topic.
    topic_key: str | None = Field(default=None, max_length=80)
    topic_custom: str | None = Field(default=None, max_length=CUSTOM_MAX * 2)
    # The plan role the creator takes (a key from the role plan). Never chosen for them.
    owner_role: str | None = Field(default=None, max_length=80)


class TeamPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    idea: str | None = Field(default=None, max_length=3000)
    looking_for: str | None = Field(default=None, max_length=1000)
    max_members: int | None = Field(default=None, ge=1, le=20)
    recruitment_open: bool | None = None
    visibility: Literal["public", "members"] | None = None
    preferred_work_mode: Literal["online", "offline", "hybrid", "any"] | None = None


@router.post("/teams", status_code=201)
def create_team(body: TeamIn, user: User = Depends(verified_user), db: Session = Depends(get_db)):
    from conexus.api.competitions import get_competition

    comp = get_competition(db, body.competition_slug, user)
    topic = resolve_topic(comp, body.topic_key, body.topic_custom)
    team = svc.create_team(
        db,
        user,
        comp,
        name=body.name,
        idea=body.idea,
        max_members=body.max_members,
        visibility=body.visibility,
        looking_for=body.looking_for,
        preferred_work_mode=body.preferred_work_mode,
    )
    team.topic = topic
    if body.use_suggested_roles:
        # The plan counts the creator: a team of N has at most N seats, one of them the leader's.
        plan = plan_roles(db, comp, topic=topic["name"] if topic else None, size=body.max_members)
        created = {}
        for i, p in enumerate(plan.roles):
            created[p.role.key] = role = _team_role(team, i, p.role)
            db.add(role)
        if body.owner_role:
            if body.owner_role not in created:
                raise AppError(422, "invalid_role", "Vai trò không có trong kế hoạch của đội.")
            db.flush()
            owner = svc.membership(db, team.id, user.id)
            owner.team_role_id, owner.role_title = created[body.owner_role].id, created[body.owner_role].title
    db.commit()
    return team_payload(db, team, user)


def _team_role(team: Team, position: int, r: engine.Role) -> TeamRole:
    return TeamRole(
        team_id=team.id,
        position=position,
        title=r.title[:80],
        role_key=r.role_key,
        slots=r.slots,
        skills=[{"skill_id": s, "importance": IMPORTANCE_OF.get(w, "important")} for s, w in r.skills.items()],
    )


def roles_version(team: Team) -> str:
    """A fingerprint of the team's roles; an edit based on another version is refused instead of overwriting."""
    data = [[str(r.id), r.position, r.title, r.role_key, r.slots, r.notes, r.skills] for r in team.roles]
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()[:16]


@router.get("/teams/{team_id}")
def read_team(team_id: str, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)):
    team = get_team(db, team_id)
    if not _can_see_team(db, team, viewer):
        raise not_found("Không tìm thấy đội")
    return team_payload(db, team, viewer)


@router.patch("/teams/{team_id}")
def update_team(team_id: str, body: TeamPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    svc.require_owner(team, user)
    data = body.model_dump(exclude_unset=True)
    comp = db.get(Competition, team.competition_id)
    if "max_members" in data:
        n = len(svc.active_members(db, team.id))
        if data["max_members"] < n:
            raise AppError(422, "below_current_size", f"Đội đang có {n} thành viên.")
        if comp.team_max and data["max_members"] > comp.team_max:
            raise AppError(422, "team_too_large", f"Thể lệ cho phép tối đa {comp.team_max} người.")
    for k, v in data.items():
        setattr(team, k, v)
    if team.status == "complete" and len(svc.active_members(db, team.id)) < team.max_members:
        team.status = "forming"
    db.commit()
    return team_payload(db, team, user)


class RoleIn(BaseModel):
    id: uuid.UUID | None = None  # an existing role keeps its identity, assignments and applications
    title: str = Field(min_length=2, max_length=80)
    role_key: str | None = None
    slots: int = Field(default=1, ge=1, le=10)
    notes: str | None = Field(default=None, max_length=1000)
    skills: list[dict] = Field(default_factory=list, max_length=15)

    @field_validator("skills")
    @classmethod
    def _skills(cls, v):
        for s in v:
            if (
                not isinstance(s.get("skill_id"), int)
                or s.get("importance", "important") not in engine.IMPORTANCE_WEIGHT
            ):
                raise ValueError("invalid skill requirement")
        return v


class RolesIn(BaseModel):
    roles: list[RoleIn] = Field(max_length=10)
    # The roles_version the editor started from; a different current version means someone else changed the roles.
    version: str | None = Field(default=None, max_length=32)
    # Removing a role someone holds or applied for needs an explicit yes (the editor asks first).
    confirm_removals: bool = False


@router.put("/teams/{team_id}/roles")
def replace_roles(team_id: str, body: RolesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Save the team's roles in one transaction. Roles sent with their id are updated in place, so the members who
    hold them and the applications for them stay attached; roles left out are removed, after confirmation when held."""
    team = get_team(db, team_id)
    svc.require_owner(team, user)
    if body.version is not None and body.version != roles_version(team):
        raise AppError(409, "roles_changed", "Vai trò của đội vừa được thay đổi ở nơi khác. Tải lại để xem bản mới.")
    current = {r.id: r for r in team.roles}
    sent = [r.id for r in body.roles if r.id is not None]
    if len(set(sent)) != len(sent) or any(i not in current for i in sent):
        raise AppError(422, "invalid_role", "Vai trò không thuộc đội.")
    members = svc.active_members(db, team.id)
    held: dict[uuid.UUID, int] = {}
    for m in members:
        if m.team_role_id:
            held[m.team_role_id] = held.get(m.team_role_id, 0) + 1
    for r in body.roles:
        if r.id is not None and r.slots < held.get(r.id, 0):
            raise AppError(
                422,
                "slots_below_filled",
                f"“{r.title}” đang có {held[r.id]} người đảm nhận, cần ít nhất {held[r.id]} chỗ.",
            )
    removed = [current[i] for i in current.keys() - set(sent)]
    applied = (
        dict(
            db.execute(
                select(TeamApplication.team_role_id, func.count())
                .where(
                    TeamApplication.team_role_id.in_([r.id for r in removed]),
                    TeamApplication.status == "pending",
                )
                .group_by(TeamApplication.team_role_id)
            ).all()
        )
        if removed
        else {}
    )
    in_use = [
        {"id": str(r.id), "title": r.title, "members": held.get(r.id, 0), "pending_applications": applied.get(r.id, 0)}
        for r in removed
        if held.get(r.id) or applied.get(r.id)
    ]
    if in_use and not body.confirm_removals:
        raise AppError(
            409, "roles_in_use", "Có vai trò đang có người đảm nhận hoặc ứng tuyển.", details={"roles": in_use}
        )
    valid = set(db.scalars(select(Skill.id).where(Skill.id.in_({s["skill_id"] for r in body.roles for s in r.skills}))))
    gone = {r.id for r in removed}
    for m in members:
        if m.team_role_id in gone:
            m.team_role_id, m.role_title = None, None  # the role no longer exists; its title would mislead
    for r in removed:
        team.roles.remove(r)  # pending applications keep their status; their role link is cleared by the database
    db.flush()
    for i, r in enumerate(body.roles):
        row = current[r.id] if r.id is not None else TeamRole(team_id=team.id)
        row.position, row.title, row.role_key, row.slots, row.notes = i, r.title, r.role_key, r.slots, r.notes
        row.skills = [s for s in r.skills if s["skill_id"] in valid]
        if r.id is None:
            db.add(row)
        else:
            for m in members:
                if m.team_role_id == row.id and m.role_title:
                    m.role_title = row.title  # a renamed role renames its holders' title
    db.commit()
    db.refresh(team)
    return team_payload(db, team, user)


class TopicIn(BaseModel):
    key: str | None = Field(default=None, max_length=80)
    custom: str | None = Field(default=None, max_length=CUSTOM_MAX * 2)


@router.put("/teams/{team_id}/topic")
def set_topic(team_id: str, body: TopicIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The topic the team works on. Shared team data: members see it, only the owner sets it. Roles are not changed
    here; the plan for the new topic is offered separately (role-plan) and applied only when the owner adds it."""
    team = get_team(db, team_id)
    svc.require_owner(team, user)
    team.topic = resolve_topic(db.get(Competition, team.competition_id), body.key, body.custom)
    db.commit()
    return team_payload(db, team, user)


def _missing(team: Team, plan: dict) -> list[dict]:
    have = {r.role_key for r in team.roles if r.role_key} | {r.title.casefold() for r in team.roles}
    return [p for p in plan["roles"] if p["role_key"] not in have and p["title"].casefold() not in have]


@router.get("/teams/{team_id}/role-plan")
def team_role_plan(team_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The plan for the team's topic and size, and which of its roles the team does not have yet (preview only)."""
    team = get_team(db, team_id)
    if svc.membership(db, team.id, user.id) is None:
        raise not_found("Không tìm thấy đội")
    plan = plan_json(db, db.get(Competition, team.competition_id), team.topic, team.max_members)
    seats = team.max_members - sum(r.slots for r in team.roles)
    return {**plan, "missing": _missing(team, plan), "free_seats": max(0, seats), "roles_version": roles_version(team)}


class AddPlannedIn(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=10)
    version: str = Field(max_length=32)


@router.post("/teams/{team_id}/roles/planned")
def add_planned_roles(
    team_id: str, body: AddPlannedIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    """Add chosen roles from the plan. Existing roles, their holders and applications are left as they are."""
    team = get_team(db, team_id)
    svc.require_owner(team, user)
    if body.version != roles_version(team):
        raise AppError(409, "roles_changed", "Vai trò của đội vừa được thay đổi ở nơi khác. Tải lại để xem bản mới.")
    comp = db.get(Competition, team.competition_id)
    plan = plan_roles(db, comp, topic=(team.topic or {}).get("name"), size=team.max_members)
    missing = {p["key"] for p in _missing(team, plan_json(db, comp, team.topic, team.max_members))}
    chosen = [p.role for p in plan.roles if p.role.key in body.keys and p.role.key in missing]
    if not chosen:
        raise AppError(422, "nothing_to_add", "Các vai trò này đã có trong đội.")
    if len(team.roles) + len(chosen) > 10:
        raise AppError(422, "too_many_roles", "Một đội có tối đa 10 vai trò.")
    start = max((r.position for r in team.roles), default=-1) + 1
    for i, r in enumerate(chosen):
        db.add(_team_role(team, start + i, r))
    db.commit()
    db.refresh(team)
    return team_payload(db, team, user)


# ----------------------------------------------------------------------------------------------- membership
class InviteIn(BaseModel):
    user_id: uuid.UUID
    role_id: uuid.UUID | None = None
    message: str | None = Field(default=None, max_length=1000)


class InvitesIn(BaseModel):
    invites: list[InviteIn] = Field(min_length=1, max_length=10)


@router.post("/teams/{team_id}/invitations", status_code=201)
def send_invitations(team_id: str, body: InvitesIn, user: User = Depends(verified_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    results = []
    for inv in body.invites:
        try:
            app = svc.invite(db, team, user, inv.user_id, role_id=inv.role_id, message=inv.message)
            db.commit()
            results.append({"user_id": str(inv.user_id), "ok": True, "application_id": str(app.id)})
        except AppError as exc:
            db.rollback()
            if len(body.invites) == 1:
                raise
            results.append({"user_id": str(inv.user_id), "ok": False, "code": exc.code, "message": exc.message})
    return {"results": results}


class JoinIn(BaseModel):
    role_id: uuid.UUID | None = None
    message: str | None = Field(default=None, max_length=1000)


@router.post("/teams/{team_id}/join-requests", status_code=201)
def join_request(team_id: str, body: JoinIn, user: User = Depends(verified_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    if not _can_see_team(db, team, user):
        raise not_found("Không tìm thấy đội")
    app = svc.request_join(db, team, user, role_id=body.role_id, message=body.message)
    db.commit()
    return _app_payload(db, app)


@router.get("/me/applications")
def my_applications(user: User = Depends(current_user), db: Session = Depends(get_db)):
    # Leaving as the last member disbands the team without rewriting past applications.
    # Remove impossible decisions before the inbox limit, but keep answered history.
    disbanded = select(Team.id).where(Team.status == "disbanded")
    relevant = or_(TeamApplication.status != "pending", TeamApplication.team_id.not_in(disbanded))
    incoming = db.scalars(
        select(TeamApplication)
        .where(TeamApplication.user_id == user.id, TeamApplication.direction == "invite", relevant)
        .order_by(TeamApplication.created_at.desc())
        .limit(100)
    ).all()
    outgoing = db.scalars(
        select(TeamApplication)
        .where(TeamApplication.user_id == user.id, TeamApplication.direction == "request", relevant)
        .order_by(TeamApplication.created_at.desc())
        .limit(100)
    ).all()
    owned = select(Team.id).where(Team.owner_id == user.id, Team.status != "disbanded")
    to_review = db.scalars(
        select(TeamApplication).where(
            TeamApplication.team_id.in_(owned),
            TeamApplication.direction == "request",
            TeamApplication.status == "pending",
        )
    ).all()
    return {
        "invitations": _app_payloads(db, incoming),
        "requests": _app_payloads(db, outgoing),
        "to_review": _app_payloads(db, to_review),
    }


@router.post("/applications/{app_id}/accept")
def accept(app_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    app = svc.respond(db, app_id, user, True)
    db.commit()
    return _app_payload(db, app)


@router.post("/applications/{app_id}/decline")
def decline(app_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    app = svc.respond(db, app_id, user, False)
    db.commit()
    return _app_payload(db, app)


@router.post("/applications/{app_id}/withdraw")
def withdraw(app_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    app = svc.withdraw(db, app_id, user)
    db.commit()
    return _app_payload(db, app)


@router.post("/teams/{team_id}/leave")
def leave(team_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    svc.leave(db, team, user)
    db.commit()
    return {"ok": True}


class UserRef(BaseModel):
    user_id: uuid.UUID


@router.post("/teams/{team_id}/remove-member")
def remove_member(team_id: str, body: UserRef, user: User = Depends(current_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    svc.remove_member(db, team, user, body.user_id)
    db.commit()
    return {"ok": True}


@router.post("/teams/{team_id}/transfer")
def transfer(team_id: str, body: UserRef, user: User = Depends(current_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    svc.transfer(db, team, user, body.user_id)
    db.commit()
    return {"ok": True}


class MemberRoleIn(BaseModel):
    user_id: uuid.UUID
    team_role_id: uuid.UUID | None = None
    role_title: str | None = Field(default=None, max_length=80)


@router.post("/teams/{team_id}/member-role")
def set_member_role(
    team_id: str, body: MemberRoleIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    team = get_team(db, team_id)
    svc.require_owner(team, user)
    m = svc.membership(db, team.id, body.user_id)
    if m is None:
        raise not_found("Không tìm thấy thành viên")
    if body.team_role_id and not db.scalar(
        select(TeamRole.id).where(TeamRole.id == body.team_role_id, TeamRole.team_id == team.id)
    ):
        raise AppError(422, "invalid_role", "Vai trò không thuộc đội.")
    m.team_role_id = body.team_role_id
    role = db.get(TeamRole, body.team_role_id) if body.team_role_id else None
    # Unassigning clears the title too; keeping the old one would show a role the member no longer holds.
    m.role_title = body.role_title or (role.title if role else None)
    db.commit()
    return {"ok": True}


@router.get("/me/teams")
def my_teams(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The viewer's teams with what each one needs from them. A fixed number of queries whatever the team count."""
    rows = db.execute(
        select(Team, TeamMember)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(TeamMember.user_id == user.id, TeamMember.status == "active", Team.status != "disbanded")
        .order_by(Team.updated_at.desc())
    ).all()
    if not rows:
        return {"teams": []}
    ids = [t.id for t, _ in rows]
    members, roles = svc.seats(db, ids)
    comps = _by_id(db, Competition, (t.competition_id for t, _ in rows))
    owned = [t.id for t, _ in rows if t.owner_id == user.id]
    pending = dict(
        db.execute(
            select(TeamApplication.team_id, func.count())
            .where(
                TeamApplication.team_id.in_(owned),
                TeamApplication.direction == "request",
                TeamApplication.status == "pending",
            )
            .group_by(TeamApplication.team_id)
        ).all()
        if owned
        else []
    )
    unread = chat.unread_counts(db, user.id, ids)
    out = []
    for t, m in rows:
        filled = members.get(t.id, {})
        own_role = next((r.title for r in roles.get(t.id, []) if r.id == m.team_role_id), None)
        out.append(
            {
                "id": str(t.id),
                "slug": t.slug,
                "name": t.name,
                "status": t.status,
                "is_owner": t.owner_id == user.id,
                "my_role": own_role or m.role_title,
                "members": sum(filled.values()),
                "max_members": t.max_members,
                "recruitment_open": t.recruitment_open,
                "open_roles": [o["title"] for o in svc.role_openings(roles.get(t.id, []), filled) if o["open"]]
                if svc.is_recruiting(t, sum(filled.values()))
                else [],
                "pending_requests": pending.get(t.id, 0),
                "chat_unread": unread.get(t.id, 0),
                "competition": card(comps[t.competition_id]),
            }
        )
    return {"teams": out}


@router.get("/r/{slug}")
def recruitment_page(slug: str, db: Session = Depends(get_db), viewer: User | None = Depends(optional_user)):
    """Shareable, public recruitment page. Never exposes contact details."""
    team = db.scalar(select(Team).where(Team.slug == slug))
    if team is None or team.status == "disbanded" or team.visibility != "public":
        raise not_found("Không tìm thấy trang tuyển thành viên")
    data = team_payload(db, team, None)
    for m in data["members"]:
        m["contact"] = None
    data["viewer"] = {
        "is_member": viewer is not None and svc.membership(db, team.id, viewer.id) is not None,
        "logged_in": viewer is not None,
    }
    return data


# ----------------------------------------------------------------------------------------------- composer
class WeightsIn(BaseModel):
    coverage: float = Field(default=0.5, ge=0, le=1)
    role_fit: float = Field(default=0.25, ge=0, le=1)
    reciprocity: float = Field(default=0.15, ge=0, le=1)
    availability: float = Field(default=0.1, ge=0, le=1)


class ComposerIn(BaseModel):
    candidate_ids: list[uuid.UUID] = Field(default_factory=list, max_length=10)
    assignments: dict[str, str] = Field(default_factory=dict)  # user_id -> role key
    include: list[uuid.UUID] = Field(default_factory=list, max_length=10)
    exclude: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    weights: WeightsIn | None = None
    role_weights: dict[str, dict[int, float]] = Field(default_factory=dict)
    k: int | None = Field(default=None, ge=1, le=10)
    alternatives: int = Field(default=3, ge=1, le=5)


def _weights(w: WeightsIn | None) -> engine.Weights:
    if w is None:
        return engine.Weights()
    total = w.coverage + w.role_fit + w.reciprocity + w.availability or 1.0
    return engine.Weights(
        coverage=w.coverage / total,
        role_fit=w.role_fit / total,
        reciprocity=w.reciprocity / total,
        availability=w.availability / total,
    )


def _person_card(db: Session, p: engine.Person) -> dict:
    prof = db.get(Profile, p.user_id)
    return {
        "user_id": str(p.user_id),
        "handle": prof.handle,
        "display_name": prof.display_name,
        "major": prof.major,
        "eligibility": p.eligibility,
        "student_verified": prof.student_verified_at is not None,
        "weekly_hours": p.weekly_hours,
        "availability": p.availability,
    }


def _member_matrix(prob: engine.Problem, people: list[engine.Person]) -> list[dict]:
    return [
        {"user_id": str(p.user_id), "credits": {str(s): round(prob.credit(p, s), 3) for s in prob.required}}
        for p in people
    ]


class MessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)
    client_id: uuid.UUID


class ReadIn(BaseModel):
    seq: int = Field(ge=0)


@router.get("/teams/{team_id}/messages")
def team_messages(
    team_id: str,
    after: int | None = Query(default=None, ge=0),
    before: int | None = Query(default=None, ge=0),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    return chat.list_messages(db, get_team(db, team_id), user, after=after, before=before)


@router.post("/teams/{team_id}/messages", status_code=201)
def send_message(team_id: str, body: MessageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return chat.post(db, get_team(db, team_id), user, body.body, body.client_id)


@router.post("/teams/{team_id}/messages/read", status_code=204)
def read_messages(team_id: str, body: ReadIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    chat.mark_read(db, get_team(db, team_id), user, body.seq)
    db.commit()
    return Response(status_code=204)


class PreferenceIn(BaseModel):
    text: str = Field(min_length=2, max_length=200)
    required: bool = False


class DraftIn(BaseModel):
    role_id: uuid.UUID | None = None
    preferences: list[PreferenceIn] = Field(default_factory=list, max_length=6)
    use_model: bool = True


class RecruitmentIn(BaseModel):
    role_id: uuid.UUID | None = None
    text: str = Field(max_length=1000)
    base: str | None = Field(default=None, max_length=1000)


@router.post("/teams/{team_id}/recruitment/draft")
def recruitment_draft(team_id: str, body: DraftIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"recruit-draft:{user.id}", limit=30, window_s=3600)
    prefs = [recruitment.Preference(p.text.strip(), p.required) for p in body.preferences]
    return recruitment.draft(
        db, get_team(db, team_id), user, role_id=body.role_id, prefs=prefs, use_model=body.use_model
    )


@router.put("/teams/{team_id}/recruitment")
def recruitment_save(
    team_id: str, body: RecruitmentIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    return recruitment.save(db, get_team(db, team_id), user, role_id=body.role_id, text=body.text, base=body.base)


@router.get("/teams/{team_id}/coverage")
def team_role_coverage(team_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Role-level coverage of the current members only (no candidate pool), for the competition page chart."""
    team = get_team(db, team_id)
    svc.require_member(db, team, user)
    return coverage.team_coverage(db, team, db.get(Competition, team.competition_id))


@router.get("/teams/{team_id}/composer")
def composer_state(team_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    team = get_team(db, team_id)
    svc.require_member(db, team, user)
    engine.warm()
    prob, pool, roles = team_problem(db, team)
    names = skill_names(db, set(prob.required))
    base = engine.evaluate(prob, [])
    ranked = engine.rank_candidates(prob, limit=30)
    return {
        "team": {
            "id": str(team.id),
            "name": team.name,
            "max_members": team.max_members,
            "open_slots": max(0, team.max_members - len(prob.members)),
            "k": prob.k,
            "is_owner": team.owner_id == user.id,
        },
        "roles": [
            {
                "key": r.key,
                "title": r.title,
                "slots": r.slots,
                "role_key": r.role_key,
                "skills": [{"skill_id": s, "name": names.get(s), "weight": w} for s, w in r.skills.items()],
            }
            for r in roles
        ],
        "requirements": [{"skill_id": s, "name": names.get(s), "weight": w} for s, w in prob.required.items()],
        "members": [{**_person_card(db, m), "role_key": m.role_key} for m in prob.members],
        "member_credits": _member_matrix(prob, prob.members),
        "coverage": {
            "overall": base["coverage"],
            "per_skill": {str(s): round(v, 3) for s, v in base["per_skill"].items()},
        },
        "candidates": [
            {
                **_person_card(db, r["person"]),
                "best_role": r["assignment"].role.title,
                "best_role_key": r["assignment"].role.key,
                "role_fit": round(r["assignment"].fit, 3),
                "preference": round(r["assignment"].preference, 3),
                "objective_gain": r["objective_gain"],
                "coverage_gain": r["coverage_gain"],
                "skill_gains": [{"skill_id": s, "name": names.get(s), "gain": g} for s, g in r["skill_gains"].items()],
            }
            for r in ranked
        ],
        "candidate_credits": _member_matrix(prob, [r["person"] for r in ranked]),
        "pool_excluded": pool.excluded,
        "weights": engine.Weights().__dict__,
    }


@router.post("/teams/{team_id}/composer/evaluate")
def composer_evaluate(
    team_id: str, body: ComposerIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    """Simulate a hand-picked configuration. Simulated candidates are not members until they accept."""
    team = get_team(db, team_id)
    svc.require_member(db, team, user)
    prob, _pool, roles = team_problem(
        db,
        team,
        weights=_weights(body.weights),
        role_weight_overrides=body.role_weights,
        k=len(body.candidate_ids) or None,
        extra_candidates=body.candidate_ids,
    )
    if len(body.candidate_ids) > max(0, team.max_members - len(prob.members)):
        raise AppError(422, "over_capacity", "Số người mô phỏng vượt quá số chỗ còn trống.")
    by_id = {c.user_id: c for c in prob.candidates}
    people = []
    for cid in body.candidate_ids:
        p = by_id.get(cid)
        if p is None:
            raise AppError(422, "unknown_candidate", "Ứng viên không còn trong danh sách.")
        people.append(p)
    role_keys = {r.key for r in roles}
    fixed = {uuid.UUID(uid): key for uid, key in body.assignments.items() if key in role_keys}
    chosen, over = engine.assign_roles(prob, people, fixed)
    sol = engine.Solution("manual", "feasible", chosen, engine.evaluate(prob, chosen), 0.0)
    names = skill_names(db, set(prob.required))
    comp = db.get(Competition, team.competition_id)
    facts = [person_facts(db, db.get(Profile, p.user_id)) for p in prob.members + [a.person for a in chosen]]
    elig = check_team(
        competition_rules(db, comp.id),
        facts,
        team_min=comp.team_min,
        team_max=comp.team_max,
        cross_university=comp.cross_university,
        solo_allowed=bool(comp.solo_allowed),
        disputed=is_disputed(db, comp.id),
    )
    return {
        "configuration": engine.explain(prob, sol, names),
        "team_eligibility": elig.as_json(),
        "over_capacity": over,
    }


@router.post("/teams/{team_id}/composer/optimize")
def composer_optimize(
    team_id: str, body: ComposerIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    team = get_team(db, team_id)
    svc.require_member(db, team, user)
    prob, _pool, _roles = team_problem(
        db,
        team,
        k=body.k,
        weights=_weights(body.weights),
        include=set(body.include),
        exclude=set(body.exclude),
        role_weight_overrides=body.role_weights,
    )
    names = skill_names(db, set(prob.required))
    if not prob.roles:
        return {
            "configurations": [],
            "status": "no_requirements",
            "message": "Đội chưa có vai trò hoặc kỹ năng cần tuyển.",
        }
    if prob.k == 0:
        return {"configurations": [], "status": "full", "message": "Đội đã đủ thành viên."}
    sols = engine.alternatives(prob, n=body.alternatives)
    configs = [engine.explain(prob, s, names) for s in sols]
    if configs and len(configs) > 1:
        best = configs[0]["per_skill"]
        for c in configs[1:]:
            ups = [x["name"] for x, b in zip(c["per_skill"], best, strict=True) if x["after"] > b["after"] + 0.05]
            downs = [x["name"] for x, b in zip(c["per_skill"], best, strict=True) if x["after"] < b["after"] - 0.05]
            c["tradeoff"] = {
                "stronger": ups[:4],
                "weaker": downs[:4],
                "objective_delta": round(c["after"]["objective"] - configs[0]["after"]["objective"], 4),
            }
    status = sols[0].status if sols else "empty"
    return {
        "configurations": configs,
        "status": status,
        "message": None if configs and configs[0]["added"] else "Chưa có ứng viên phù hợp trong danh sách tìm đội.",
    }
