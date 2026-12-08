"""Sign-in with Google: OpenID Connect authorization code flow with PKCE, ending in an ordinary CoNexus session.

Security properties, each covered by tests:
- The attempt is stored server-side (`oauth_flows`) so any instance can finish it; the browser holds only the random
  state in an HttpOnly cookie scoped to the callback. The callback consumes the row once (atomic UPDATE), within ten
  minutes, and only when the cookie and the `state` parameter match: no replay, no login CSRF.
- The code is exchanged server-to-server with the client secret and the PKCE verifier. The ID token's signature is
  checked against Google's published keys, then issuer, audience, expiry, issue time, nonce and (when present)
  authorised party.
- A Google account is identified by its `sub`, never by e-mail. A Google sign-in never takes over an existing
  CoNexus account because the e-mail matches: the owner signs in with their password and links Google in Settings.
- Only `openid email profile` is requested; Google access and refresh tokens are not stored or logged.
- Google sign-in never sets or raises a role, and staff accounts (moderator, admin) keep password sign-in only.
- Google's `email_verified` marks the CoNexus e-mail verified only where Google is authoritative for the address
  (gmail.com, or a Workspace domain, `hd`). It says nothing about student status, which keeps its own verification.
"""

from __future__ import annotations

import base64
import hashlib
import logging
import re
import secrets
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import urlencode

import httpx
import jwt
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import OAuthFlow, Profile, User, UserIdentity
from conexus.security import decrypt_secret, encrypt_secret, token_hash
from conexus.services.accounts import _unique_handle

log = logging.getLogger(__name__)

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - an endpoint, not a credential
JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
SCOPES = "openid email profile"
FLOW_TTL = timedelta(minutes=10)
STATE_COOKIE = "conexus_google_state"
CALLBACK_PATH = "/api/auth/google/callback"
STAFF_ROLES = ("moderator", "admin")


class SignInError(Exception):
    """A failed attempt; `code` is what the page that receives the browser explains."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass
class GoogleAccount:
    subject: str
    email: str | None
    email_verified: bool
    name: str | None
    hosted_domain: str | None

    @property
    def authoritative_email(self) -> bool:
        """Google vouches for the address now only for Gmail and Workspace (hd) accounts."""
        if not (self.email and self.email_verified):
            return False
        return self.email.lower().endswith("@gmail.com") or bool(self.hosted_domain)


def configured() -> bool:
    s = get_settings()
    return bool(s.google_oauth_client_id and s.google_oauth_client_secret)


def redirect_uri() -> str:
    return f"{get_settings().public_web_url.rstrip('/')}{CALLBACK_PATH}"


_SAFE_NEXT = re.compile(r"^/(?![/\\])[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#]*$")


def safe_next(path: str | None) -> str | None:
    """A same-site path to return to after sign-in; anything else (absolute URLs, //host, backslashes, the API)
    is dropped rather than followed."""
    if not path or len(path) > 300 or not _SAFE_NEXT.match(path) or path.startswith("/api/"):
        return None
    return path


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def start(db: Session, *, intent: str, user: User | None, next_path: str | None) -> tuple[str, str]:
    """Record a new attempt; return (state for the cookie, Google authorisation URL)."""
    s = get_settings()
    state, nonce, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    challenge = _b64(hashlib.sha256(verifier.encode()).digest())
    db.add(
        OAuthFlow(
            state_hash=token_hash(state),
            provider="google",
            intent=intent,
            user_id=user.id if user else None,
            nonce=nonce,
            verifier_encrypted=encrypt_secret(verifier),
            next_path=safe_next(next_path),
            expires_at=utcnow() + FLOW_TTL,
        )
    )
    url = (
        AUTHORIZE_URL
        + "?"
        + urlencode(
            {
                "client_id": s.google_oauth_client_id,
                "redirect_uri": redirect_uri(),
                "response_type": "code",
                "scope": SCOPES,
                "state": state,
                "nonce": nonce,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "prompt": "select_account",
            }
        )
    )
    return state, url


def consume(db: Session, state: str | None, cookie_state: str | None) -> OAuthFlow:
    """The attempt this callback finishes, marked used in the same statement so a replay finds nothing."""
    if not state or not cookie_state or not secrets.compare_digest(state, cookie_state):
        raise SignInError("invalid")
    now = utcnow()
    flow = db.scalar(
        update(OAuthFlow)
        .where(OAuthFlow.state_hash == token_hash(state), OAuthFlow.used_at.is_(None), OAuthFlow.expires_at > now)
        .values(used_at=now)
        .returning(OAuthFlow)
    )
    if flow is None:
        raise SignInError("invalid")
    return flow


def exchange(code: str, flow: OAuthFlow) -> str:
    """Trade the code for tokens server-to-server; return the ID token. Access tokens are discarded."""
    s = get_settings()
    verifier = decrypt_secret(flow.verifier_encrypted)
    if verifier is None:
        raise SignInError("failed")
    try:
        r = httpx.post(
            TOKEN_URL,
            data={
                "code": code,
                "client_id": s.google_oauth_client_id,
                "client_secret": s.google_oauth_client_secret,
                "redirect_uri": redirect_uri(),
                "grant_type": "authorization_code",
                "code_verifier": verifier,
            },
            headers={"Accept": "application/json"},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        log.warning("google token exchange unreachable: %s", type(exc).__name__)
        raise SignInError("failed") from exc
    if r.status_code != 200:
        # The body names the OAuth error ("invalid_grant"...) and holds no token; the code itself is never logged.
        log.warning("google token exchange refused: status %s", r.status_code)
        raise SignInError("failed")
    try:
        id_token = r.json().get("id_token")
    except ValueError as exc:
        raise SignInError("failed") from exc
    if not isinstance(id_token, str):
        raise SignInError("failed")
    return id_token


_jwks: jwt.PyJWKClient | None = None


def _signing_key(id_token: str):
    global _jwks
    if _jwks is None:
        _jwks = jwt.PyJWKClient(JWKS_URL, cache_jwk_set=True, lifespan=3600, timeout=10)
    return _jwks.get_signing_key_from_jwt(id_token).key


def verify(id_token: str, nonce: str) -> GoogleAccount:
    client_id = get_settings().google_oauth_client_id
    try:
        claims = jwt.decode(
            id_token,
            _signing_key(id_token),
            algorithms=["RS256"],
            audience=client_id,
            issuer=ISSUERS,
            leeway=60,
            options={"require": ["iss", "aud", "exp", "iat", "sub", "nonce"]},
        )
    except (jwt.PyJWTError, httpx.HTTPError) as exc:
        log.warning("google id token rejected: %s", type(exc).__name__)
        raise SignInError("failed") from exc
    if not secrets.compare_digest(str(claims.get("nonce")), nonce):
        raise SignInError("failed")
    if "azp" in claims and claims["azp"] != client_id:
        raise SignInError("failed")
    email = claims.get("email")
    return GoogleAccount(
        subject=str(claims["sub"]),
        email=email.strip().lower() if isinstance(email, str) else None,
        email_verified=claims.get("email_verified") is True,
        name=claims.get("name") if isinstance(claims.get("name"), str) else None,
        hosted_domain=claims.get("hd") if isinstance(claims.get("hd"), str) else None,
    )


def _identity(db: Session, subject: str) -> UserIdentity | None:
    return db.scalar(select(UserIdentity).where(UserIdentity.provider == "google", UserIdentity.subject == subject))


def _usable(user: User | None) -> User:
    if user is None or user.status != "active":
        raise SignInError("inactive")
    if user.role in STAFF_ROLES:
        raise SignInError("staff")
    return user


def sign_in(db: Session, account: GoogleAccount) -> tuple[User, bool]:
    """The user this Google account signs in as, creating one on first use; returns (user, created)."""
    ident = _identity(db, account.subject)
    if ident is not None:
        user = _usable(db.get(User, ident.user_id))
        ident.last_login_at, ident.email = utcnow(), account.email
        return user, False
    if not account.email or not account.email_verified:
        raise SignInError("unverified_email")
    if db.scalar(select(User.id).where(User.email == account.email)):
        # Same address as an existing account: proving control of a Google account is not proving control of
        # that CoNexus account. Its owner links Google after signing in.
        raise SignInError("account_exists")
    display = (account.name or account.email.split("@")[0]).strip()[:80]
    try:
        with db.begin_nested():
            user = User(
                email=account.email,
                password_hash=None,
                role="student",
                email_verified_at=utcnow() if account.authoritative_email else None,
            )
            db.add(user)
            db.flush()
            db.add(Profile(user_id=user.id, handle=_unique_handle(db, display), display_name=display))
            db.add(
                UserIdentity(
                    user_id=user.id,
                    provider="google",
                    subject=account.subject,
                    email=account.email,
                    last_login_at=utcnow(),
                )
            )
            db.flush()
    except IntegrityError:
        # A concurrent first sign-in with the same Google account (or address) won the race.
        ident = _identity(db, account.subject)
        if ident is not None:
            return _usable(db.get(User, ident.user_id)), False
        raise SignInError("account_exists") from None
    return user, True


def link(db: Session, user: User, account: GoogleAccount) -> None:
    """Attach a Google account to the signed-in user who started the attempt."""
    _usable(user)
    ident = _identity(db, account.subject)
    if ident is not None:
        if ident.user_id != user.id:
            raise SignInError("taken")
        return
    if db.scalar(select(UserIdentity.id).where(UserIdentity.user_id == user.id, UserIdentity.provider == "google")):
        raise SignInError("already_linked")
    try:
        with db.begin_nested():
            db.add(UserIdentity(user_id=user.id, provider="google", subject=account.subject, email=account.email))
            db.flush()
    except IntegrityError:
        raise SignInError("taken") from None
