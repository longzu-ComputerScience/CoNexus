"""The personal team overview: what each team needs from the viewer, and a query count that does not grow with the
number of teams or applications."""

import uuid
from contextlib import contextmanager
from datetime import date, timedelta

from sqlalchemy import event

from conexus.competitions.service import refresh_search
from conexus.db import get_engine, session_factory
from conexus.models import Competition

from .test_api import make_team


def _competition(**kw) -> str:
    with session_factory()() as db:
        c = Competition(
            slug=f"test-{uuid.uuid4().hex[:8]}",
            title="Cuộc thi kiểm thử",
            data_origin="moderator",
            publication_state="published",
            categories=["startup"],
            team_min=1,
            team_max=4,
            registration_deadline_on=date.today() + timedelta(days=20),
            cross_university="allowed",
            **kw,
        )
        db.add(c)
        db.flush()
        refresh_search(db, c, with_embedding=False)
        db.commit()
        return c.slug


@contextmanager
def counted():
    n = {"q": 0}

    def count(*_a, **_k):
        n["q"] += 1

    event.listen(get_engine(), "before_cursor_execute", count)
    try:
        yield n
    finally:
        event.remove(get_engine(), "before_cursor_execute", count)


def _queries(client, path: str) -> int:
    with counted() as n:
        assert client.get(path).status_code == 200
    return n["q"]


def test_overview_queries_do_not_grow_with_teams(make_user):
    owner = make_user("Trưởng nhóm")
    counts = {}
    made = 0
    for size in (1, 5, 12):
        while made < size:
            team = make_team(owner, _competition(), max_members=4)
            joiner = make_user("Ứng viên")
            joiner.post(f"/api/teams/{team}/join-requests", json={"message": "xin vào"})
            made += 1
        counts[size] = (_queries(owner, "/api/me/teams"), _queries(owner, "/api/me/applications"))
    print("queries by team count", counts)
    assert counts[12][0] == counts[1][0], counts
    assert counts[12][1] == counts[1][1], counts


def test_overview_tells_each_member_what_their_team_needs(make_user):
    owner, mate, applicant = make_user("Trưởng nhóm"), make_user("Thành viên"), make_user("Ứng viên")
    team = make_team(owner, _competition(), max_members=4)
    owner.put(f"/api/teams/{team}/roles", json={"roles": [{"title": "Thiết kế", "slots": 1, "skills": []}]})
    r = owner.post(f"/api/teams/{team}/invitations", json={"invites": [{"user_id": mate.user["id"]}]})
    assert mate.post(f"/api/applications/{r.json()['results'][0]['application_id']}/accept").status_code == 200
    applicant.post(f"/api/teams/{team}/join-requests", json={"message": "xin vào"})
    owner.post(f"/api/teams/{team}/messages", json={"body": "chào", "client_id": str(uuid.uuid4())})
    owner.post(f"/api/teams/{team}/messages", json={"body": "họp tối nay", "client_id": str(uuid.uuid4())})

    mine = owner.get("/api/me/teams").json()["teams"][0]
    theirs = mate.get("/api/me/teams").json()["teams"][0]
    assert mine["is_owner"] and not theirs["is_owner"]
    assert mine["members"] == theirs["members"] == 2
    assert mine["open_roles"] == ["Thiết kế"]
    # Requests to review are the leader's business only; the member's own messages never count as unread.
    assert mine["pending_requests"] == 1 and theirs["pending_requests"] == 0
    assert mine["chat_unread"] == 0
    # The two messages plus the system note that the member joined; the same figure the team page shows.
    assert theirs["chat_unread"] == mate.get(f"/api/teams/{team}").json()["viewer"]["chat_unread"] == 3

    # Closing recruitment hides open roles; a member who leaves no longer sees the team.
    owner.patch(f"/api/teams/{team}", json={"recruitment_open": False})
    assert owner.get("/api/me/teams").json()["teams"][0]["open_roles"] == []
    assert mate.post(f"/api/teams/{team}/leave").status_code in (200, 204)
    assert mate.get("/api/me/teams").json()["teams"] == []


def test_disbanded_team_no_longer_asks_for_decisions(make_user):
    owner, invitee, applicant, other = [make_user(name) for name in ("Chủ đội", "Khách", "Ứng viên", "Bạn khác")]
    team = make_team(owner, _competition(), max_members=4)
    invites = [{"user_id": person.user["id"]} for person in (invitee, other)]
    owner.post(f"/api/teams/{team}/invitations", json={"invites": invites})
    applicant.post(f"/api/teams/{team}/join-requests", json={"message": "xin vào"})

    def inbox(person, key):
        return [a for a in person.get("/api/me/applications").json()[key] if a["team"]["id"] == team]

    assert inbox(invitee, "invitations") and inbox(applicant, "requests") and inbox(owner, "to_review")
    app_id = inbox(other, "invitations")[0]["id"]
    assert other.post(f"/api/applications/{app_id}/decline").status_code == 200
    assert owner.post(f"/api/teams/{team}/leave").status_code == 200
    assert not inbox(invitee, "invitations")
    assert not inbox(applicant, "requests")
    assert not inbox(owner, "to_review")
    assert inbox(other, "invitations")[0]["status"] == "declined"
