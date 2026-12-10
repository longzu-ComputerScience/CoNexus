"""A team's eligibility and its open roles, through the API and from the data that decides them: who is in the team,
what their profiles say, the competition's limits and rules as a moderator edits them, and which roles members were
assigned. Every surface that lists a team (its page, the competition's list, recommendations) must agree."""

import uuid
from datetime import date, timedelta

from conexus.competitions.service import refresh_search
from conexus.db import session_factory
from conexus.models import Competition, EligibilityRule, FieldValue, Institution

from .test_api import make_team
from .test_my_teams import _queries


def _competition(**kw) -> tuple[str, uuid.UUID]:
    fields = {"team_min": 2, "team_max": 3, "cross_university": "allowed", **kw}
    with session_factory()() as db:
        c = Competition(
            slug=f"test-{uuid.uuid4().hex[:8]}",
            title="Cuộc thi kiểm thử đội",
            data_origin="moderator",
            publication_state="published",
            categories=["startup"],
            registration_deadline_on=date.today() + timedelta(days=20),
            **fields,
        )
        db.add(c)
        db.flush()
        db.add(EligibilityRule(competition_id=c.id, kind="study_year_range", params={"min": 1, "max": 4}))
        refresh_search(db, c, with_embedding=False)
        db.commit()
        return c.slug, c.id


def _institution(name: str) -> str:
    with session_factory()() as db:
        inst = Institution(name=f"{name} {uuid.uuid4().hex[:6]}")
        db.add(inst)
        db.commit()
        return str(inst.id)


def _invite(owner, user, slug, team, role_id=None):
    user.put(f"/api/competitions/{slug}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    invite = {"user_id": user.user["id"], **({"role_id": role_id} if role_id else {})}
    res = owner.post(f"/api/teams/{team}/invitations", json={"invites": [invite]}).json()
    return res["results"][0]["application_id"]


def _verdict(api, team) -> dict:
    return api.get(f"/api/teams/{team}").json()["eligibility"]


def _rule(v: dict, kind: str) -> dict:
    return next(r for r in v["rules"] if r["kind"] == kind)


def test_the_team_verdict_follows_members_profiles_and_moderator_edits(make_user):
    slug, comp_id = _competition()
    owner, mate = make_user("Trưởng nhóm"), make_user("Thành viên")
    owner.patch("/api/me/profile", json={"study_year": 2})
    team = make_team(owner, slug)

    # Alone, below the competition's minimum: not a failure and not missing information, but seats to fill.
    v = _verdict(owner, team)
    assert v["status"] == "unknown"
    size = _rule(v, "team_size")
    assert size["status"] == "unknown" and size["gap"] == "team" and size["message"].startswith("Cần thêm 1 người")
    assert _rule(v, "member")["status"] == "met"

    # A member without a study year joins (unknown is not a refusal); the team says one member is still open,
    # and only that member is told it is them and what to add.
    assert mate.post(f"/api/applications/{_invite(owner, mate, slug, team)}/accept").status_code == 200
    v = _verdict(owner, team)
    assert _rule(v, "team_size")["status"] == "met"
    member = _rule(v, "member")
    assert member["status"] == "unknown" and member["message"] == "1 thành viên chưa đủ thông tin để kết luận."
    assert v["status"] == "unknown" and v["you"] == {"status": "eligible", "profile_missing": []}
    assert _verdict(mate, team)["you"] == {"status": "unknown", "profile_missing": ["study_year_range"]}

    # The member completes their profile: the whole team is eligible.
    mate.patch("/api/me/profile", json={"study_year": 3})
    v = _verdict(owner, team)
    assert v["status"] == "eligible" and _rule(v, "member")["status"] == "met"

    # A profile change that breaks a condition makes the team ineligible, counted without naming the member.
    mate.patch("/api/me/profile", json={"study_year": 6})
    v = _verdict(owner, team)
    assert (
        v["status"] == "ineligible"
        and _rule(v, "member")["message"] == "1 thành viên không đáp ứng điều kiện tham gia."
    )

    # A moderator lowers the official limit below the team's size: the team is over it.
    mate.patch("/api/me/profile", json={"study_year": 3})
    mod = make_user("Kiểm duyệt", role="moderator")
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"team_size": {"min": 1, "max": 1}}).status_code == 200
    v = _verdict(owner, team)
    assert v["status"] == "ineligible" and _rule(v, "team_size")["status"] == "not_met"

    # When the sources disagree about who may enter, members are not judged on rules that may be wrong.
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"team_size": {"min": 2, "max": 3}}).status_code == 200
    with session_factory()() as db:
        db.add(
            FieldValue(
                competition_id=comp_id,
                field_name="target_participants",
                value="Sinh viên năm 5",
                extraction_method="test",
                state="conflict",
            )
        )
        db.commit()
    v = _verdict(owner, team)
    kinds = [r["kind"] for r in v["rules"]]
    assert v["status"] == "unknown" and "source_conflict" in kinds and "member" not in kinds


def test_a_team_size_written_only_in_words_is_quoted_not_called_unstated(make_user):
    slug, comp_id = _competition(team_min=None, team_max=None)
    owner = make_user("Trưởng nhóm")
    team = make_team(owner, slug)
    assert _rule(_verdict(owner, team), "team_size")["message"] == "Thể lệ chưa nêu rõ quy mô đội."
    with session_factory()() as db:
        db.add(
            EligibilityRule(competition_id=comp_id, kind="other", params={"scope": "team"}, raw_text="Lập đội 3 người")
        )
        db.commit()
    size = _rule(_verdict(owner, team), "team_size")
    assert size["status"] == "unknown" and size["raw_text"] == "Lập đội 3 người"
    assert "Lập đội 3 người" in size["message"]


def test_same_institution_only_is_enforced_when_joining_as_team_composer_does(make_user):
    slug, _ = _competition(cross_university="same_institution_only", team_max=4)
    school, other = _institution("Trường A"), _institution("Trường B")
    owner, same, outsider, undeclared = (
        make_user(n) for n in ("Trưởng nhóm", "Cùng trường", "Khác trường", "Chưa khai")
    )
    for api, inst in ((owner, school), (same, school), (outsider, other)):
        api.patch("/api/me/profile", json={"institution_id": inst, "study_year": 2})
    undeclared.patch("/api/me/profile", json={"study_year": 2})
    team = make_team(owner, slug, max_members=4)

    r = outsider.post(f"/api/applications/{_invite(owner, outsider, slug, team)}/accept")
    assert r.status_code == 422 and r.json()["error"]["code"] == "other_institution"
    r = outsider.post(f"/api/teams/{team}/join-requests", json={})
    assert r.status_code == 422 and r.json()["error"]["code"] == "other_institution"

    assert same.post(f"/api/applications/{_invite(owner, same, slug, team)}/accept").status_code == 200
    assert _rule(_verdict(owner, team), "cross_university")["status"] == "met"
    # An undeclared school is not refused; the verdict keeps it open instead.
    assert undeclared.post(f"/api/applications/{_invite(owner, undeclared, slug, team)}/accept").status_code == 200
    assert _rule(_verdict(owner, team), "cross_university")["status"] == "unknown"


def test_lists_and_recommendations_offer_only_roles_with_a_seat_left(make_user):
    slug, _ = _competition(team_max=4)
    owner, mate, seeker = make_user("Trưởng nhóm"), make_user("Thuyết trình"), make_user("Người tìm đội")
    team = make_team(owner, slug, max_members=4)
    skills = {name: owner.get(f"/api/skills?q={name}").json()["items"][0]["id"] for name in ("thuyết trình", "python")}
    roles = [
        {
            "title": "Thuyết trình",
            "slots": 1,
            "skills": [{"skill_id": skills["thuyết trình"], "importance": "critical"}],
        },
        {"title": "Lập trình", "slots": 2, "skills": [{"skill_id": skills["python"], "importance": "critical"}]},
    ]
    assert owner.put(f"/api/teams/{team}/roles", json={"roles": roles}).status_code == 200
    speaking = next(r["id"] for r in owner.get(f"/api/teams/{team}").json()["roles"] if r["title"] == "Thuyết trình")
    assert mate.post(f"/api/applications/{_invite(owner, mate, slug, team, speaking)}/accept").status_code == 200

    listed = next(t for t in seeker.get(f"/api/competitions/{slug}/teams").json()["teams"] if t["id"] == team)
    assert listed["recruitment_open"] and listed["open_roles"] == [{"title": "Lập trình", "open": 2}]
    mine = next(t for t in owner.get("/api/me/teams").json()["teams"] if t["id"] == team)
    assert mine["open_roles"] == ["Lập trình"]

    # The seeker is a strong speaker, but that role is taken: the recommendation offers the open one.
    seeker.post("/api/me/skills", json={"skill_id": skills["thuyết trình"], "self_level": 5})
    seeker.put(f"/api/competitions/{slug}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    recs = seeker.get(f"/api/competitions/{slug}/recommended-teams").json()["items"]
    assert [r["role"] for r in recs if r["team"]["id"] == team] == ["Lập trình"]

    # Closed recruitment: still listed, not as recruiting, and with no roles offered.
    assert owner.patch(f"/api/teams/{team}", json={"recruitment_open": False}).status_code == 200
    listed = next(t for t in seeker.get(f"/api/competitions/{slug}/teams").json()["teams"] if t["id"] == team)
    assert not listed["recruitment_open"] and listed["open_roles"] == []


def test_the_competition_team_list_does_not_query_per_team(make_user, anon):
    slug, _ = _competition(team_max=4)
    path = f"/api/competitions/{slug}/teams"
    make_team(make_user("Đội đầu"), slug)
    one = _queries(anon, path)
    for i in range(5):
        make_team(make_user(f"Đội {i}"), slug)
    assert len(anon.get(path).json()["teams"]) == 6
    assert _queries(anon, path) == one


def test_recruiting_counts_match_the_teams_a_visitor_can_open(make_user, anon):
    """Discover's "n đội đang tuyển", the recruiting filter, the seeker's own list and the competition's team list
    count the same teams: a members-only team is in none of them."""
    slug, _ = _competition(team_max=4)
    hidden = make_user("Đội kín")
    r = hidden.post(
        "/api/teams", json={"competition_slug": slug, "name": "Đội kín", "max_members": 3, "visibility": "members"}
    )
    assert r.status_code == 201
    seeker = make_user("Người tìm đội")
    seeker.put(f"/api/competitions/{slug}/interest", json={"status": "seeking_team", "visible_in_pool": True})

    def counted() -> tuple[int, int, bool, int]:
        listed = anon.get(f"/api/competitions/{slug}/teams").json()["teams"]
        card = next(
            i for i in anon.get("/api/competitions?status=all&page_size=50").json()["items"] if i["slug"] == slug
        )
        filtered = slug in {
            i["slug"] for i in anon.get("/api/competitions?recruiting=true&page_size=50").json()["items"]
        }
        mine = next(i for i in seeker.get("/api/me/interests").json()["items"] if i["slug"] == slug)
        assert card["teams_recruiting"] == mine["teams_recruiting"]
        return len([t for t in listed if t["recruitment_open"]]), card["teams_recruiting"], filtered, mine["pool_size"]

    assert counted() == (0, 0, False, 1)
    make_team(make_user("Đội mở"), slug)
    assert counted() == (1, 1, True, 1)


def test_unassigning_a_role_frees_its_seat_and_its_title(make_user):
    slug, _ = _competition(team_max=4)
    owner, mate = make_user("Trưởng nhóm"), make_user("Thành viên")
    team = make_team(owner, slug, max_members=4)
    skill = owner.get("/api/skills?q=python").json()["items"][0]["id"]
    roles = [{"title": "Lập trình", "slots": 1, "skills": [{"skill_id": skill, "importance": "critical"}]}]
    owner.put(f"/api/teams/{team}/roles", json={"roles": roles})
    role = owner.get(f"/api/teams/{team}").json()["roles"][0]["id"]
    assert mate.post(f"/api/applications/{_invite(owner, mate, slug, team, role)}/accept").status_code == 200
    # The owner can hold a role too.
    assert (
        owner.post(
            f"/api/teams/{team}/member-role", json={"user_id": owner.user["id"], "team_role_id": role}
        ).status_code
        == 200
    )

    owner.post(f"/api/teams/{team}/member-role", json={"user_id": mate.user["id"], "team_role_id": None})
    view = owner.get(f"/api/teams/{team}").json()
    member = next(m for m in view["members"] if m["user_id"] == mate.user["id"])
    assert member["team_role_id"] is None and member["role_title"] is None
    assert view["roles"][0]["filled"] == 1
