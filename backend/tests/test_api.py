"""API integration tests: authentication, CSRF, privacy/IDOR, team lifecycle and concurrency."""

import threading
import uuid
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from conexus.competitions.service import refresh_search
from conexus.db import session_factory
from conexus.models import Competition, EligibilityRule, Institution, Profile

from .conftest import PASSWORD


@pytest.fixture
def competition():
    """A published competition created directly (test fixture, not real data)."""
    with session_factory()() as db:
        c = Competition(
            slug=f"test-{uuid.uuid4().hex[:8]}",
            title="Cuộc thi kiểm thử Khởi nghiệp",
            data_origin="moderator",
            publication_state="published",
            categories=["startup"],
            team_min=2,
            team_max=3,
            registration_deadline_on=date.today() + timedelta(days=20),
            cross_university="allowed",
        )
        db.add(c)
        db.flush()
        db.add(EligibilityRule(competition_id=c.id, kind="student_status", params={"levels": ["undergraduate"]}))
        refresh_search(db, c, with_embedding=False)
        db.commit()
        return c.slug


def test_register_login_logout_and_me(anon, app):
    email = f"a{uuid.uuid4().hex[:8]}@example.com"
    c = TestClient(app, headers={"X-Requested-With": "conexus"})
    r = c.post("/api/auth/register", json={"email": email, "password": PASSWORD, "display_name": "An"})
    assert r.status_code == 201 and r.json()["user"]["email_verified"] is False
    assert "dev_link" in r.json()
    assert c.get("/api/auth/me").status_code == 200
    assert c.post("/api/auth/logout").status_code == 204
    assert c.get("/api/auth/me").status_code == 401
    bad = c.post("/api/auth/login", json={"email": email, "password": "wrong-password-1"})
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "invalid_credentials"
    assert c.post("/api/auth/login", json={"email": email, "password": PASSWORD}).status_code == 200


def test_duplicate_email_and_weak_password(app):
    c = TestClient(app, headers={"X-Requested-With": "conexus"})
    email = f"d{uuid.uuid4().hex[:8]}@example.com"
    assert (
        c.post("/api/auth/register", json={"email": email, "password": PASSWORD, "display_name": "D"}).status_code
        == 201
    )
    r = c.post("/api/auth/register", json={"email": email, "password": PASSWORD, "display_name": "D"})
    assert r.status_code == 409
    r = c.post("/api/auth/register", json={"email": "x" + email, "password": "12345678", "display_name": "D"})
    assert r.json()["error"]["code"] == "weak_password"


def test_email_verification_and_password_reset(app):
    c = TestClient(app, headers={"X-Requested-With": "conexus"})
    email = f"v{uuid.uuid4().hex[:8]}@example.com"
    link = c.post("/api/auth/register", json={"email": email, "password": PASSWORD, "display_name": "V"}).json()[
        "dev_link"
    ]
    token = link.split("token=")[1]
    assert c.post("/api/auth/verify-email", json={"token": token}).status_code == 200
    assert c.post("/api/auth/verify-email", json={"token": token}).status_code == 400  # single use
    reset = c.post("/api/auth/forgot-password", json={"email": email}).json()["dev_link"].split("token=")[1]
    assert c.post("/api/auth/reset-password", json={"token": reset, "password": "new-password-77"}).status_code == 200
    assert c.get("/api/auth/me").status_code == 401  # all sessions revoked
    assert c.post("/api/auth/login", json={"email": email, "password": "new-password-77"}).status_code == 200


def test_csrf_header_required(app):
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": "a@example.com", "password": "x"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf"
    r = TestClient(app, headers={"X-Requested-With": "conexus", "Origin": "https://evil.example"}).post(
        "/api/auth/login", json={"email": "a@example.com", "password": "x"}
    )
    assert r.status_code == 403


def test_profile_visibility_and_contact_privacy(make_user, anon):
    owner, other = make_user("Chủ hồ sơ"), make_user("Người khác")
    handle = owner.user["handle"]
    owner.patch("/api/me/profile", json={"visibility": "members", "contact_info": "zalo 0900"})
    assert anon.get(f"/api/users/{handle}").status_code == 404
    seen = other.get(f"/api/users/{handle}")
    assert seen.status_code == 200 and seen.json()["contact_info"] is None
    owner.patch("/api/me/profile", json={"visibility": "hidden"})
    assert other.get(f"/api/users/{handle}").status_code == 404
    assert owner.get(f"/api/users/{handle}").json()["contact_info"] == "zalo 0900"


def test_idor_on_projects_and_evidence(make_user):
    a, b = make_user("A"), make_user("B")
    p = a.post(
        "/api/me/projects",
        json={"title": "Dự án phân tích dữ liệu", "description": "Dùng pandas và SQL để phân tích dữ liệu bán hàng."},
    ).json()
    assert p["suggestions"] >= 1
    assert b.patch(f"/api/me/projects/{p['id']}", json={"title": "hijack"}).status_code == 404
    assert b.delete(f"/api/me/projects/{p['id']}").status_code == 404
    ev = a.get("/api/me/skills").json()["skills"][0]["evidence"][0]
    assert b.patch(f"/api/me/evidence/{ev['id']}", json={"status": "confirmed"}).status_code == 404
    assert a.patch(f"/api/me/evidence/{ev['id']}", json={"status": "confirmed"}).status_code == 200


def test_rejected_skill_disappears_from_public_profile(make_user):
    a, viewer = make_user("A"), make_user("Viewer")
    sid = a.get("/api/skills?q=figma").json()["items"][0]["id"]
    a.post("/api/me/skills", json={"skill_id": sid, "self_level": "intermediate"})
    a.patch("/api/me/profile", json={"visibility": "members"})
    assert any(s["skill"]["id"] == sid for s in viewer.get(f"/api/users/{a.user['handle']}").json()["skills"])
    a.patch(f"/api/me/skills/{sid}", json={"rejected": True})
    assert not any(s["skill"]["id"] == sid for s in viewer.get(f"/api/users/{a.user['handle']}").json()["skills"])


@pytest.mark.parametrize("required", [True, False])
def test_unconfirmed_email_blocks_pool_and_teams_only_when_required(make_user, competition, monkeypatch, required):
    from conexus.config import get_settings

    monkeypatch.setattr(get_settings(), "email_verification_required", required)
    u = make_user("Chưa xác nhận", verified=False)
    assert u.get("/api/auth/me").json()["user"]["verification_required"] is required
    r = u.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    assert r.status_code == (403 if required else 200)
    r = u.post("/api/teams", json={"competition_slug": competition, "name": "Đội A", "max_members": 3})
    assert r.status_code == (403 if required else 201), r.text


def make_team(owner, competition, max_members=3):
    r = owner.post(
        "/api/teams",
        json={"competition_slug": competition, "name": f"Đội {uuid.uuid4().hex[:4]}", "max_members": max_members},
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_team_limits_follow_competition_rules(make_user, competition):
    owner = make_user("Trưởng nhóm")
    r = owner.post("/api/teams", json={"competition_slug": competition, "name": "Quá đông", "max_members": 6})
    assert r.status_code == 422 and r.json()["error"]["code"] == "team_too_large"
    make_team(owner, competition)
    r = owner.post("/api/teams", json={"competition_slug": competition, "name": "Đội thứ hai", "max_members": 3})
    assert r.status_code == 409 and r.json()["error"]["code"] == "already_in_team"


def test_invitation_mutual_acceptance_and_privacy(make_user, competition):
    owner, invitee, stranger = make_user("Owner"), make_user("Invitee"), make_user("Stranger")
    team = make_team(owner, competition)
    invitee.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    invitee.patch("/api/me/profile", json={"contact_info": "invitee-contact"})
    r = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": invitee.user["id"]}]})
    app_id = r.json()["results"][0]["application_id"]
    # Duplicate pending invitation is rejected.
    dup = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": invitee.user["id"]}]})
    assert dup.status_code == 409
    # Only the invitee can accept; others get 404 (no information leak).
    assert stranger.post(f"/api/applications/{app_id}/accept").status_code == 404
    assert owner.post(f"/api/applications/{app_id}/accept").status_code == 404
    # Contact is hidden before joining.
    members = owner.get(f"/api/teams/{team}").json()["members"]
    assert all(m["user_id"] != invitee.user["id"] for m in members)
    assert invitee.post(f"/api/applications/{app_id}/accept").status_code == 200
    members = owner.get(f"/api/teams/{team}").json()["members"]
    assert any(m["contact"] == "invitee-contact" for m in members)
    # Non-member does not see contact details.
    assert all(m["contact"] is None for m in stranger.get(f"/api/teams/{team}").json()["members"])
    notes = invitee.get("/api/me/notifications").json()["items"]
    assert any(n["kind"] == "team_invitation" for n in notes)


def test_concurrent_acceptances_cannot_overfill_team(make_user, competition):
    owner = make_user("Owner")
    team = make_team(owner, competition, max_members=2)  # one open slot
    candidates = [make_user(f"C{i}") for i in range(4)]
    app_ids = []
    for c in candidates:
        c.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
        r = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": c.user["id"]}]})
        app_ids.append(r.json()["results"][0]["application_id"])
    results = []
    barrier = threading.Barrier(len(candidates))

    def accept(c, aid):
        barrier.wait()
        results.append(c.post(f"/api/applications/{aid}/accept").status_code)

    threads = [threading.Thread(target=accept, args=(c, a)) for c, a in zip(candidates, app_ids, strict=True)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(200) == 1, results
    assert all(code == 409 for code in results if code != 200)
    assert len(owner.get(f"/api/teams/{team}").json()["members"]) == 2


def test_one_active_team_per_competition_even_via_invites(make_user, competition):
    a, b, x = make_user("A"), make_user("B"), make_user("X")
    ta, tb = make_team(a, competition), make_team(b, competition)
    for owner, team in ((a, ta), (b, tb)):
        x.put(f"/api/competitions/{competition}/interest", json={"status": "open_to_invites", "visible_in_pool": True})
        owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": x.user["id"]}]})
    inv = x.get("/api/me/applications").json()["invitations"]
    assert x.post(f"/api/applications/{inv[0]['id']}/accept").status_code == 200
    # The other pending invitation was cancelled automatically.
    remaining = [i for i in x.get("/api/me/applications").json()["invitations"] if i["status"] == "pending"]
    assert remaining == []


def test_block_prevents_invitation_and_connection(make_user, competition):
    owner, target = make_user("Owner"), make_user("Target")
    team = make_team(owner, competition)
    target.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    target.post("/api/blocks", json={"user_id": owner.user["id"]})
    r = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": target.user["id"]}]})
    assert r.status_code == 403
    assert owner.post("/api/connections", json={"user_id": target.user["id"]}).status_code == 404
    pool = owner.get(f"/api/competitions/{competition}/pool").json()["people"]
    assert all(p["user_id"] != target.user["id"] for p in pool)


def test_pool_only_lists_consenting_people(make_user, competition):
    viewer, hidden, shown = make_user("Viewer"), make_user("Hidden"), make_user("Shown")
    hidden.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": False})
    shown.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    ids = {p["user_id"] for p in viewer.get(f"/api/competitions/{competition}/pool").json()["people"]}
    assert shown.user["id"] in ids and hidden.user["id"] not in ids


def test_composer_and_optimizer_endpoints(make_user, competition):
    owner = make_user("Owner")
    team = make_team(owner, competition, max_members=3)
    skill = owner.get("/api/skills?q=pitching").json()["items"][0]
    owner.put(
        f"/api/teams/{team}/roles",
        json={
            "roles": [
                {"title": "Thuyết trình", "slots": 1, "skills": [{"skill_id": skill["id"], "importance": "critical"}]}
            ]
        },
    )
    good = make_user("Pitcher")
    good.post("/api/me/skills", json={"skill_id": skill["id"], "self_level": "advanced"})
    good.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    state = owner.get(f"/api/teams/{team}/composer").json()
    assert any(c["user_id"] == good.user["id"] for c in state["candidates"])
    opt = owner.post(f"/api/teams/{team}/composer/optimize", json={}).json()
    assert opt["configurations"][0]["added"][0]["user_id"] == good.user["id"]
    ev = owner.post(f"/api/teams/{team}/composer/evaluate", json={"candidate_ids": [good.user["id"]]}).json()
    assert ev["configuration"]["after"]["coverage"] > ev["configuration"]["before"]["coverage"]
    outsider = make_user("Outsider")
    assert outsider.get(f"/api/teams/{team}/composer").status_code == 403


def test_admin_endpoints_require_role(make_user):
    student = make_user("Student")
    assert student.get("/api/admin/overview").status_code == 401  # a site session is not a portal session
    mod = make_user("Mod", role="moderator")
    assert mod.get("/api/admin/overview").status_code == 200
    assert mod.get("/api/admin/users").status_code == 403  # admin only


def test_export_and_delete_account(make_user, competition):
    u = make_user("Xóa tôi")
    team = make_team(u, competition)
    data = u.get("/api/me/export").json()
    assert data["account"][0]["email"] == u.email and "password_hash" not in data["account"][0]
    assert u.post("/api/me/delete-account", json={"password": "wrong"}).status_code == 403
    assert u.post("/api/me/delete-account", json={"password": PASSWORD}).status_code == 204
    with session_factory()() as db:
        assert db.get(Profile, uuid.UUID(u.user["id"])) is None
    assert u.get(f"/api/teams/{team}").status_code == 404  # sole-member team disbanded


def test_student_email_verification_flow(make_user):
    u = make_user("SV")
    with session_factory()() as db:
        inst = db.query(Institution).filter(Institution.short_name == "UEH").one()
        u.patch("/api/me/profile", json={"institution_id": str(inst.id)})
    bad = u.post("/api/me/student-verification", json={"email": "someone@gmail.com"})
    assert bad.status_code == 422
    r = u.post("/api/me/student-verification", json={"email": "mssv@st.ueh.edu.vn"}).json()
    token = r["dev_link"].split("token=")[1]
    assert u.post("/api/me/student-verification/confirm", json={"token": token}).json()["verified"] is True
    assert u.get("/api/me/profile").json()["student_verified"] is True


def test_search_parses_constraints(anon, competition):
    r = anon.get("/api/competitions", params={"q": "khởi nghiệp online"}).json()
    assert any(c["slug"] == competition for c in r["items"])
    assert any(ch["key"] == "location" for ch in r["understood"])
    none = anon.get("/api/competitions", params={"q": "zzzz-khong-ton-tai"}).json()
    assert none["total"] == 0


def test_rate_limit_on_login(app, monkeypatch):
    from conexus.config import get_settings

    monkeypatch.setattr(get_settings(), "rate_limits_enabled", True)
    c = TestClient(app, headers={"X-Requested-With": "conexus"})
    email = f"rl{uuid.uuid4().hex[:8]}@example.com"
    codes = [
        c.post("/api/auth/login", json={"email": email, "password": "wrong-password-1"}).status_code for _ in range(10)
    ]
    assert codes[:8] == [401] * 8 and codes[-1] == 429


def test_cover_image_is_shown_only_with_a_basis_for_reuse(make_user, anon, competition):
    with session_factory()() as db:
        c = db.query(Competition).filter_by(slug=competition).one()
        # What ingestion records from a page's og:image: a candidate, never public.
        c.image_url, c.image_origin, c.image_rights = "https://cdn.example.org/poster.jpg", "source", "unreviewed"
        c.managed_by_user_id = None
        comp_id = str(c.id)
        db.commit()
    assert anon.get(f"/api/competitions/{competition}").json()["image"] is None
    mod = make_user("Mod", role="moderator")
    assert mod.get(f"/api/admin/competitions/{comp_id}").json()["image_record"]["rights"] == "unreviewed"

    bad = {"url": "https://127.0.0.1/x.png", "alt": "Poster", "rights": "permission_granted"}
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": bad}).status_code == 422
    ok = {"url": "https://cdn.example.org/poster.jpg", "alt": "Poster cuộc thi", "rights": "permission_granted"}
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": ok}).status_code == 200
    shown = anon.get(f"/api/competitions/{competition}").json()["image"]
    # Resized copies appear once the worker has made them (tests/test_posters.py); until then the original is used.
    assert shown == {
        "url": ok["url"],
        "alt": "Poster cuộc thi",
        "origin": "moderator",
        "rights": "permission_granted",  # so the page credits it as permission, not as a source preview
        "source_url": None,
        "thumb_url": None,
        "full_url": None,
        "thumb_size": None,  # known once the worker has made the copies
    }
    listed = anon.get("/api/competitions?status=all&page_size=50").json()["items"]
    assert next(i for i in listed if i["slug"] == competition)["image"]["url"] == ok["url"]

    # An organizer can only vouch for their own material, whatever basis they send.
    org = make_user("Org")
    with session_factory()() as db:
        db.query(Competition).filter_by(slug=competition).one().managed_by_user_id = uuid.UUID(org.user["id"])
        db.commit()
    r = org.patch(f"/api/organizer/competitions/{competition}", json={"image": ok})
    assert r.status_code == 200, r.text
    with session_factory()() as db:
        c = db.query(Competition).filter_by(slug=competition).one()
        assert (c.image_origin, c.image_rights) == ("organizer", "organizer_provided")
    assert org.patch(f"/api/organizer/competitions/{competition}", json={"image": None}).status_code == 200
    assert anon.get(f"/api/competitions/{competition}").json()["image"] is None


def test_category_counts_follow_the_other_filters(anon, competition):
    browse = anon.get("/api/competitions?category=design").json()
    counts = browse["category_counts"]
    assert counts["startup"] >= 1  # the selected category filter itself is not applied to the counts
    assert anon.get("/api/competitions?status=ended").json()["category_counts"].get("startup", 0) < counts["startup"]
    assert anon.get("/api/competitions?q=khởi nghiệp").json()["category_counts"] is None


def test_role_notes_survive_edits_and_coverage_is_members_only(make_user, competition):
    owner = make_user("Owner")
    team = make_team(owner, competition, max_members=3)
    skill = owner.get("/api/skills?q=pitching").json()["items"][0]
    role = {
        "title": "Thuyết trình",
        "slots": 1,
        "notes": "Ưu tiên từng thuyết trình bằng tiếng Anh.",
        "skills": [{"skill_id": skill["id"], "importance": "critical"}],
    }
    owner.put(f"/api/teams/{team}/roles", json={"roles": [role]})
    saved = owner.get(f"/api/teams/{team}").json()["roles"][0]
    assert saved["notes"] == role["notes"]

    cov = owner.get(f"/api/teams/{team}/coverage").json()
    assert cov["roles_source"] == "team" and [r["role"] for r in cov["roles"]] == ["Thuyết trình"]
    assert cov["roles"][0]["coverage"] == 0 and cov["roles"][0]["gaps"]
    owner.post("/api/me/skills", json={"skill_id": skill["id"], "self_level": "advanced"})
    cov = owner.get(f"/api/teams/{team}/coverage").json()
    assert cov["roles"][0]["coverage"] > 0 and cov["roles"][0]["filled"] == 0
    assert make_user("Outsider").get(f"/api/teams/{team}/coverage").status_code == 403


def test_members_only_teams_are_never_recommended_to_outsiders(make_user, competition):
    skill = None
    teams = {}
    for visibility in ("public", "members"):
        owner = make_user(f"Owner {visibility}")
        skill = skill or owner.get("/api/skills?q=pitching").json()["items"][0]
        r = owner.post(
            "/api/teams",
            json={
                "competition_slug": competition,
                "name": f"Đội {visibility}",
                "max_members": 3,
                "visibility": visibility,
            },
        )
        teams[visibility] = r.json()["id"]
        owner.put(
            f"/api/teams/{teams[visibility]}/roles",
            json={
                "roles": [{"title": "Thuyết trình", "skills": [{"skill_id": skill["id"], "importance": "critical"}]}]
            },
        )
    seeker = make_user("Seeker")
    seeker.post("/api/me/skills", json={"skill_id": skill["id"], "self_level": "advanced"})
    ids = {i["team"]["id"] for i in seeker.get(f"/api/competitions/{competition}/recommended-teams").json()["items"]}
    assert teams["public"] in ids and teams["members"] not in ids


def test_disputed_eligibility_never_refuses_a_member_on_the_disputed_rules(make_user, competition):
    """When the sources disagree about who may enter, every surface says "not enough information": the page, the team
    verdict and joining (which only refuses a definite "ineligible")."""
    from conexus.models import FieldValue

    owner, mate = make_user("Trưởng nhóm"), make_user("Năm nhất")
    mate.patch("/api/me/profile", json={"study_year": 1})
    with session_factory()() as db:
        c = db.query(Competition).filter_by(slug=competition).one()
        db.add(EligibilityRule(competition_id=c.id, kind="study_year_range", params={"min": 3, "max": 4}))
        db.commit()
        comp_id = c.id
    assert mate.get(f"/api/competitions/{competition}/eligibility").json()["status"] == "ineligible"
    team = make_team(owner, competition)
    mate.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    invite = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": mate.user["id"]}]}).json()
    app_id = invite["results"][0]["application_id"]
    assert mate.post(f"/api/applications/{app_id}/accept").status_code == 422

    with session_factory()() as db:
        db.add(
            FieldValue(
                competition_id=comp_id,
                field_name="target_participants",
                value="Sinh viên năm 1 trở lên",
                extraction_method="test",
                state="conflict",
            )
        )
        db.commit()
    verdict = mate.get(f"/api/competitions/{competition}/eligibility").json()
    assert verdict["status"] == "unknown" and verdict["rules"][0]["kind"] == "source_conflict"
    assert mate.post(f"/api/applications/{app_id}/accept").status_code == 200
    team_verdict = owner.get(f"/api/teams/{team}").json()["eligibility"]
    assert team_verdict["status"] == "unknown"
    assert "source_conflict" in [r["kind"] for r in team_verdict["rules"]]


def test_an_empty_search_says_whether_past_competitions_match(anon, competition):
    word = f"zq{uuid.uuid4().hex[:6]}"
    with session_factory()() as db:
        c = Competition(
            slug=f"test-{uuid.uuid4().hex[:8]}",
            title=f"Hackathon {word} đã kết thúc",
            data_origin="moderator",
            publication_state="published",
            categories=["technology"],
            registration_deadline_on=date.today() - timedelta(days=40),
            event_ends_on=date.today() - timedelta(days=10),
        )
        db.add(c)
        db.flush()
        refresh_search(db, c, with_embedding=False)
        db.commit()

    empty = anon.get("/api/competitions", params={"q": word}).json()
    assert (empty["total"], empty["inactive_total"]) == (0, 1)  # nothing open, but a past one matches
    assert anon.get("/api/competitions", params={"q": word, "status": "all"}).json()["inactive_total"] is None
    nothing = anon.get("/api/competitions", params={"q": f"zz{uuid.uuid4().hex[:8]}"}).json()
    assert (nothing["total"], nothing["inactive_total"]) == (0, 0)  # nothing like it at all
    found = anon.get("/api/competitions", params={"q": "Khởi nghiệp"}).json()
    assert found["total"] >= 1 and found["inactive_total"] is None  # only computed for an empty result
    assert anon.get("/api/competitions").json()["inactive_total"] is None  # browsing: the page offers status=all


def test_unconfirmed_accounts_send_less_while_every_feature_stays_open(make_user, monkeypatch):
    """With confirmation not required, an unconfirmed account may submit, but fewer times a day than a confirmed one."""
    from conexus.config import get_settings

    monkeypatch.setattr(get_settings(), "rate_limits_enabled", True)
    text = "Cuộc thi sáng tạo dành cho sinh viên, hạn đăng ký 30/12, nộp bài trực tuyến, giải thưởng hấp dẫn. " * 2
    fresh, confirmed = make_user("Chưa xác nhận", verified=False), make_user("Đã xác nhận")
    codes = [fresh.post("/api/submissions", json={"text": text}).status_code for _ in range(6)]
    assert codes == [202] * 5 + [429]
    assert all(confirmed.post("/api/submissions", json={"text": text}).status_code == 202 for _ in range(6))
