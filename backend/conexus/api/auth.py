from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from conexus.api.deps import ROLE_RANK, STAFF, audit, client_key, current_user, optional_staff, optional_user
from conexus.config import get_settings
from conexus.db import get_db, utcnow
from conexus.errors import AppError
from conexus.models import Profile, User, UserIdentity
from conexus.security import rate_limit
from conexus.services import accounts
from conexus.services import google_signin as google

router = APIRouter(prefix="/api/auth", tags=["auth"])
# The admin portal's own sign-in: a separate session realm and cookie on the same accounts (see UserSession.realm).
staff_router = APIRouter(prefix="/api/admin/auth", tags=["admin"])


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


class TokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str = Field(min_length=8, max_length=128)


def me_payload(db: Session, user: User) -> dict:
    prof = db.get(Profile, user.id)
    return {
        "id": str(user.id),
        "email": user.email,
        "role": user.role,
        "email_verified": user.email_verified_at is not None,
        # Whether the unconfirmed e-mail currently blocks anything (off while e-mail delivery is not live).
        "verification_required": get_settings().email_verification_required,
        "onboarded": user.onboarded_at is not None,
        "has_password": user.password_hash is not None,
        "handle": prof.handle if prof else None,
        "display_name": prof.display_name if prof else None,
    }


def _set_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        s.session_cookie_name,
        token,
        max_age=s.session_ttl_days * 86400,
        httponly=True,
        secure=s.cookie_secure,
        samesite="lax",
        path="/",
    )


def _set_staff_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        s.staff_session_cookie_name,
        token,
        max_age=s.staff_session_max_hours * 3600,
        httponly=True,
        secure=s.cookie_secure,
        samesite="lax",
        path="/",
    )


def _dev(link: str) -> dict:
    return {"dev_link": link} if get_settings().env != "production" else {}


@router.post("/register", status_code=201)
def register(
    body: RegisterIn,
    request: Request,
    response: Response,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
):
    rate_limit(db, f"register:{client_key(request)}", limit=10, window_s=3600)
    user = accounts.create_user(db, email=body.email, password=body.password, display_name=body.display_name)
    # Without e-mail delivery a verification message would only fail; the account works fully meanwhile.
    link = accounts.send_verification(db, user) if accounts.mail_available() else None
    token = accounts.start_session(db, user, request.headers.get("user-agent"))
    audit(db, request, user, "account.registered", "user", str(user.id))
    db.commit()
    accounts.deliver_mail_after_response(db, background)
    _set_cookie(response, token)
    return {"user": me_payload(db, user), **(_dev(link) if link else {})}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    rate_limit(db, f"login:{client_key(request)}", limit=20, window_s=900)
    rate_limit(db, f"login-email:{body.email.lower()}", limit=8, window_s=900)
    user = accounts.authenticate(db, body.email, body.password)
    token = accounts.start_session(db, user, request.headers.get("user-agent"))
    db.commit()
    _set_cookie(response, token)
    return {"user": me_payload(db, user)}


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(get_settings().session_cookie_name)
    if token:
        accounts.end_session(db, token)
        db.commit()
    response.delete_cookie(get_settings().session_cookie_name, path="/")
    response.status_code = 204
    return response


@router.get("/me")
def me(user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    if user is None:
        raise AppError(401, "unauthorized", "Chưa đăng nhập.")
    return {"user": me_payload(db, user)}


@router.post("/verify-email")
def verify_email(body: TokenIn, db: Session = Depends(get_db)):
    row = accounts.consume_token(db, body.token, "verify_email")
    user = db.get(User, row.user_id)
    user.email_verified_at = user.email_verified_at or utcnow()
    db.commit()
    return {"ok": True}


@router.post("/resend-verification")
def resend(
    request: Request, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    if user.email_verified_at:
        return {"ok": True, "already_verified": True}
    accounts.require_mail()
    rate_limit(db, f"resend:{user.id}", limit=3, window_s=3600)
    link = accounts.send_verification(db, user)
    db.commit()
    accounts.deliver_mail_after_response(db, background)
    return {"ok": True, **_dev(link)}


@router.post("/forgot-password")
def forgot(body: ForgotIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    rate_limit(db, f"forgot:{client_key(request)}", limit=5, window_s=3600)
    accounts.require_mail()
    link = accounts.send_password_reset(db, body.email)
    db.commit()
    accounts.deliver_mail_after_response(db, background)
    # Same response whether or not the account exists.
    return {"ok": True, **(_dev(link) if link else {})}


@router.post("/reset-password")
def reset(body: ResetIn, db: Session = Depends(get_db)):
    accounts.reset_password(db, body.token, body.password)
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------ sign in with Google
@router.get("/providers")
def providers():
    """Which sign-in options to offer, and whether e-mail (password reset, verification) can be delivered: only
    whether each is configured, never any of its settings."""
    return {"google": google.configured(), "email": accounts.mail_available()}


def _web(path: str) -> str:
    return f"{get_settings().public_web_url.rstrip('/')}{path}"


def _google_result(intent: str, code: str) -> str:
    """Where an outcome is explained: the Settings section for a link, otherwise the login page."""
    return f"/settings?google={code}#sign-in" if intent == "link" else f"/login?google={code}"


@router.get("/google/start")
def google_start(
    request: Request,
    next: str | None = None,
    intent: str = "login",
    user: User | None = Depends(optional_user),
    db: Session = Depends(get_db),
):
    """A browser navigation: redirect to Google. `intent=link` attaches Google to the signed-in account."""
    if not google.configured():
        return RedirectResponse(_web(_google_result(intent, "unavailable")), status_code=303)
    if intent not in ("login", "link") or (intent == "link" and user is None):
        return RedirectResponse(_web(_google_result(intent, "invalid")), status_code=303)
    rate_limit(db, f"google-start:{client_key(request)}", limit=30, window_s=900)
    state, url = google.start(db, intent=intent, user=user if intent == "link" else None, next_path=next)
    db.commit()
    resp = RedirectResponse(url, status_code=303)
    s = get_settings()
    resp.set_cookie(
        google.STATE_COOKIE,
        state,
        max_age=int(google.FLOW_TTL.total_seconds()),
        httponly=True,
        secure=s.cookie_secure,
        samesite="lax",
        path=google.CALLBACK_PATH,
    )
    return resp


@router.get("/google/callback")
def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    user: User | None = Depends(optional_user),
    db: Session = Depends(get_db),
):
    """Every outcome returns the browser to a page that explains it (`?google=...`), never to a JSON error."""
    intent = "login"

    def finish(path: str) -> RedirectResponse:
        resp = RedirectResponse(_web(path), status_code=303)
        resp.delete_cookie(google.STATE_COOKIE, path=google.CALLBACK_PATH)
        return resp

    try:
        if not google.configured():
            raise google.SignInError("unavailable")
        flow = google.consume(db, state, request.cookies.get(google.STATE_COOKIE))
        db.commit()  # the attempt is spent whatever happens next
        intent = flow.intent
        if error or not code:  # error=access_denied when the person cancels on Google
            raise google.SignInError("cancelled")
        account = google.verify(google.exchange(code, flow), flow.nonce)
        if flow.intent == "link":
            # The account that started the link must be the one finishing it.
            if user is None or user.id != flow.user_id:
                raise google.SignInError("invalid")
            google.link(db, user, account)
            audit(db, request, user, "account.google_linked", "user", str(user.id))
            db.commit()
            return finish(_google_result("link", "linked"))
        rate_limit(db, f"google-login:{client_key(request)}", limit=20, window_s=900)
        signed_in, created = google.sign_in(db, account)
        audit(
            db,
            request,
            signed_in,
            "account.registered" if created else "account.google_login",
            "user",
            str(signed_in.id),
            {"method": "google"} if created else None,
        )
        token = accounts.start_session(db, signed_in, request.headers.get("user-agent"))
        db.commit()
    except (google.SignInError, AppError) as exc:
        db.rollback()
        code = exc.code if isinstance(exc, google.SignInError) else "rate_limited" if exc.status == 429 else "failed"
        return finish(_google_result(intent, code))
    # A new account starts with onboarding, like one created with a password.
    resp = finish(flow.next_path or "/" if signed_in.onboarded_at else "/onboarding")
    _set_cookie(resp, token)
    return resp


@router.get("/identities")
def identities(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(UserIdentity).where(UserIdentity.user_id == user.id)).all()
    return {
        "has_password": user.password_hash is not None,
        "google_available": google.configured(),
        "identities": [{"provider": i.provider, "email": i.email, "linked_at": i.created_at.isoformat()} for i in rows],
    }


@router.delete("/identities/google", status_code=204)
def unlink_google(
    request: Request, response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    if user.password_hash is None:
        raise AppError(
            409, "last_sign_in_method", "Google là cách đăng nhập duy nhất của tài khoản này. Hãy đặt mật khẩu trước."
        )
    db.execute(delete(UserIdentity).where(UserIdentity.user_id == user.id, UserIdentity.provider == "google"))
    audit(db, request, user, "account.google_unlinked", "user", str(user.id))
    db.commit()
    response.status_code = 204
    return response


# ------------------------------------------------------------------------------------------ admin portal sign-in
@staff_router.post("/login")
def staff_login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    """Signs in to the admin portal only. The role is checked before any session exists, so a non-staff account gets
    no session at all, and the site session in the same browser is left as it is."""
    rate_limit(db, f"staff-login:{client_key(request)}", limit=10, window_s=900)
    rate_limit(db, f"staff-login-email:{body.email.lower()}", limit=5, window_s=900)
    user = accounts.authenticate(db, body.email, body.password)
    if ROLE_RANK[user.role] < ROLE_RANK[STAFF]:
        audit(db, request, user, "staff.login_denied", "user", str(user.id))
        db.commit()
        raise AppError(
            403, "not_staff", "Tài khoản này không có quyền quản trị. Quyền kiểm duyệt do quản trị viên cấp."
        )
    # A fresh token on every sign-in; an earlier portal session in this browser ends (no fixation, no stacking).
    old = request.cookies.get(get_settings().staff_session_cookie_name)
    if old:
        accounts.end_session(db, old, realm="staff")
    token = accounts.start_session(db, user, request.headers.get("user-agent"), realm="staff")
    audit(db, request, user, "staff.login", "user", str(user.id))
    db.commit()
    _set_staff_cookie(response, token)
    return {"user": me_payload(db, user)}


@staff_router.post("/logout", status_code=204)
def staff_logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(get_settings().staff_session_cookie_name)
    if token:
        accounts.end_session(db, token, realm="staff")
        db.commit()
    response.delete_cookie(get_settings().staff_session_cookie_name, path="/")
    response.status_code = 204
    return response


@staff_router.get("/me")
def staff_me(staff: User | None = Depends(optional_staff), db: Session = Depends(get_db)):
    if staff is None:
        raise AppError(401, "unauthorized", "Chưa đăng nhập trang quản trị.")
    return {"user": me_payload(db, staff)}
