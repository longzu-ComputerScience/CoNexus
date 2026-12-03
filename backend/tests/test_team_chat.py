"""Team chat access follows membership, and accepting an old invitation re-checks what may have changed."""

import uuid

from .test_api import competition, make_team  # noqa: F401  (fixture and helper)


def _invite_and_accept(owner, team, person, competition):  # noqa: F811
    person.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    r = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": person.user["id"]}]})
    app_id = r.json()["results"][0]["application_id"]
    return app_id, person.post(f"/api/applications/{app_id}/accept")


def _send(api, team, body, client_id=None):
    return api.post(f"/api/teams/{team}/messages", json={"body": body, "client_id": client_id or str(uuid.uuid4())})


def test_chat_access_and_history_follow_membership(make_user, competition):  # noqa: F811
    owner, mate, outsider = make_user("Trưởng nhóm"), make_user("Thành viên"), make_user("Người ngoài")
    team = make_team(owner, competition)
    other_team = make_team(outsider, competition)
    assert _send(owner, team, "Ghi chú trước khi có thành viên mới").status_code == 201

    _, r = _invite_and_accept(owner, team, mate, competition)
    assert r.status_code == 200
    # Accepting is what grants access; no separate chat invitation. History starts at joining.
    seen = [m["body"] for m in mate.get(f"/api/teams/{team}/messages").json()["messages"]]
    assert "Ghi chú trước khi có thành viên mới" not in seen
    assert any("Thành viên đã tham gia đội" in b for b in seen)

    # Outsiders, including members of another team, cannot read or write by guessing the id.
    assert outsider.get(f"/api/teams/{team}/messages").status_code == 403
    assert _send(outsider, team, "xin chào").status_code == 403
    assert mate.get(f"/api/teams/{other_team}/messages").status_code == 403

    # A retried send with the same client id is stored once.
    cid = str(uuid.uuid4())
    first, again = (
        _send(mate, team, "<script>alert(1)</script>", cid),
        _send(mate, team, "<script>alert(1)</script>", cid),
    )
    assert first.status_code == again.status_code == 201 and first.json()["id"] == again.json()["id"]
    bodies = [m["body"] for m in owner.get(f"/api/teams/{team}/messages").json()["messages"]]
    assert bodies.count("<script>alert(1)</script>") == 1  # stored as text; the UI renders text, never HTML

    # Unread counts what others wrote since the last read.
    state = owner.get(f"/api/teams/{team}/messages").json()
    assert state["unread"] >= 1
    last = state["messages"][-1]["seq"]
    assert owner.post(f"/api/teams/{team}/messages/read", json={"seq": last}).status_code == 204
    assert owner.get(f"/api/teams/{team}/messages").json()["unread"] == 0
    newer = owner.get(f"/api/teams/{team}/messages", params={"after": last}).json()["messages"]
    assert newer == []

    assert _send(mate, team, "   ").status_code == 422
    assert _send(mate, team, "x" * 2001).status_code == 422

    # Leaving revokes access on the next request; the others see that they left.
    assert mate.post(f"/api/teams/{team}/leave").status_code in (200, 204)
    assert mate.get(f"/api/teams/{team}/messages").status_code == 403
    assert any("đã rời đội" in m["body"] for m in owner.get(f"/api/teams/{team}/messages").json()["messages"])


def test_messages_can_be_reported_only_by_those_who_can_read_them(make_user, competition):  # noqa: F811
    owner, mate, outsider = make_user("Owner"), make_user("Mate"), make_user("Outsider")
    team = make_team(owner, competition)
    _invite_and_accept(owner, team, mate, competition)
    msg = _send(owner, team, "Nội dung cần báo cáo").json()
    body = {"target_type": "message", "target_id": msg["id"], "reason": "harassment"}
    assert outsider.post("/api/reports", json=body).status_code == 404
    assert mate.post("/api/reports", json=body).status_code == 201


def test_accepting_an_old_invitation_rechecks_blocks_and_disbanded_teams(make_user, competition):  # noqa: F811
    owner, target = make_user("Owner"), make_user("Target")
    team = make_team(owner, competition)
    target.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    r = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": target.user["id"]}]})
    app_id = r.json()["results"][0]["application_id"]
    # The invitee blocks the leader after the invitation was sent: accepting it must not put them in one team.
    target.post("/api/blocks", json={"user_id": owner.user["id"]})
    assert target.post(f"/api/applications/{app_id}/accept").status_code == 403
    assert all(m["user_id"] != target.user["id"] for m in owner.get(f"/api/teams/{team}").json()["members"])

    owner2, late = make_user("Owner2"), make_user("Late")
    team2 = make_team(owner2, competition)
    late.put(f"/api/competitions/{competition}/interest", json={"status": "seeking_team", "visible_in_pool": True})
    r = owner2.post(f"/api/teams/{team2}/invitations", json={"invites": [{"user_id": late.user["id"]}]})
    app2 = r.json()["results"][0]["application_id"]
    assert owner2.post(f"/api/teams/{team2}/leave").status_code in (200, 204)  # last member: team disbanded
    r = late.post(f"/api/applications/{app2}/accept")
    assert r.status_code == 409 and r.json()["error"]["code"] == "team_disbanded"


def test_join_request_grants_chat_only_once_accepted_and_rejoining_starts_a_new_history(make_user, competition):  # noqa: F811
    owner, mate = make_user("Leader"), make_user("Applicant")
    team = make_team(owner, competition)

    def request_and_accept():
        r = mate.post(f"/api/teams/{team}/join-requests", json={"message": "Cho mình tham gia nhé"})
        assert r.status_code == 201, r.text
        # A pending request is not membership: no access to the room yet.
        assert mate.get(f"/api/teams/{team}/messages").status_code == 403
        app_id = owner.get(f"/api/teams/{team}").json()["pending"][0]["id"]
        assert owner.post(f"/api/applications/{app_id}/accept").status_code == 200

    request_and_accept()
    assert _send(owner, team, "Chào bạn mới").status_code == 201
    assert "Chào bạn mới" in [m["body"] for m in mate.get(f"/api/teams/{team}/messages").json()["messages"]]

    # Removal by the leader revokes access at once.
    assert owner.post(f"/api/teams/{team}/remove-member", json={"user_id": mate.user["id"]}).status_code in (200, 204)
    assert mate.get(f"/api/teams/{team}/messages").status_code == 403
    assert _send(owner, team, "Tin nhắn khi bạn đã rời").status_code == 201

    # Joining again is a new membership: the room is open again, from the new joining time only.
    request_and_accept()
    seen = [m["body"] for m in mate.get(f"/api/teams/{team}/messages").json()["messages"]]
    assert "Tin nhắn khi bạn đã rời" not in seen and "Chào bạn mới" not in seen
    assert any("đã tham gia đội" in b for b in seen)
