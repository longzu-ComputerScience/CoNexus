"""Sign-in with Google. Google is replaced by fakes: ID tokens are signed with a key generated here and the token
endpoint is a stub, so nothing leaves the machine. These tests show the flow is implemented and safe against the
listed attacks; they do not show that a live Google client is configured correctly."""

import logging
import time
import uuid
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from sqlalchemy import select, update

from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import OAuthFlow, User, UserIdentity, UserSession
from conexus.services import google_signin as gs

from .conftest import PASSWORD, Api

CLIENT_ID = "test-client.apps.googleusercontent.com"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class FakeResponse:
    def __init__(self, status: int, body: dict):
        self.status_code, self._body = status, body

    def json(self):
        return self._body


@pytest.fixture
def google(monkeypatch):
    """The fake Google. Set `claims` overrides, `key`, `status` or `down` before the callback."""
    monkeypatch.setattr(get_settings(), "google_oauth_client_id", CLIENT_ID)
    monkeypatch.setattr(get_settings(), "google_oauth_client_secret", "test-secret")
    fake = {"claims": {}, "key": KEY, "status": 200, "down": False, "nonce": None, "posted": None}
    monkeypatch.setattr(gs, "_signing_key", lambda token: KEY.public_key())

    def post(url, **kw):
        assert url == gs.TOKEN_URL
        fake["posted"] = kw["data"]
        if fake["down"]:
            raise httpx.ConnectTimeout("timeout")
        now = int(time.time())
        claims = {
            "iss": "https://accounts.google.com",
            "aud": CLIENT_ID,
            "azp": CLIENT_ID,
            "sub": fake.get("sub", "1000001"),
            "email": "student.one@gmail.com",
            "email_verified": True,
            "name": "Sinh Viên Google",
            "iat": now,
            "exp": now + 3600,
            "nonce": fake["nonce"],
            **fake["claims"],
        }
        claims = {k: v for k, v in claims.items() if v is not None}
        token = jwt.encode(claims, fake["key"], algorithm="RS256", headers={"kid": "k1"})
        return FakeResponse(fake["status"], {"id_token": token, "access_token": "ya29.secret-access"})

    monkeypatch.setattr(gs.httpx, "post", post)
    return fake


def start(client, google, **params) -> str:
    r = client.get("/api/auth/google/start", params=params, follow_redirects=False)
    assert r.status_code == 303, r.text
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and f"path={gs.CALLBACK_PATH}" in cookie
    url = urlparse(r.headers["location"])
    q = parse_qs(url.query)
    assert url.netloc == "accounts.google.com"
    assert q["scope"] == ["openid email profile"] and q["code_challenge_method"] == ["S256"]
    assert q["redirect_uri"] == [f"{get_settings().public_web_url}/api/auth/google/callback"]
    google["nonce"] = q["nonce"][0]
    return q["state"][0]


def finish(client, **params):
    r = client.get("/api/auth/google/callback", params=params, follow_redirects=False)
    assert r.status_code == 303, r.text
    return r


def outcome(r) -> str:
    loc = r.headers["location"]
    return loc.split("google=")[1].split("#")[0] if "google=" in loc else urlparse(loc).path


def new_client(app) -> Api:
    return Api(app)


def sign_in(app, google, **start_params):
    c = new_client(app)
    state = start(c, google, **start_params)
    return c, finish(c, code="auth-code", state=state)


def test_first_sign_in_creates_a_student_account_without_a_password(app, google, db):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"new.{uuid.uuid4().hex[:8]}@gmail.com", "role": "admin"}
    c, r = sign_in(app, google)
    assert outcome(r) == "/onboarding"
    assert get_settings().session_cookie_name in r.headers["set-cookie"]
    me = c.get("/api/auth/me").json()["user"]
    assert me["role"] == "student" and me["email_verified"] and me["has_password"] is False
    user = db.get(User, uuid.UUID(me["id"]))
    assert user.password_hash is None
    ident = db.scalar(select(UserIdentity).where(UserIdentity.user_id == user.id))
    assert ident.provider == "google" and ident.subject == google["sub"]
    # PKCE verifier and secret went to Google's token endpoint, server to server.
    assert google["posted"]["code_verifier"] and google["posted"]["client_secret"] == "test-secret"
    # The same Google account signs in to the same CoNexus account, wherever its e-mail has moved.
    google["claims"]["email"] = f"moved.{uuid.uuid4().hex[:8]}@gmail.com"
    c2, r2 = sign_in(app, google)
    assert c2.get("/api/auth/me").json()["user"]["id"] == me["id"]


def test_returns_to_the_requested_page_and_never_off_site(app, google, db, make_user):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"nx.{uuid.uuid4().hex[:8]}@gmail.com"}
    c, _ = sign_in(app, google)
    uid = uuid.UUID(c.get("/api/auth/me").json()["user"]["id"])
    db.execute(update(User).where(User.id == uid).values(onboarded_at=utcnow()))
    db.commit()
    for target, expected in [
        ("/competitions/startup-challenge-2027", "/competitions/startup-challenge-2027"),
        ("https://evil.example/x", "/"),
        ("//evil.example/x", "/"),
        ("/\\evil.example", "/"),
        ("/api/auth/logout", "/"),
    ]:
        _, r = sign_in(app, google, next=target)
        loc = r.headers["location"]
        assert loc == f"{get_settings().public_web_url}{expected}", (target, loc)


def test_an_existing_password_account_is_never_taken_over_by_email(app, google, make_user, db):
    owner = make_user()
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": owner.email}
    c, r = sign_in(app, google)
    assert outcome(r) == "account_exists"
    assert c.get("/api/auth/me").status_code == 401
    assert db.scalar(select(UserIdentity).where(UserIdentity.subject == google["sub"])) is None


def test_unverified_google_email_cannot_create_an_account(app, google):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"u.{uuid.uuid4().hex[:8]}@gmail.com", "email_verified": False}
    c, r = sign_in(app, google)
    assert outcome(r) == "unverified_email" and c.get("/api/auth/me").status_code == 401


def test_email_is_marked_verified_only_where_google_is_authoritative(app, google):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"x.{uuid.uuid4().hex[:8]}@outlook.com"}
    c, _ = sign_in(app, google)
    assert c.get("/api/auth/me").json()["user"]["email_verified"] is False
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"y.{uuid.uuid4().hex[:8]}@student.example.edu.vn", "hd": "student.example.edu.vn"}
    c, _ = sign_in(app, google)
    me = c.get("/api/auth/me").json()["user"]
    assert me["email_verified"] is True
    # A Workspace domain is not proof of student status.
    assert c.get("/api/me/profile").json().get("student_verified_at") is None


@pytest.mark.parametrize(
    "change",
    [
        {"key": OTHER_KEY},
        {"claims": {"aud": "someone-else.apps.googleusercontent.com"}},
        {"claims": {"iss": "https://evil.example"}},
        {"claims": {"exp": int(time.time()) - 3600, "iat": int(time.time()) - 7200}},
        {"claims": {"azp": "someone-else"}},
        {"claims": {"sub": None}},
        {"nonce": "a-different-nonce"},
        {"status": 400},
        {"down": True},
    ],
    ids=["signature", "audience", "issuer", "expired", "azp", "no-sub", "nonce", "token-endpoint-error", "timeout"],
)
def test_invalid_tokens_and_provider_errors_sign_nobody_in(app, google, change, caplog):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"bad.{uuid.uuid4().hex[:8]}@gmail.com"}
    c = new_client(app)
    state = start(c, google)
    if "nonce" in change:
        google["nonce"] = change["nonce"]
    for k in ("key", "status", "down"):
        if k in change:
            google[k] = change[k]
    google["claims"].update(change.get("claims", {}))
    with caplog.at_level(logging.DEBUG):
        r = finish(c, code="auth-code-secret", state=state)
    assert outcome(r) == "failed"
    assert c.get("/api/auth/me").status_code == 401
    # Neither the code nor any token reaches the server's logs (the test client's own request log is not the server).
    server = "\n".join(r.getMessage() for r in caplog.records if r.name != "httpx")
    assert "auth-code-secret" not in server and "ya29" not in server and "eyJ" not in server


def test_access_log_hides_the_callback_query():
    from conexus.main import RedactOAuthCallbacks

    rec = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        "",
        0,
        '%s - "%s %s HTTP/%s" %d',
        ("1.2.3.4:5", "GET", "/api/auth/google/callback?code=secret-code&state=s", "1.1", 303),
        None,
    )
    RedactOAuthCallbacks().filter(rec)
    assert "secret-code" not in rec.getMessage() and "/api/auth/google/callback?[redacted]" in rec.getMessage()


def test_state_must_match_the_cookie_and_is_single_use(app, google, db):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"st.{uuid.uuid4().hex[:8]}@gmail.com"}
    c = new_client(app)
    state = start(c, google)

    def planted(cookie):
        other = new_client(app)
        if cookie:
            other.client.cookies.set(gs.STATE_COOKIE, cookie, path=gs.CALLBACK_PATH)
        return other

    assert outcome(finish(planted(state), code="x")) == "invalid"  # no state parameter
    assert outcome(finish(planted(state), code="x", state="forged")) == "invalid"
    # Another browser cannot finish this attempt: it lacks the cookie (login CSRF).
    assert outcome(finish(planted(None), code="x", state=state)) == "invalid"
    assert outcome(finish(planted("forged"), code="x", state=state)) == "invalid"
    assert outcome(finish(c, code="x", state=state)) == "/onboarding"
    # Replay of the same callback finds the attempt spent.
    replay = new_client(app)
    replay.client.cookies.set(gs.STATE_COOKIE, state, path=gs.CALLBACK_PATH)
    assert outcome(finish(replay, code="x", state=state)) == "invalid"


def test_an_expired_attempt_is_refused(app, google, db):
    c = new_client(app)
    state = start(c, google)
    db.execute(update(OAuthFlow).where(OAuthFlow.state_hash == gs.token_hash(state)).values(expires_at=utcnow()))
    db.commit()
    assert outcome(finish(c, code="x", state=state)) == "invalid"


def test_cancel_on_google_is_explained(app, google):
    c = new_client(app)
    state = start(c, google)
    assert outcome(finish(c, error="access_denied", state=state)) == "cancelled"


def test_suspended_and_staff_accounts_cannot_use_google(app, google, db):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"s.{uuid.uuid4().hex[:8]}@gmail.com"}
    c, _ = sign_in(app, google)
    uid = uuid.UUID(c.get("/api/auth/me").json()["user"]["id"])
    db.execute(update(User).where(User.id == uid).values(status="suspended"))
    db.commit()
    assert outcome(sign_in(app, google)[1]) == "inactive"
    db.execute(update(User).where(User.id == uid).values(status="active", role="admin"))
    db.commit()
    assert outcome(sign_in(app, google)[1]) == "staff"


def test_linking_from_settings_then_signing_in_with_google(app, google, make_user, db):
    owner = make_user()
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"link.{uuid.uuid4().hex[:8]}@gmail.com"}
    state = start(owner, google, intent="link")
    assert outcome(finish(owner, code="x", state=state)) == "linked"
    ids = owner.get("/api/auth/identities").json()
    assert ids["has_password"] and [i["provider"] for i in ids["identities"]] == ["google"]
    c, r = sign_in(app, google)
    assert c.get("/api/auth/me").json()["user"]["id"] == owner.user["id"]
    # Password sign-in still works for the same account.
    pw = new_client(app)
    assert pw.post("/api/auth/login", json={"email": owner.email, "password": PASSWORD}).status_code == 200
    # The same Google account cannot be linked to a second user.
    other = make_user()
    state = start(other, google, intent="link")
    assert outcome(finish(other, code="x", state=state)) == "taken"
    # A second Google account on the same user is refused.
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    state = start(owner, google, intent="link")
    assert outcome(finish(owner, code="x", state=state)) == "already_linked"
    # Unlinking is allowed because the password remains.
    assert owner.delete("/api/auth/identities/google").status_code == 204
    assert owner.get("/api/auth/identities").json()["identities"] == []


def test_a_link_must_be_finished_by_the_user_who_started_it(app, google, make_user, db):
    victim, attacker = make_user(), make_user()
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    state = start(attacker, google, intent="link")
    # The victim's browser is made to finish the attacker's link attempt (cookie planted): refused.
    victim.client.cookies.set(gs.STATE_COOKIE, state, path=gs.CALLBACK_PATH)
    assert outcome(finish(victim, code="x", state=state)) == "invalid"
    assert db.scalar(select(UserIdentity).where(UserIdentity.subject == google["sub"])) is None
    # Linking needs a signed-in user.
    anon = new_client(app)
    r = anon.get("/api/auth/google/start", params={"intent": "link"}, follow_redirects=False)
    assert outcome(r) == "invalid"


def test_staff_cannot_link_google(app, google, make_user):
    admin = make_user(role="admin")
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    state = start(admin, google, intent="link")
    assert outcome(finish(admin, code="x", state=state)) == "staff"


def test_passwordless_account_lifecycle(app, google, db):
    email = f"pl.{uuid.uuid4().hex[:8]}@gmail.com"
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": email}
    c, _ = sign_in(app, google)
    # No password to guess: password sign-in fails like a wrong password.
    r = new_client(app).post("/api/auth/login", json={"email": email, "password": "anything-123"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"
    # Google is the only way in, so it cannot be unlinked.
    assert c.delete("/api/auth/identities/google").status_code == 409
    # Export includes the linked identity (no secrets).
    export = c.get("/api/me/export").json()
    assert export["sign_in_identities"][0]["provider"] == "google"
    # Deleting the account needs the e-mail typed and a recent sign-in.
    assert c.post("/api/me/delete-account", json={"confirm_email": "wrong@gmail.com"}).status_code == 403
    uid = uuid.UUID(c.get("/api/auth/me").json()["user"]["id"])
    db.execute(update(UserSession).where(UserSession.user_id == uid).values(created_at=utcnow() - gs.FLOW_TTL * 3))
    db.commit()
    r = c.post("/api/me/delete-account", json={"confirm_email": email})
    assert r.status_code == 403 and r.json()["error"]["code"] == "reauth_required"
    c2, _ = sign_in(app, google)
    assert c2.post("/api/me/delete-account", json={"confirm_email": email}).status_code == 204
    db.expire_all()
    assert db.get(User, uid) is None
    assert db.scalar(select(UserIdentity).where(UserIdentity.subject == google["sub"])) is None


def test_a_concurrent_first_sign_in_resolves_to_one_account(app, google, db, monkeypatch):
    google["sub"] = f"sub-{uuid.uuid4().hex}"
    google["claims"] = {"email": f"race.{uuid.uuid4().hex[:8]}@gmail.com"}
    winner, _ = sign_in(app, google)
    winner_id = winner.get("/api/auth/me").json()["user"]["id"]
    # The loser checked for the identity before the winner committed it, and its address differs.
    real = gs._identity
    calls = {"n": 0}

    def late(db_, subject):
        calls["n"] += 1
        return None if calls["n"] == 1 else real(db_, subject)

    monkeypatch.setattr(gs, "_identity", late)
    google["claims"]["email"] = f"race2.{uuid.uuid4().hex[:8]}@gmail.com"
    loser, r = sign_in(app, google)
    assert loser.get("/api/auth/me").json()["user"]["id"] == winner_id
    assert db.scalar(select(User.id).where(User.email == google["claims"]["email"])) is None


def test_providers_only_says_whether_google_is_offered(app, monkeypatch):
    c = new_client(app)
    monkeypatch.setattr(get_settings(), "google_oauth_client_id", None)
    assert c.get("/api/auth/providers").json()["google"] is False
    r = c.get("/api/auth/google/start", follow_redirects=False)
    assert outcome(r) == "unavailable"
    monkeypatch.setattr(get_settings(), "google_oauth_client_id", CLIENT_ID)
    monkeypatch.setattr(get_settings(), "google_oauth_client_secret", "test-secret")
    body = c.get("/api/auth/providers").text
    assert body == '{"google":true,"email":true}' and "test-secret" not in body
