"""Recruitment drafts per team or role: facts from coverage, preferences only from the leader, safe saving."""

from conexus.assistant import providers
from conexus.assistant.providers import Turn

from .test_api import competition, make_team  # noqa: F401  (fixture and helper)


def _team_with_role(owner, competition):  # noqa: F811
    team = make_team(owner, competition)
    skill = owner.get("/api/skills?q=pitching").json()["items"][0]
    owner.put(
        f"/api/teams/{team}/roles",
        json={
            "roles": [
                {"title": "Thuyết trình", "slots": 1, "skills": [{"skill_id": skill["id"], "importance": "critical"}]}
            ]
        },
    )
    role = owner.get(f"/api/teams/{team}").json()["roles"][0]
    return team, role


def test_role_draft_uses_engine_gaps_and_only_the_leaders_preferences(make_user, competition, monkeypatch):  # noqa: F811
    monkeypatch.setattr(providers, "build", lambda s, which: None)  # no model: the template path
    owner = make_user("Trưởng nhóm")
    team, role = _team_with_role(owner, competition)
    body = {
        "role_id": role["id"],
        "preferences": [
            {"text": "trình bày được bằng tiếng Anh", "required": False},
            {"text": "có thể họp trực tiếp ở Quận 7", "required": True},
        ],
    }
    r = owner.post(f"/api/teams/{team}/recruitment/draft", json=body)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["target"] == "role" and d["mode"] == "template" and d["base"] is None
    assert "Thuyết trình" in d["draft"]
    assert "Yêu cầu: có thể họp trực tiếp ở Quận 7" in d["draft"]
    assert "Ưu tiên: trình bày được bằng tiếng Anh" in d["draft"]
    assert d["facts"]["skills_wanted"]  # gaps computed by the coverage engine, not typed by the user
    # Nothing is saved by drafting.
    assert owner.get(f"/api/teams/{team}").json()["roles"][0]["notes"] is None

    # Without preferences, the draft carries none (no invented language or place requirements).
    plain = owner.post(f"/api/teams/{team}/recruitment/draft", json={"role_id": role["id"]}).json()["draft"]
    assert "Yêu cầu" not in plain and "Ưu tiên" not in plain and "Quận" not in plain and "tiếng Anh" not in plain


def test_saving_is_for_the_leader_and_refuses_to_overwrite_a_newer_edit(make_user, competition, monkeypatch):  # noqa: F811
    monkeypatch.setattr(providers, "build", lambda s, which: None)
    owner, other = make_user("Owner"), make_user("Other")
    team, role = _team_with_role(owner, competition)
    assert other.post(f"/api/teams/{team}/recruitment/draft", json={}).status_code == 403

    d = owner.post(f"/api/teams/{team}/recruitment/draft", json={"role_id": role["id"]}).json()
    saved = owner.put(
        f"/api/teams/{team}/recruitment", json={"role_id": role["id"], "text": d["draft"], "base": d["base"]}
    )
    assert saved.status_code == 200
    # Role notes survive a later roles edit that sends them back, and show on the team page.
    team_view = owner.get(f"/api/teams/{team}").json()
    assert team_view["roles"][0]["notes"] == d["draft"].strip()

    # A second draft made before that save would now be stale.
    stale = owner.put(f"/api/teams/{team}/recruitment", json={"role_id": role["id"], "text": "Bản cũ", "base": None})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "changed"

    team_draft = owner.post(f"/api/teams/{team}/recruitment/draft", json={}).json()
    assert team_draft["target"] == "team" and "đang tìm" in team_draft["draft"]
    ok = owner.put(f"/api/teams/{team}/recruitment", json={"text": team_draft["draft"], "base": team_draft["base"]})
    assert ok.status_code == 200
    assert owner.get(f"/api/teams/{team}").json()["looking_for"] == team_draft["draft"].strip()


def test_model_rewrites_the_facts_when_configured(make_user, competition, monkeypatch):  # noqa: F811
    seen = {}

    class Fake:
        name, model = "fake", "fake-1"

        def start(self, history):
            return list(history)

        def call(self, system, messages, tools, max_tokens):
            seen["system"], seen["prompt"], seen["tools"] = system, messages[0]["content"], tools
            return Turn("Đội cần một bạn thuyết trình, ưu tiên trình bày bằng tiếng Anh.", [], None, 50, 20)

        def add_results(self, *a):
            raise AssertionError("no tools in text generation")

    monkeypatch.setattr(providers, "build", lambda s, which: Fake() if which == "primary" else None)
    owner = make_user("Owner")
    team, role = _team_with_role(owner, competition)
    body = {"role_id": role["id"], "preferences": [{"text": "trình bày được bằng tiếng Anh"}]}
    d = owner.post(f"/api/teams/{team}/recruitment/draft", json=body).json()
    assert d["mode"] == "llm:fake" and d["usage"] == {"input_tokens": 50, "output_tokens": 20}
    assert seen["tools"] == [] and "Không thêm yêu cầu" in seen["system"]
    assert '"preferred": ["trình bày được bằng tiếng Anh"]' in seen["prompt"]
