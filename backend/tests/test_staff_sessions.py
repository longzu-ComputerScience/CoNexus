"""The admin portal and the site sign in separately on the same accounts: two session realms, two cookies, and a token
of one realm is never accepted by the other."""

import uuid
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select, update

from conexus.config import get_settings
from conexus.db import session_factory, utcnow
from conexus.models import AuditEvent, Competition, UserSession
from conexus.security import token_hash

from .conftest import PASSWORD

SITE, PORTAL = get_settings().session_cookie_name, get_settings().staff_session_cookie_name


def browser(app) -> TestClient:
    return TestClient(app, headers={"X-Requested-With": "conexus"})


def portal_login(c: TestClient, who) -> int:
    return c.post("/api/admin/auth/login", json={"email": who.email, "password": PASSWORD}).status_code


def test_a_student_and_an_admin_share_one_browser(app, make_user):
    student, admin = make_user("Sinh viên A"), make_user("Quản trị B", role="admin")
    b = browser(app)
    assert b.post("/api/auth/login", json={"email": student.email, "password": PASSWORD}).status_code == 200
    assert portal_login(b, admin) == 200
    assert b.get("/api/auth/me").json()["user"]["id"] == student.user["id"]
    assert b.get("/api/admin/auth/me").json()["user"]["id"] == admin.user["id"]
    # An admin action is done by B, whatever the site session is.
    target = make_user("Mục tiêu")
    assert b.patch(f"/api/admin/users/{target.user['id']}", json={"role": "organizer"}).status_code == 200
    with session_factory()() as db:
        ev = db.scalar(
            select(AuditEvent).where(AuditEvent.action == "user.updated", AuditEvent.target_id == target.user["id"])
        )
        assert str(ev.actor_id) == admin.user["id"]
    # Signing out of one leaves the other.
    assert b.post("/api/admin/auth/logout").status_code == 204
    assert b.get("/api/admin/auth/me").status_code == 401
    assert b.get("/api/auth/me").json()["user"]["id"] == student.user["id"]
    assert portal_login(b, admin) == 200
    assert b.post("/api/auth/logout").status_code == 204
    assert b.get("/api/auth/me").status_code == 401
    assert b.get("/api/admin/overview").status_code == 200


def test_tokens_do_not_cross_realms(app, make_user):
    admin = make_user("Quản trị", role="admin")
    site_token, portal_token = admin.client.cookies.get(SITE), admin.client.cookies.get(PORTAL)
    assert site_token and portal_token and site_token != portal_token
    # The site token in the portal cookie is not a portal session, even for an admin account.
    c = browser(app)
    c.cookies.set(PORTAL, site_token)
    assert c.get("/api/admin/overview").status_code == 401
    assert c.get("/api/admin/auth/me").status_code == 401
    # And the portal token is not a site session.
    c = browser(app)
    c.cookies.set(SITE, portal_token)
    assert c.get("/api/auth/me").status_code == 401
    # Logging out with the wrong realm's cookie ends nothing.
    c.post("/api/auth/logout")
    assert admin.get("/api/admin/auth/me").status_code == 200


def test_a_staff_account_signed_in_on_the_site_has_no_staff_powers(app, make_user):
    mod = make_user("Kiểm duyệt", role="moderator")
    site_only = browser(app)
    assert site_only.post("/api/auth/login", json={"email": mod.email, "password": PASSWORD}).status_code == 200
    assert site_only.get("/api/admin/overview").status_code == 401
    with session_factory()() as db:
        c = Competition(slug=f"draft-{uuid.uuid4().hex[:8]}", title="Bản nháp", publication_state="review")
        db.add(c)
        db.commit()
        slug = c.slug
    # Previewing an unpublished competition is a portal privilege.
    assert site_only.get(f"/api/competitions/{slug}").status_code == 404
    assert mod.get(f"/api/competitions/{slug}").status_code == 200


def test_portal_sign_in_refuses_non_staff_without_touching_the_site_session(app, make_user):
    student = make_user("Sinh viên")
    before = student.client.cookies.get(SITE)
    assert portal_login(student, student) == 403
    assert student.client.cookies.get(PORTAL) is None
    r = student.post("/api/admin/auth/login", json={"email": student.email, "password": "wrong-password-1"})
    assert r.status_code == 401
    assert student.client.cookies.get(SITE) == before
    assert student.get("/api/auth/me").json()["user"]["id"] == student.user["id"]
    with session_factory()() as db:
        realms = db.scalars(select(UserSession.realm).where(UserSession.user_id == uuid.UUID(student.user["id"]))).all()
        assert set(realms) == {"user"}


def test_a_new_portal_sign_in_replaces_the_previous_portal_session(app, make_user):
    admin = make_user("Quản trị", role="admin")
    old = admin.client.cookies.get(PORTAL)
    assert portal_login(admin.client, admin) == 200
    assert admin.client.cookies.get(PORTAL) != old
    with session_factory()() as db:
        assert db.get(UserSession, token_hash(old)) is None


def test_expiry_and_role_changes_end_portal_sessions_only(app, make_user):
    boss, mod = make_user("Quản trị", role="admin"), make_user("Kiểm duyệt", role="moderator")
    uid = uuid.UUID(mod.user["id"])
    with session_factory()() as db:
        db.execute(
            update(UserSession)
            .where(UserSession.user_id == uid, UserSession.realm == "staff")
            .values(expires_at=utcnow() - timedelta(minutes=1))
        )
        db.commit()
    assert mod.get("/api/admin/overview").status_code == 401
    assert mod.get("/api/auth/me").status_code == 200
    assert portal_login(mod.client, mod) == 200
    # Demoted: the portal session ends at once, the site session stays.
    assert boss.patch(f"/api/admin/users/{mod.user['id']}", json={"role": "student"}).status_code == 200
    assert mod.get("/api/admin/overview").status_code == 401
    assert mod.get("/api/auth/me").json()["user"]["role"] == "student"
    # Suspended: every session of the account ends.
    assert boss.patch(f"/api/admin/users/{mod.user['id']}", json={"status": "suspended"}).status_code == 200
    assert mod.get("/api/auth/me").status_code == 401


def test_portal_sessions_are_capped_even_when_active(app, make_user):
    admin = make_user("Quản trị", role="admin")
    token = admin.client.cookies.get(PORTAL)
    cap = timedelta(hours=get_settings().staff_session_max_hours)
    with session_factory()() as db:
        db.execute(
            update(UserSession)
            .where(UserSession.token_hash == token_hash(token))
            .values(created_at=utcnow() - cap + timedelta(minutes=5), last_seen_at=utcnow() - timedelta(hours=1))
        )
        db.commit()
    assert admin.get("/api/admin/overview").status_code == 200  # refreshes, but not past the cap
    with session_factory()() as db:
        s = db.get(UserSession, token_hash(token))
        assert s.expires_at <= s.created_at + cap
