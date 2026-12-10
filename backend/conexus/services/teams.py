"""Team lifecycle. All membership changes happen in transactions that lock the team row, and the database
enforces one active team per student per competition, so concurrent acceptances cannot overfill a team."""

from __future__ import annotations

import secrets
import uuid
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from conexus.competitions.status import ACTIVE_STATUSES, status_of
from conexus.db import utcnow
from conexus.errors import AppError, conflict, forbidden, not_found
from conexus.matching.build import competition_rules, is_disputed, person_facts
from conexus.matching.eligibility import check_person
from conexus.models import (
    Competition,
    CompetitionInterest,
    Profile,
    Team,
    TeamApplication,
    TeamMember,
    TeamRole,
    User,
)
from conexus.notify import notify
from conexus.security import outreach_limit, rate_limit
from conexus.services.privacy import can_view_profile, connected, is_blocked

INVITE_TTL = timedelta(days=14)


def new_slug() -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(secrets.choice(alphabet) for _ in range(8))


def active_members(db: Session, team_id: uuid.UUID) -> list[TeamMember]:
    return list(
        db.scalars(
            select(TeamMember)
            .where(TeamMember.team_id == team_id, TeamMember.status == "active")
            .order_by(TeamMember.joined_at)
        )
    )


def seats(db: Session, team_ids: list[uuid.UUID]) -> tuple[dict, dict]:
    """For many teams in two queries: active members per team and role ({team: {role_id or None: n}}), and each
    team's roles in order ({team: [TeamRole]})."""
    if not team_ids:
        return {}, {}
    filled: dict = {}
    for team_id, role_id, n in db.execute(
        select(TeamMember.team_id, TeamMember.team_role_id, func.count())
        .where(TeamMember.team_id.in_(team_ids), TeamMember.status == "active")
        .group_by(TeamMember.team_id, TeamMember.team_role_id)
    ):
        filled.setdefault(team_id, {})[role_id] = n
    roles: dict = {}
    for r in db.scalars(
        select(TeamRole).where(TeamRole.team_id.in_(team_ids)).order_by(TeamRole.team_id, TeamRole.position)
    ):
        roles.setdefault(r.team_id, []).append(r)
    return filled, roles


def role_openings(roles: list[TeamRole], filled: dict) -> list[dict]:
    """Each role with its slots, how many are taken and how many are left. A role is taken only by a member assigned
    to it, never by someone who merely has the skills."""
    out = []
    for r in roles:
        taken = filled.get(r.id, 0)
        out.append(
            {"id": str(r.id), "title": r.title, "slots": r.slots, "filled": taken, "open": max(0, r.slots - taken)}
        )
    return out


def other_institution(db: Session, team: Team, user_id: uuid.UUID) -> bool:
    """Joining would make a same-institution-only team mixed: both the person's and the members' schools are known
    and differ. An undeclared school stays open (the team verdict says so), as Team Composer treats it."""
    comp = db.get(Competition, team.competition_id)
    if comp is None or comp.cross_university != "same_institution_only":
        return False
    mine = db.scalar(select(Profile.institution_id).where(Profile.user_id == user_id))
    if mine is None:
        return False
    theirs = set(
        db.scalars(
            select(Profile.institution_id)
            .join(TeamMember, TeamMember.user_id == Profile.user_id)
            .where(TeamMember.team_id == team.id, TeamMember.status == "active", Profile.institution_id.is_not(None))
        )
    )
    return bool(theirs) and theirs != {mine}


def is_recruiting(team: Team, members: int) -> bool:
    """Taking members now: recruitment switched on, still forming, and a seat free."""
    return team.recruitment_open and team.status == "forming" and members < team.max_members


def membership(db: Session, team_id: uuid.UUID, user_id: uuid.UUID) -> TeamMember | None:
    return db.scalar(
        select(TeamMember).where(
            TeamMember.team_id == team_id, TeamMember.user_id == user_id, TeamMember.status == "active"
        )
    )


def require_member(db: Session, team: Team, user: User) -> TeamMember:
    m = membership(db, team.id, user.id)
    if m is None:
        raise forbidden("Chỉ thành viên của đội mới thực hiện được thao tác này.")
    return m


def require_owner(team: Team, user: User) -> None:
    if team.owner_id != user.id:
        raise forbidden("Chỉ trưởng nhóm mới thực hiện được thao tác này.")


def user_team_in_competition(db: Session, user_id: uuid.UUID, comp_id: uuid.UUID) -> TeamMember | None:
    return db.scalar(
        select(TeamMember).where(
            TeamMember.user_id == user_id, TeamMember.competition_id == comp_id, TeamMember.status == "active"
        )
    )


def _set_interest_has_team(db: Session, user_id: uuid.UUID, comp_id: uuid.UUID) -> None:
    row = db.get(CompetitionInterest, (user_id, comp_id))
    if row is None:
        db.add(CompetitionInterest(user_id=user_id, competition_id=comp_id, status="has_team", visible_in_pool=False))
    else:
        row.status, row.visible_in_pool = "has_team", False


def create_team(
    db: Session,
    user: User,
    comp: Competition,
    *,
    name: str,
    idea: str | None,
    max_members: int,
    visibility: str,
    looking_for: str | None,
    preferred_work_mode: str | None,
) -> Team:
    if status_of(comp) not in ACTIVE_STATUSES + ("unknown",):
        raise AppError(422, "competition_closed", "Cuộc thi đã đóng đăng ký.")
    if comp.team_max is not None and max_members > comp.team_max:
        raise AppError(422, "team_too_large", f"Thể lệ cho phép tối đa {comp.team_max} người.")
    if user_team_in_competition(db, user.id, comp.id):
        raise conflict("already_in_team", "Bạn đã có đội cho cuộc thi này.")
    team = Team(
        slug=new_slug(),
        competition_id=comp.id,
        owner_id=user.id,
        name=name,
        idea=idea,
        looking_for=looking_for,
        max_members=max_members,
        visibility=visibility,
        preferred_work_mode=preferred_work_mode,
    )
    db.add(team)
    db.flush()
    db.add(TeamMember(team_id=team.id, competition_id=comp.id, user_id=user.id, role_title="Trưởng nhóm"))
    _set_interest_has_team(db, user.id, comp.id)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("already_in_team", "Bạn đã có đội cho cuộc thi này.") from exc
    return team


def _check_capacity(db: Session, team: Team) -> int:
    n = db.scalar(
        select(func.count()).select_from(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")
    )
    if n >= team.max_members:
        raise conflict("team_full", "Đội đã đủ thành viên.")
    return n


def invite(
    db: Session, team: Team, actor: User, target_id: uuid.UUID, *, role_id: uuid.UUID | None, message: str | None
) -> TeamApplication:
    require_owner(team, actor)
    rate_limit(db, f"invite:{actor.id}", limit=outreach_limit(actor, 30, 5), window_s=86400)
    if target_id == actor.id:
        raise AppError(422, "invalid_target", "Không thể tự mời chính mình.")
    target = db.get(User, target_id)
    prof = db.get(Profile, target_id)
    if target is None or prof is None or target.status != "active":
        raise not_found("Không tìm thấy người dùng")
    if is_blocked(db, actor.id, target_id):
        raise forbidden("Không thể gửi lời mời tới người dùng này.")
    discoverable = db.scalar(
        select(CompetitionInterest.visible_in_pool).where(
            CompetitionInterest.user_id == target_id, CompetitionInterest.competition_id == team.competition_id
        )
    )
    if not (discoverable or connected(db, actor.id, target_id) or can_view_profile(db, actor, prof)):
        raise forbidden("Người dùng này không nhận lời mời.")
    if prof.seeking_status == "not_looking" and not connected(db, actor.id, target_id):
        raise AppError(422, "not_looking", "Người này hiện không tìm đội.")
    if not team.recruitment_open:
        raise AppError(422, "recruitment_closed", "Đội đang đóng tuyển thành viên.")
    if user_team_in_competition(db, target_id, team.competition_id):
        raise conflict("target_has_team", "Người này đã có đội cho cuộc thi.")
    _check_capacity(db, team)
    if role_id and not db.scalar(select(TeamRole.id).where(TeamRole.id == role_id, TeamRole.team_id == team.id)):
        raise AppError(422, "invalid_role", "Vai trò không thuộc đội.")
    app = TeamApplication(
        team_id=team.id,
        user_id=target_id,
        direction="invite",
        team_role_id=role_id,
        message=message,
        created_by=actor.id,
        expires_at=utcnow() + INVITE_TTL,
    )
    db.add(app)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("duplicate_application", "Đã có lời mời hoặc yêu cầu đang chờ với người này.") from exc
    notify(
        db,
        target_id,
        kind="team_invitation",
        title=f"Lời mời tham gia đội {team.name}",
        body=message,
        link="/me/invitations",
        dedupe_key=f"app:{app.id}",
        data={"application_id": str(app.id)},
    )
    return app


def request_join(
    db: Session, team: Team, user: User, *, role_id: uuid.UUID | None, message: str | None
) -> TeamApplication:
    rate_limit(db, f"join:{user.id}", limit=outreach_limit(user, 20, 5), window_s=86400)
    if not team.recruitment_open or team.status != "forming":
        raise AppError(422, "recruitment_closed", "Đội đang đóng tuyển thành viên.")
    if membership(db, team.id, user.id):
        raise conflict("already_member", "Bạn đã là thành viên của đội.")
    if is_blocked(db, user.id, team.owner_id):
        raise forbidden("Không thể gửi yêu cầu tới đội này.")
    if user_team_in_competition(db, user.id, team.competition_id):
        raise conflict("already_in_team", "Bạn đã có đội cho cuộc thi này.")
    _check_capacity(db, team)
    elig = check_person(
        competition_rules(db, team.competition_id),
        person_facts(db, db.get(Profile, user.id)),
        disputed=is_disputed(db, team.competition_id),
    )
    if elig.status == "ineligible":
        raise AppError(422, "ineligible", "Bạn chưa đáp ứng điều kiện tham gia cuộc thi.", elig.as_json())
    if other_institution(db, team, user.id):
        raise AppError(422, "other_institution", "Thể lệ yêu cầu thành viên cùng một trường với đội.")
    if role_id and not db.scalar(select(TeamRole.id).where(TeamRole.id == role_id, TeamRole.team_id == team.id)):
        raise AppError(422, "invalid_role", "Vai trò không thuộc đội.")
    app = TeamApplication(
        team_id=team.id,
        user_id=user.id,
        direction="request",
        team_role_id=role_id,
        message=message,
        created_by=user.id,
        expires_at=utcnow() + INVITE_TTL,
    )
    db.add(app)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("duplicate_application", "Bạn đã có yêu cầu đang chờ với đội này.") from exc
    prof = db.get(Profile, user.id)
    notify(
        db,
        team.owner_id,
        kind="join_request",
        title=f"{prof.display_name} muốn tham gia {team.name}",
        body=message,
        link=f"/teams/{team.id}",
        dedupe_key=f"app:{app.id}",
        data={"application_id": str(app.id)},
    )
    return app


def respond(db: Session, app_id: uuid.UUID, actor: User, accept: bool) -> TeamApplication:
    # Lock order: team first, then the application. Accepting can cancel the team's other pending applications, so
    # locking our own application first would deadlock against a concurrent acceptance for the same team.
    team_id = db.scalar(select(TeamApplication.team_id).where(TeamApplication.id == app_id))
    if team_id is None:
        raise not_found("Không tìm thấy lời mời")
    team = db.scalar(select(Team).where(Team.id == team_id).with_for_update())
    app = db.scalar(select(TeamApplication).where(TeamApplication.id == app_id).with_for_update())
    if app is None or team is None:
        raise not_found("Không tìm thấy lời mời")
    responder = app.user_id if app.direction == "invite" else team.owner_id
    if actor.id != responder:
        raise not_found("Không tìm thấy lời mời")
    if app.status != "pending":
        raise conflict("not_pending", "Lời mời không còn hiệu lực.")
    if app.expires_at and app.expires_at < utcnow():
        app.status = "expired"
        db.flush()
        raise conflict("expired", "Lời mời đã hết hạn.")
    if not accept:
        app.status, app.responded_at = "declined", utcnow()
        notify(
            db,
            app.created_by or team.owner_id,
            kind="application_declined",
            title=f"Lời mời/yêu cầu với đội {team.name} đã bị từ chối",
            link=f"/teams/{team.id}",
            dedupe_key=f"app-resp:{app.id}",
        )
        return app
    _check_capacity(db, team)  # team row is locked: concurrent acceptances serialise here
    # Re-check what may have changed since the invitation or request was sent.
    if team.status == "disbanded":
        app.status, app.responded_at = "cancelled", utcnow()
        db.flush()
        raise conflict("team_disbanded", "Đội này đã giải tán.")
    members = active_members(db, team.id)
    if any(is_blocked(db, app.user_id, m.user_id) for m in members):
        raise forbidden("Không thể tham gia đội này.")
    elig = check_person(
        competition_rules(db, team.competition_id),
        person_facts(db, db.get(Profile, app.user_id)),
        disputed=is_disputed(db, team.competition_id),
    )
    if elig.status == "ineligible":
        raise AppError(422, "ineligible", "Người này chưa đáp ứng điều kiện tham gia cuộc thi.", elig.as_json())
    if other_institution(db, team, app.user_id):
        raise AppError(422, "other_institution", "Thể lệ yêu cầu thành viên cùng một trường với đội.")
    role = db.get(TeamRole, app.team_role_id) if app.team_role_id else None
    db.add(
        TeamMember(
            team_id=team.id,
            competition_id=team.competition_id,
            user_id=app.user_id,
            team_role_id=role.id if role else None,
            role_title=role.title if role else None,
        )
    )
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("already_in_team", "Người này đã tham gia một đội khác cho cuộc thi.") from exc
    app.status, app.responded_at = "accepted", utcnow()
    # Other pending applications for the same competition no longer make sense.
    other_teams = select(Team.id).where(Team.competition_id == team.competition_id, Team.id != team.id)
    db.execute(
        update(TeamApplication)
        .where(
            TeamApplication.user_id == app.user_id,
            TeamApplication.status == "pending",
            TeamApplication.team_id.in_(other_teams),
        )
        .values(status="cancelled", responded_at=utcnow())
    )
    _set_interest_has_team(db, app.user_id, team.competition_id)
    n = len(active_members(db, team.id))
    if n >= team.max_members:
        team.recruitment_open, team.status = False, "complete"
        db.execute(
            update(TeamApplication)
            .where(TeamApplication.team_id == team.id, TeamApplication.status == "pending")
            .values(status="cancelled", responded_at=utcnow())
        )
    joined = db.get(Profile, app.user_id)
    from conexus.services.chat import system_message

    system_message(db, team, f"{joined.display_name} đã tham gia đội")
    for m in active_members(db, team.id):
        if m.user_id != app.user_id:
            notify(
                db,
                m.user_id,
                kind="member_joined",
                title=f"{joined.display_name} đã tham gia {team.name}",
                link=f"/teams/{team.id}",
                dedupe_key=f"joined:{team.id}:{app.user_id}:{app.id}",
            )
    if app.direction == "request":
        notify(
            db,
            app.user_id,
            kind="request_accepted",
            title=f"Bạn đã được nhận vào đội {team.name}",
            link=f"/teams/{team.id}",
            dedupe_key=f"app-resp:{app.id}",
        )
    return app


def withdraw(db: Session, app_id: uuid.UUID, actor: User) -> TeamApplication:
    app = db.get(TeamApplication, app_id)
    if app is None:
        raise not_found("Không tìm thấy lời mời")
    team = db.get(Team, app.team_id)
    sender = team.owner_id if app.direction == "invite" else app.user_id
    if actor.id != sender:
        raise not_found("Không tìm thấy lời mời")
    if app.status != "pending":
        raise conflict("not_pending", "Lời mời không còn hiệu lực.")
    app.status, app.responded_at = "withdrawn", utcnow()
    return app


def leave(db: Session, team: Team, user: User) -> None:
    m = require_member(db, team, user)
    others = [x for x in active_members(db, team.id) if x.user_id != user.id]
    if team.owner_id == user.id and others:
        raise AppError(422, "transfer_first", "Hãy chuyển quyền trưởng nhóm trước khi rời đội.")
    m.status, m.left_at = "left", utcnow()
    if others:
        from conexus.services.chat import system_message

        system_message(db, team, f"{db.get(Profile, user.id).display_name} đã rời đội")
    if not others:
        team.status, team.recruitment_open = "disbanded", False
    elif team.status == "complete":
        team.status = "forming"
    _reset_interest(db, user.id, team.competition_id)


def remove_member(db: Session, team: Team, owner: User, user_id: uuid.UUID) -> None:
    require_owner(team, owner)
    if user_id == owner.id:
        raise AppError(422, "invalid_target", "Trưởng nhóm không thể tự xóa mình.")
    m = membership(db, team.id, user_id)
    if m is None:
        raise not_found("Không tìm thấy thành viên")
    m.status, m.left_at = "removed", utcnow()
    from conexus.services.chat import system_message

    system_message(db, team, f"{db.get(Profile, user_id).display_name} không còn trong đội")
    if team.status == "complete":
        team.status = "forming"
    _reset_interest(db, user_id, team.competition_id)
    notify(
        db,
        user_id,
        kind="removed_from_team",
        title=f"Bạn không còn là thành viên của {team.name}",
        dedupe_key=f"removed:{team.id}:{user_id}:{utcnow().date()}",
    )


def transfer(db: Session, team: Team, owner: User, new_owner_id: uuid.UUID) -> None:
    require_owner(team, owner)
    if membership(db, team.id, new_owner_id) is None:
        raise AppError(422, "not_member", "Người nhận phải là thành viên của đội.")
    team.owner_id = new_owner_id
    notify(
        db,
        new_owner_id,
        kind="ownership_transferred",
        title=f"Bạn là trưởng nhóm mới của {team.name}",
        link=f"/teams/{team.id}",
        dedupe_key=f"owner:{team.id}:{new_owner_id}",
    )


def _reset_interest(db: Session, user_id: uuid.UUID, comp_id: uuid.UUID) -> None:
    row = db.get(CompetitionInterest, (user_id, comp_id))
    if row and row.status == "has_team":
        row.status = "interested"
