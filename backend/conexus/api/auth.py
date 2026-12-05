from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from conexus.api.deps import audit, client_key, current_user, optional_user
from conexus.config import get_settings
from conexus.db import get_db, utcnow
from conexus.errors import AppError
from conexus.models import Profile, User
from conexus.security import rate_limit
from conexus.services import accounts

router = APIRouter(prefix="/api/auth", tags=["auth"])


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
        "onboarded": user.onboarded_at is not None,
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
    link = accounts.send_verification(db, user)
    token = accounts.start_session(db, user, request.headers.get("user-agent"))
    audit(db, request, user, "account.registered", "user", str(user.id))
    db.commit()
    accounts.deliver_mail_after_response(db, background)
    _set_cookie(response, token)
    return {"user": me_payload(db, user), **_dev(link)}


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
    rate_limit(db, f"resend:{user.id}", limit=3, window_s=3600)
    link = accounts.send_verification(db, user)
    db.commit()
    accounts.deliver_mail_after_response(db, background)
    return {"ok": True, **_dev(link)}


@router.post("/forgot-password")
def forgot(body: ForgotIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    rate_limit(db, f"forgot:{client_key(request)}", limit=5, window_s=3600)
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
