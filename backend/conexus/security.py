"""Passwords, opaque session tokens, one-time tokens, rate limiting and at-rest encryption of third-party tokens."""

from __future__ import annotations

import base64
import hashlib
import secrets
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import text
from sqlalchemy.orm import Session

from conexus.config import get_settings
from conexus.db import utcnow
from conexus.errors import AppError

_ph = PasswordHasher()
COMMON_PASSWORDS = {
    "12345678",
    "123456789",
    "password",
    "password1",
    "qwerty123",
    "11111111",
    "abc12345",
    "iloveyou",
    "matkhau123",
    "admin123",
    "conexus123",
    "00000000",
    "87654321",
}


def validate_password(password: str) -> None:
    if len(password) < 8:
        raise AppError(422, "weak_password", "Mật khẩu cần ít nhất 8 ký tự.")
    if len(password) > 128:
        raise AppError(422, "weak_password", "Mật khẩu tối đa 128 ký tự.")
    if password.lower() in COMMON_PASSWORDS or len(set(password)) < 4:
        raise AppError(422, "weak_password", "Mật khẩu quá dễ đoán.")


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(stored: str | None, password: str) -> bool:
    """False for an account without a password (created through a sign-in provider)."""
    if stored is None:
        return False
    try:
        return _ph.verify(stored, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


# A real hash to verify against when the e-mail is unknown, so response time does not reveal accounts.
DUMMY_HASH = _ph.hash("not-a-real-password-" + secrets.token_hex(8))


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def outreach_limit(user, normal: int, unconfirmed: int) -> int:
    """Daily budget for an action that reaches other people or the moderators (invitations, join and connection
    requests, submissions). While e-mail confirmation is not required, an account costs nothing to create, so one
    whose address nobody has confirmed (by link, or by Google for its own addresses) gets the smaller budget. Every
    feature stays available; only the volume one throwaway account can send is lower."""
    return normal if user.email_verified_at is not None else unconfirmed


def rate_limit(db: Session, key: str, *, limit: int, window_s: int) -> None:
    """Fixed-window counter in Postgres. Raises 429 when the window's budget is exhausted."""
    if not get_settings().rate_limits_enabled:
        return
    now = utcnow()
    window_start = now.replace(microsecond=0) - timedelta(seconds=int(now.timestamp()) % window_s)
    count = db.execute(
        text("""INSERT INTO rate_limit_buckets (key, window_start, count) VALUES (:k, :w, 1)
                ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_buckets.count + 1
                RETURNING count"""),
        {"k": key[:200], "w": window_start},
    ).scalar_one()
    db.commit()
    if count > limit:
        raise AppError(429, "rate_limited", "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.")


def _fernet() -> Fernet:
    key = get_settings().token_encryption_key
    if not key:
        # Development fallback derived from the database URL; production must set CONEXUS_TOKEN_ENCRYPTION_KEY.
        if get_settings().env == "production":
            raise RuntimeError("CONEXUS_TOKEN_ENCRYPTION_KEY is required in production")
        key = base64.urlsafe_b64encode(hashlib.sha256(get_settings().database_url.encode()).digest()).decode()
    return Fernet(key)


def encrypt_secret(value: str) -> bytes:
    return _fernet().encrypt(value.encode())


def decrypt_secret(blob: bytes) -> str | None:
    try:
        return _fernet().decrypt(blob).decode()
    except InvalidToken:
        return None
