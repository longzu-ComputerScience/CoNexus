"""GitHub OAuth callback: state check, cancel, provider failure, account already taken, success. GitHub is replaced
by fakes; nothing leaves the machine."""

import uuid

import httpx
import pytest
from sqlalchemy import select

from conexus.config import get_settings
from conexus.models import ConnectedAccount


class FakeResponse:
    def __init__(self, status: int, body: dict):
        self.status_code, self._body = status, body

    def json(self):
        return self._body


@pytest.fixture
def github(monkeypatch):
    import conexus.api.github as module

    monkeypatch.setattr(get_settings(), "github_oauth_client_id", "client-id")
    monkeypatch.setattr(get_settings(), "github_oauth_client_secret", "client-secret")
    fake = {"token": "gho_test", "id": uuid.uuid4().int % 10**9, "login": "student-x", "fail": False}

    def post(url, **kw):
        if fake["fail"]:
            raise httpx.ConnectError("down")
        assert kw["data"]["client_secret"] == "client-secret"
        return FakeResponse(
            200, {"access_token": fake["token"]} if fake["token"] else {"error": "bad_verification_code"}
        )

    def get(url, **kw):
        return FakeResponse(200, {"id": fake["id"], "login": fake["login"]})

    monkeypatch.setattr(module.httpx, "post", post)
    monkeypatch.setattr(module.httpx, "get", get)
    return fake


def start(user) -> str:
    r = user.get("/api/me/github/oauth/start", follow_redirects=False)
    assert r.status_code in (302, 307)
    assert "scope=" not in r.headers["location"]  # no scopes: public data only
    return user.client.cookies.get("conexus_gh_state")


def callback(user, **params) -> str:
    r = user.get("/api/github/oauth/callback", params=params, follow_redirects=False)
    assert r.status_code == 303, r.text
    return r.headers["location"].split("github=")[1]


def test_cancel_on_github_returns_to_the_profile(make_user, github):
    user = make_user()
    state = start(user)
    assert callback(user, error="access_denied", state=state) == "denied"


def test_wrong_or_missing_state_is_refused(make_user, github):
    user = make_user()
    start(user)
    assert callback(user, code="c", state="forged") == "invalid_state"
    assert callback(user, code="c") == "invalid_state"


def test_github_failure_is_explained(make_user, github):
    user = make_user()
    github["fail"] = True
    assert callback(user, code="c", state=start(user)) == "failed"
    github["fail"], github["token"] = False, None
    assert callback(user, code="c", state=start(user)) == "failed"


def test_success_stores_an_encrypted_token_and_refuses_a_second_owner(make_user, github, db):
    first, second = make_user(), make_user()
    assert callback(first, code="c", state=start(first)) == "connected"
    acc = db.scalar(select(ConnectedAccount).where(ConnectedAccount.user_id == uuid.UUID(first.user["id"])))
    assert acc.verification_method == "oauth" and acc.login == "student-x"
    assert b"gho_test" not in acc.access_token_encrypted
    assert callback(second, code="c", state=start(second)) == "taken"
