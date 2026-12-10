"""Accounts: registration, sessions, e-mail tokens, student verification, export and deletion."""

from __future__ import annotations

import re
import secrets
import uuid
from datetime import timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.errors import AppError
from conexus.models import (
    AuditEvent,
    AuthToken,
    Block,
    CompetitionInterest,
    ConnectedAccount,
    Connection,
    EmailOutbox,
    GithubRepo,
    Institution,
    Notification,
    Profile,
    Project,
    Report,
    SkillEvidence,
    Team,
    TeamApplication,
    TeamMember,
    User,
    UserIdentity,
    UserSession,
    UserSkill,
    Watch,
)
from conexus.security import (
    DUMMY_HASH,
    hash_password,
    new_token,
    token_hash,
    validate_password,
    verify_password,
)
from conexus.text import slugify

TOKEN_TTL = {
    "verify_email": timedelta(days=2),
    "reset_password": timedelta(hours=1),
    "verify_student_email": timedelta(hours=24),
}


def _unique_handle(db: Session, base: str) -> str:
    base = slugify(base, 24).replace("-", ".") or "user"
    handle, n = base, 1
    while db.scalar(select(func.count()).select_from(Profile).where(func.lower(Profile.handle) == handle.lower())):
        n += 1
        handle = f"{base}{n}"
    return handle


def create_user(
    db: Session, *, email: str, password: str, display_name: str, role: str = "student", verified: bool = False
) -> User:
    email = email.strip().lower()
    validate_password(password)
    if db.scalar(select(User.id).where(User.email == email)):
        raise AppError(409, "email_taken", "Email này đã được đăng ký.")
    user = User(
        email=email, password_hash=hash_password(password), role=role, email_verified_at=utcnow() if verified else None
    )
    db.add(user)
    db.flush()
    db.add(
        Profile(
            user_id=user.id,
            handle=_unique_handle(db, display_name or email.split("@")[0]),
            display_name=display_name.strip()[:80] or email.split("@")[0],
        )
    )
    db.flush()
    return user


def authenticate(db: Session, email: str, password: str) -> User:
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if user is None:
        verify_password(DUMMY_HASH, password)
        raise AppError(401, "invalid_credentials", "Email hoặc mật khẩu không đúng.")
    if user.password_hash is None:
        # An account that only signs in with Google: same answer and timing as a wrong password.
        verify_password(DUMMY_HASH, password)
        raise AppError(401, "invalid_credentials", "Email hoặc mật khẩu không đúng.")
    if not verify_password(user.password_hash, password):
        raise AppError(401, "invalid_credentials", "Email hoặc mật khẩu không đúng.")
    if user.status != "active":
        raise AppError(403, "account_inactive", "Tài khoản đã bị tạm khóa hoặc đã xóa.")
    return user


def _lifetimes(realm: str) -> tuple[timedelta, timedelta | None]:
    """(idle lifetime, absolute lifetime) of a session. Staff sessions are short and capped; site sessions slide."""
    s = get_settings()
    if realm == "staff":
        return timedelta(hours=s.staff_session_idle_hours), timedelta(hours=s.staff_session_max_hours)
    return timedelta(days=s.session_ttl_days), None


def start_session(db: Session, user: User, user_agent: str | None, realm: str = "user") -> str:
    token = new_token()
    db.add(
        UserSession(
            token_hash=token_hash(token),
            user_id=user.id,
            user_agent=(user_agent or "")[:300],
            expires_at=utcnow() + _lifetimes(realm)[0],
            realm=realm,
        )
    )
    return token


def end_session(db: Session, token: str, realm: str = "user") -> None:
    """Ends that one session, and only if it belongs to the realm whose cookie carried it."""
    db.execute(delete(UserSession).where(UserSession.token_hash == token_hash(token), UserSession.realm == realm))


def user_for_session(db: Session, token: str, realm: str = "user") -> User | None:
    """The account behind a live session of this realm. A token of the other realm is not a session here."""
    # One query for the session and its account: every signed-in request pays this round trip.
    row = db.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .where(UserSession.token_hash == token_hash(token), UserSession.realm == realm)
    ).first()
    now = utcnow()
    if row is None or row[0].expires_at < now:
        return None
    sess, user = row
    idle, cap = _lifetimes(realm)
    if now - sess.last_seen_at > timedelta(minutes=10):
        sess.last_seen_at = now
        sess.expires_at = now + idle if cap is None else min(now + idle, sess.created_at + cap)
        db.commit()
    return user if user.status == "active" else None


def issue_token(db: Session, user: User, purpose: str, payload: dict | None = None) -> str:
    db.execute(
        delete(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == purpose, AuthToken.used_at.is_(None))
    )
    token = new_token()
    db.add(
        AuthToken(
            user_id=user.id,
            purpose=purpose,
            token_hash=token_hash(token),
            payload=payload or {},
            expires_at=utcnow() + TOKEN_TTL[purpose],
        )
    )
    return token


def consume_token(db: Session, token: str, purpose: str) -> AuthToken:
    row = db.scalar(
        select(AuthToken)
        .where(AuthToken.token_hash == token_hash(token), AuthToken.purpose == purpose)
        .with_for_update()
    )
    if row is None or row.used_at is not None or row.expires_at < utcnow():
        raise AppError(400, "invalid_token", "Liên kết không hợp lệ hoặc đã hết hạn.")
    row.used_at = utcnow()
    return row


def mail_available() -> bool:
    """Whether a queued message reaches anyone: an SMTP server is configured, or (outside production) it is written
    to the log for the developer. In production without SMTP it is never delivered, so nothing may say it was sent."""
    s = get_settings()
    return bool(s.smtp_host) or s.env != "production"


def require_mail() -> None:
    """Refuse an action whose only result is an e-mail that cannot be delivered. Checked before any account lookup,
    so the answer is the same for every address."""
    if not mail_available():
        raise AppError(
            503, "email_unavailable", "CoNexus hiện chưa gửi được email, nên chưa thực hiện được thao tác này."
        )


def queue_email(db: Session, to: str, subject: str, body: str) -> None:
    mail = EmailOutbox(to_address=to, subject=subject, body_text=body)
    db.add(mail)
    db.flush()
    jobs.enqueue(db, "email.send", {"outbox_id": str(mail.id)}, priority=10)
    # Request handlers pass these to deliver_mail_after_response once the transaction has committed.
    db.info.setdefault("outbox_ids", []).append(mail.id)


def deliver_mail_after_response(db: Session, background) -> None:
    """Send the messages this request queued right after the response (same timing whether or not a message was
    queued, so forgot-password stays silent about which accounts exist). The worker job remains the retry path."""
    ids = db.info.pop("outbox_ids", [])
    if ids:
        from conexus.tasks import deliver_after_response

        background.add_task(deliver_after_response, ids)


def send_verification(db: Session, user: User) -> str:
    token = issue_token(db, user, "verify_email")
    link = f"{get_settings().public_web_url}/verify-email?token={token}"
    queue_email(
        db,
        user.email,
        "Xác nhận email CoNexus",
        f"Chào bạn,\n\nNhấn vào liên kết sau để xác nhận email:\n{link}\n\nLiên kết có hiệu lực 48 giờ.",
    )
    return link


def send_password_reset(db: Session, email: str) -> str | None:
    user = db.scalar(select(User).where(User.email == email.strip().lower(), User.status == "active"))
    if user is None:
        return None
    token = issue_token(db, user, "reset_password")
    link = f"{get_settings().public_web_url}/reset-password?token={token}"
    queue_email(
        db,
        user.email,
        "Đặt lại mật khẩu CoNexus",
        f"Ai đó (có thể là bạn) đã yêu cầu đặt lại mật khẩu.\n{link}\n\nLiên kết có hiệu lực 1 giờ. "
        "Nếu không phải bạn, hãy bỏ qua email này.",
    )
    return link


def reset_password(db: Session, token: str, new_password: str) -> None:
    validate_password(new_password)
    row = consume_token(db, token, "reset_password")
    user = db.get(User, row.user_id)
    user.password_hash = hash_password(new_password)
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))


_EMAIL_RE = re.compile(r"^[^@\s]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$")


def start_student_verification(db: Session, user: User, student_email: str) -> tuple[Institution, str]:
    m = _EMAIL_RE.match(student_email.strip().lower())
    if not m:
        raise AppError(422, "invalid_email", "Email không hợp lệ.")
    domain = m.group(1)
    inst = None
    for i in db.scalars(select(Institution).where(func.cardinality(Institution.student_email_domains) > 0)):
        if domain in i.student_email_domains:
            inst = i
            break
    if inst is None:
        raise AppError(
            422,
            "domain_not_supported",
            "Tên miền email này chưa được hỗ trợ xác minh tự động. Bạn vẫn có thể dùng hồ sơ tự khai báo.",
        )
    # Only the domain is kept; the student mailbox address is used once to deliver the link.
    token = issue_token(db, user, "verify_student_email", {"institution_id": str(inst.id), "domain": domain})
    link = f"{get_settings().public_web_url}/verify-student?token={token}"
    queue_email(
        db,
        student_email,
        "Xác minh tư cách sinh viên trên CoNexus",
        f"Nhấn vào liên kết để xác nhận bạn là sinh viên {inst.name}:\n{link}",
    )
    return inst, link


def confirm_student_verification(db: Session, user: User, token: str) -> Institution:
    row = consume_token(db, token, "verify_student_email")
    if row.user_id != user.id:
        raise AppError(400, "invalid_token", "Liên kết không thuộc tài khoản này.")
    inst = db.get(Institution, uuid.UUID(row.payload["institution_id"]))
    prof = db.get(Profile, user.id)
    prof.student_verified_at = utcnow()
    prof.student_verification_method = "university_email"
    prof.student_verified_institution_id = inst.id
    if prof.institution_id is None:
        prof.institution_id = inst.id
    return inst


def export_user_data(db: Session, user: User) -> dict:
    def rows(model, *where):
        out = []
        for r in db.scalars(select(model).where(*where)):
            d = {
                c.name: getattr(r, c.key)
                for c in model.__table__.columns
                if c.name not in ("password_hash", "access_token_encrypted", "token_hash", "embedding")
            }
            out.append(
                {
                    k: (str(v) if v is not None and not isinstance(v, (int, float, bool, list, dict, str)) else v)
                    for k, v in d.items()
                }
            )
        return out

    return {
        "exported_at": utcnow().isoformat(),
        "account": rows(User, User.id == user.id),
        "profile": rows(Profile, Profile.user_id == user.id),
        "skills": rows(UserSkill, UserSkill.user_id == user.id),
        "evidence": rows(SkillEvidence, SkillEvidence.user_id == user.id),
        "projects": rows(Project, Project.user_id == user.id),
        "connected_accounts": rows(ConnectedAccount, ConnectedAccount.user_id == user.id),
        "sign_in_identities": rows(UserIdentity, UserIdentity.user_id == user.id),
        "github_repos": rows(GithubRepo, GithubRepo.user_id == user.id),
        "competition_interests": rows(CompetitionInterest, CompetitionInterest.user_id == user.id),
        "watchlist": rows(Watch, Watch.user_id == user.id),
        "team_memberships": rows(TeamMember, TeamMember.user_id == user.id),
        "team_applications": rows(TeamApplication, TeamApplication.user_id == user.id),
        "connections": rows(Connection, (Connection.requester_id == user.id) | (Connection.addressee_id == user.id)),
        "blocks": rows(Block, Block.blocker_id == user.id),
        "reports_filed": rows(Report, Report.reporter_id == user.id),
        "notifications": rows(Notification, Notification.user_id == user.id),
    }


def delete_account(db: Session, user: User) -> None:
    """Hard-delete personal data. Owned teams pass to the longest-standing member or are disbanded."""
    for team in db.scalars(select(Team).where(Team.owner_id == user.id)):
        successor = db.scalar(
            select(TeamMember)
            .where(TeamMember.team_id == team.id, TeamMember.status == "active", TeamMember.user_id != user.id)
            .order_by(TeamMember.joined_at)
            .limit(1)
        )
        if successor:
            team.owner_id = successor.user_id
        else:
            db.delete(team)
    db.flush()
    db.add(
        AuditEvent(
            actor_id=None,
            action="account.deleted",
            target_type="user",
            target_id=str(user.id),
            data={"reason": "user_request"},
        )
    )
    # Copies of the mail sent to this address (verification, password reset) go too.
    db.execute(delete(EmailOutbox).where(EmailOutbox.to_address == user.email))
    db.delete(user)


def random_password() -> str:
    return secrets.token_urlsafe(14)
