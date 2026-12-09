"""GitHub connection. Ownership is proven by OAuth (when configured) or by a one-time code placed in the public
GitHub bio. Only repositories the user explicitly selects are analysed; disconnecting deletes GitHub data."""

from __future__ import annotations

import contextlib
import secrets
import uuid
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.api.deps import current_user
from conexus.config import get_settings
from conexus.db import get_db, utcnow
from conexus.errors import AppError, conflict, not_found
from conexus.models import ConnectedAccount, GithubRepo, Project, SkillEvidence, User
from conexus.security import encrypt_secret, rate_limit
from conexus.skills import github as gh

router = APIRouter(prefix="/api", tags=["github"])
GITHUB_SOURCES = ("github_manifest", "github_config", "github_language", "github_code", "github_contribution")


def _account(db: Session, user: User) -> ConnectedAccount | None:
    return db.scalar(
        select(ConnectedAccount).where(ConnectedAccount.user_id == user.id, ConnectedAccount.provider == "github")
    )


def _payload(acc: ConnectedAccount | None) -> dict:
    if acc is None:
        return {"connected": False, "oauth_available": bool(get_settings().github_oauth_client_id)}
    return {
        "connected": True,
        "login": acc.login,
        "verified": acc.verified_at is not None,
        "verification_method": acc.verification_method,
        "verification_code": acc.verification_code if acc.verified_at is None else None,
        "last_synced_at": acc.last_synced_at.isoformat() if acc.last_synced_at else None,
        "oauth_available": bool(get_settings().github_oauth_client_id),
    }


@router.get("/me/github")
def status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _payload(_account(db, user))


class ConnectIn(BaseModel):
    login: str = Field(min_length=1, max_length=39, pattern=r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")


@router.post("/me/github/connect")
def connect(body: ConnectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"gh-connect:{user.id}", limit=10, window_s=3600)
    if _account(db, user):
        raise conflict("already_connected", "Bạn đã kết nối một tài khoản GitHub. Hãy ngắt kết nối trước.")
    try:
        data = gh.fetch_user(body.login)
    except ValueError as exc:
        raise not_found("Không tìm thấy tài khoản GitHub") from exc
    except (jobs.RetryableError, httpx.HTTPError) as exc:
        raise AppError(503, "github_unavailable", "GitHub tạm thời không phản hồi.") from exc
    taken = db.scalar(
        select(ConnectedAccount).where(
            ConnectedAccount.provider == "github", ConnectedAccount.external_id == str(data["id"])
        )
    )
    if taken:
        raise conflict("github_taken", "Tài khoản GitHub này đã được kết nối với người dùng khác.")
    acc = ConnectedAccount(
        user_id=user.id,
        provider="github",
        external_id=str(data["id"]),
        login=data["login"],
        verification_method="unverified",
        verification_code=gh.new_verification_code(),
    )
    db.add(acc)
    db.commit()
    return _payload(acc)


@router.post("/me/github/verify")
def verify(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"gh-verify:{user.id}", limit=20, window_s=3600)
    acc = _account(db, user)
    if acc is None:
        raise not_found("Chưa kết nối GitHub")
    if acc.verified_at:
        return _payload(acc)
    try:
        ok = gh.verify_by_profile_token(acc)
    except (jobs.RetryableError, httpx.HTTPError, ValueError) as exc:
        raise AppError(503, "github_unavailable", "Không kiểm tra được hồ sơ GitHub lúc này.") from exc
    if not ok:
        raise AppError(
            422, "code_not_found", f"Chưa thấy mã {acc.verification_code} trong phần Bio của hồ sơ GitHub {acc.login}."
        )
    acc.verified_at, acc.verification_method, acc.verification_code = utcnow(), "profile_token", None
    db.commit()
    return _payload(acc)


@router.get("/me/github/oauth/start")
def oauth_start(request: Request, user: User = Depends(current_user)):
    s = get_settings()
    if not s.github_oauth_client_id:
        raise AppError(404, "oauth_not_configured", "Đăng nhập GitHub (OAuth) chưa được cấu hình.")
    state = secrets.token_urlsafe(24)
    url = "https://github.com/login/oauth/authorize?" + urlencode(
        {
            "client_id": s.github_oauth_client_id,
            "state": state,
            "allow_signup": "false",
            "redirect_uri": f"{s.public_web_url}/api/github/oauth/callback",
        }
    )
    resp = RedirectResponse(url)
    resp.set_cookie("conexus_gh_state", state, max_age=600, httponly=True, samesite="lax", secure=s.cookie_secure)
    return resp


@router.get("/github/oauth/callback")
def oauth_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """No scopes are requested: the token can only read public data and proves account ownership.

    This is a browser navigation, so every outcome returns to the profile page with a result the page explains
    (`?github=connected|denied|invalid_state|failed|taken`) instead of a JSON error."""
    s = get_settings()

    def back(result: str) -> RedirectResponse:
        resp = RedirectResponse(f"{s.public_web_url}/me/skills?github={result}", status_code=303)
        resp.delete_cookie("conexus_gh_state")
        return resp

    expected = request.cookies.get("conexus_gh_state")
    if not s.github_oauth_client_id or not state or not expected or not secrets.compare_digest(expected, state):
        return back("invalid_state")
    if error or not code:  # e.g. error=access_denied when the person cancels on GitHub
        return back("denied")
    try:
        r = httpx.post(
            "https://github.com/login/oauth/access_token",
            headers={"Accept": "application/json"},
            data={"client_id": s.github_oauth_client_id, "client_secret": s.github_oauth_client_secret, "code": code},
            timeout=15,
        )
        token = r.json().get("access_token") if r.status_code == 200 else None
        if not token:
            return back("failed")
        me_resp = httpx.get("https://api.github.com/user", headers={"Authorization": f"Bearer {token}"}, timeout=15)
        me = me_resp.json() if me_resp.status_code == 200 else {}
    except (httpx.HTTPError, ValueError):
        return back("failed")
    if "id" not in me or "login" not in me:
        return back("failed")
    acc = _account(db, user)
    other = db.scalar(
        select(ConnectedAccount).where(
            ConnectedAccount.provider == "github",
            ConnectedAccount.external_id == str(me["id"]),
            ConnectedAccount.user_id != user.id,
        )
    )
    if other:
        return back("taken")
    if acc is None:
        acc = ConnectedAccount(user_id=user.id, provider="github", external_id=str(me["id"]), login=me["login"])
        db.add(acc)
    acc.verified_at, acc.verification_method, acc.verification_code = utcnow(), "oauth", None
    acc.access_token_encrypted, acc.scopes = encrypt_secret(token), []
    db.commit()
    return back("connected")


@router.post("/me/github/sync")
def sync_repos(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"gh-sync:{user.id}", limit=10, window_s=3600)
    acc = _account(db, user)
    if acc is None or acc.verified_at is None:
        raise AppError(403, "github_unverified", "Hãy xác minh tài khoản GitHub trước.")
    try:
        n = gh.sync_repo_list(db, user.id, acc)
    except (jobs.RetryableError, httpx.HTTPError) as exc:
        raise AppError(503, "github_unavailable", "GitHub tạm thời không phản hồi.") from exc
    return {"repos": n}


def _repo_payload(r: GithubRepo) -> dict:
    return {
        "id": str(r.id),
        "full_name": r.full_name,
        "description": r.description,
        "url": r.html_url,
        "is_fork": r.is_fork,
        "is_archived": r.is_archived,
        "is_template": r.is_template,
        "selected": r.selected,
        "analysis_status": r.analysis_status,
        "analysis_error": r.analysis_error,
        "analyzed_at": r.analyzed_at.isoformat() if r.analyzed_at else None,
        "summary": r.analysis_summary,
        "pushed_at": r.pushed_at.isoformat() if r.pushed_at else None,
    }


@router.get("/me/github/repos")
def list_repos(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(GithubRepo).where(GithubRepo.user_id == user.id).order_by(GithubRepo.pushed_at.desc().nulls_last())
    )
    return {"repos": [_repo_payload(r) for r in rows]}


class SelectIn(BaseModel):
    selected: bool


@router.post("/me/github/repos/{repo_id}/select")
def select_repo(repo_id: uuid.UUID, body: SelectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    repo = db.get(GithubRepo, repo_id)
    if repo is None or repo.user_id != user.id:
        raise not_found("Không tìm thấy repository")
    repo.selected = body.selected
    if body.selected:
        repo.analysis_status = "queued"
        jobs.enqueue(db, "github.analyze_repo", {"repo_id": str(repo.id)}, dedupe_key=f"gh:{repo.id}", priority=30)
    else:
        # Withdrawing consent removes what was derived from the repository.
        db.execute(
            delete(SkillEvidence).where(
                SkillEvidence.user_id == user.id, SkillEvidence.locator.startswith(f"repo:{repo.full_name}:")
            )
        )
        db.execute(delete(Project).where(Project.github_repo_id == repo.id))
        repo.analyzed_sha, repo.analysis_status, repo.analysis_summary = None, "idle", {}
    db.commit()
    return _repo_payload(repo)


@router.post("/me/github/repos/{repo_id}/analyze")
def reanalyze(repo_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"gh-analyze:{user.id}", limit=30, window_s=3600)
    repo = db.get(GithubRepo, repo_id)
    if repo is None or repo.user_id != user.id or not repo.selected:
        raise not_found("Không tìm thấy repository đã chọn")
    repo.analysis_status = "queued"
    jobs.enqueue(
        db, "github.analyze_repo", {"repo_id": str(repo.id), "force": True}, dedupe_key=f"gh:{repo.id}", priority=30
    )
    db.commit()
    return _repo_payload(repo)


@router.delete("/me/github", status_code=200)
def disconnect(user: User = Depends(current_user), db: Session = Depends(get_db)):
    acc = _account(db, user)
    if acc is None:
        return {"disconnected": True}
    if acc.access_token_encrypted and get_settings().github_oauth_client_id:
        _revoke_oauth_token(acc)
    db.execute(
        delete(SkillEvidence).where(SkillEvidence.user_id == user.id, SkillEvidence.source_type.in_(GITHUB_SOURCES))
    )
    db.execute(delete(Project).where(Project.user_id == user.id, Project.source == "github"))
    db.execute(delete(GithubRepo).where(GithubRepo.user_id == user.id))
    db.delete(acc)
    db.commit()
    return {"disconnected": True}


def _revoke_oauth_token(acc: ConnectedAccount) -> None:
    from conexus.security import decrypt_secret

    s = get_settings()
    token = decrypt_secret(acc.access_token_encrypted) if acc.access_token_encrypted else None
    if not token:
        return
    # The local copy is deleted regardless; the user can also revoke access from GitHub settings.
    with contextlib.suppress(httpx.HTTPError):
        httpx.request(
            "DELETE",
            f"https://api.github.com/applications/{s.github_oauth_client_id}/grant",
            auth=(s.github_oauth_client_id, s.github_oauth_client_secret or ""),
            json={"access_token": token},
            timeout=10,
        )
