import uuid

import pytest
from sqlalchemy import select

from conexus.models import SkillEvidence


@pytest.mark.parametrize("visibility", ["public", "members"])
def test_evidence_visibility(make_user, anon, visibility):
    owner, other = make_user(), make_user()
    public = f"/api/users/{owner.user['handle']}"
    assert owner.patch("/api/me/profile", json={"visibility": visibility}).status_code == 200
    text = "Python uses a unique cv visibility marker alpha. SQL uses another distinct marker beta."
    assert owner.post("/api/me/skills/extract", json={"text": text, "source": "cv"}).status_code == 200
    viewers = [owner, other, anon] if visibility == "public" else [owner, other]

    for viewer in viewers:
        graph = viewer.get(f"{public}/graph").json()
        assert not graph["skills"]
        assert not viewer.get(public).json()["skills"]
    assert not owner.get("/api/me/graph").json()["skills"]
    mine = owner.get("/api/me/skills").json()
    assert not mine["skills"]
    pending = {item["skill"]["name"]: item["evidence"] for item in mine["pending"]}
    assert set(pending) == {"Python", "SQL"}
    assert mine["pending_suggestions"] == len(pending)
    assert owner.get("/api/me/profile/suggestions").json()["pending_skill_suggestions"] == len(pending)
    python, sql = pending["Python"], pending["SQL"]
    path = f"/api/me/evidence/{python['id']}"
    detail = f"{public}/skills/{python['skill_id']}/evidence"
    assert other.patch(path, json={"status": "confirmed"}).status_code == 404
    for status in ("suggested", "other"):
        assert owner.patch(path, json={"status": status}).status_code == 422
    assert owner.patch(f"/api/me/evidence/{sql['id']}", json={"status": "rejected"}).status_code == 200

    for status in ("hidden", "confirmed", "hidden", "confirmed"):
        assert owner.patch(path, json={"status": status}).status_code == 200
        mine = owner.get("/api/me/skills").json()
        assert not mine["pending"]
        assert [item["evidence"][0]["status"] for item in mine["skills"]] == [status]
        assert len(owner.get("/api/me/graph").json()["skills"]) == 1
        for viewer in viewers:
            for endpoint in (public, f"{public}/graph", detail):
                result = viewer.get(endpoint)
                assert sql["id"] not in result.text
                assert sql["excerpt"] not in result.text
                if status == "hidden":
                    assert python["id"] not in result.text
                    assert python["excerpt"] not in result.text
            response = viewer.get(detail)
            if status == "confirmed":
                assert response.json()["evidence"][0]["excerpt"] == python["excerpt"]
            else:
                assert response.status_code == 404
    if visibility == "members":
        for endpoint in (public, f"{public}/graph", detail):
            assert anon.get(endpoint).status_code == 404


def test_private_confirmation_does_not_restore_a_removed_public_skill(make_user, anon):
    owner = make_user()
    assert owner.patch("/api/me/profile", json={"visibility": "public"}).status_code == 200
    public = f"/api/users/{owner.user['handle']}"
    sid = owner.get("/api/skills?q=python").json()["items"][0]["id"]
    assert owner.post("/api/me/skills", json={"skill_id": sid, "self_level": "advanced"}).status_code == 201
    assert owner.patch(f"/api/me/skills/{sid}", json={"rejected": True}).status_code == 200
    response = owner.post("/api/me/skills/extract", json={"text": "Python was used on a private exercise."})
    assert response.status_code == 200, response.text
    evidence = owner.get("/api/me/skills").json()["pending"][0]["evidence"]
    assert owner.patch(f"/api/me/evidence/{evidence['id']}", json={"status": "hidden"}).status_code == 200

    personal = owner.get("/api/me/skills").json()["skills"]
    assert len(personal) == 1
    assert personal[0]["skill"]["id"] == sid
    assert personal[0]["self_level"] is None
    assert personal[0]["evidence_count"] == 1
    assert not anon.get(public).json()["skills"]
    assert not anon.get(f"{public}/graph").json()["skills"]


def test_private_self_report_without_a_level_does_not_create_a_public_claim(make_user, anon):
    owner = make_user()
    assert owner.patch("/api/me/profile", json={"visibility": "public"}).status_code == 200
    public = f"/api/users/{owner.user['handle']}"
    sid = owner.get("/api/skills?q=python").json()["items"][0]["id"]
    assert owner.post("/api/me/skills", json={"skill_id": sid}).status_code == 201
    evidence = owner.get("/api/me/skills").json()["skills"][0]["evidence"][0]
    assert owner.patch(f"/api/me/evidence/{evidence['id']}", json={"status": "hidden"}).status_code == 200
    assert owner.post("/api/me/skills", json={"skill_id": sid}).status_code == 201
    assert owner.get("/api/me/skills").json()["skills"][0]["evidence"][0]["status"] == "hidden"
    assert not anon.get(public).json()["skills"]
    assert anon.get(f"{public}/skills/{sid}/evidence").status_code == 404


@pytest.mark.parametrize("hidden", [False, True])
def test_readding_removed_self_report_without_a_level(make_user, anon, hidden):
    owner = make_user()
    assert owner.patch("/api/me/profile", json={"visibility": "public"}).status_code == 200
    public = f"/api/users/{owner.user['handle']}"
    sid = owner.get("/api/skills?q=python").json()["items"][0]["id"]
    stance = f"/api/me/skills/{sid}"
    public_evidence = f"{public}/skills/{sid}/evidence"
    assert owner.post("/api/me/skills", json={"skill_id": sid}).status_code == 201
    original = owner.get("/api/me/skills").json()["skills"][0]["evidence"][0]
    assert owner.patch(stance, json={"rejected": True, "hidden": hidden}).status_code == 200
    assert not owner.get("/api/me/skills").json()["skills"]
    assert not owner.get("/api/me/graph").json()["skills"]
    assert not anon.get(public).json()["skills"]
    assert not anon.get(f"{public}/graph").json()["skills"]
    assert anon.get(public_evidence).status_code == 404

    for _ in range(2):
        assert owner.post("/api/me/skills", json={"skill_id": sid}).status_code == 201
        (skill,) = owner.get("/api/me/skills").json()["skills"]
        assert skill["skill"]["id"] == sid
        assert skill["self_level"] == "unspecified"
        assert skill["hidden"] is hidden
        assert skill["evidence_count"] == 1
        (evidence,) = skill["evidence"]
        assert evidence["id"] == original["id"]
        assert evidence["source_type"] == "self_reported"
        assert evidence["status"] == "confirmed"
        assert [item["skill"]["id"] for item in owner.get("/api/me/graph").json()["skills"]] == [sid]
        for endpoint in (public, f"{public}/graph"):
            assert [item["skill"]["id"] for item in anon.get(endpoint).json()["skills"]] == ([] if hidden else [sid])
        response = anon.get(public_evidence)
        if hidden:
            assert response.status_code == 404
        else:
            assert [item["id"] for item in response.json()["evidence"]] == [original["id"]]


def test_readding_self_report_preserves_other_evidence(make_user, anon, db):
    owner, other = make_user(), make_user()
    assert owner.patch("/api/me/profile", json={"visibility": "public"}).status_code == 200
    sid = owner.get("/api/skills?q=python").json()["items"][0]["id"]
    body = {"skill_id": sid}
    for client in (owner, other):
        assert client.post("/api/me/skills", json=body).status_code == 201
        assert client.patch(f"/api/me/skills/{sid}", json={"rejected": True}).status_code == 200

    owner_id, other_id = uuid.UUID(owner.user["id"]), uuid.UUID(other.user["id"])
    expected = {
        "cv": "rejected",
        "project_description": "rejected",
        "github_code": "rejected",
        "github_manifest": "hidden",
        "portfolio": "suggested",
    }
    rows = {
        source: SkillEvidence(
            user_id=owner_id,
            skill_id=sid,
            source_type=source,
            locator=f"test:{source}",
            strength="mentioned",
            status=status,
            extraction_method="test",
        )
        for source, status in expected.items()
    }
    db.add_all(rows.values())
    db.commit()
    evidence_ids = {source: str(row.id) for source, row in rows.items()}
    assert other.patch(f"/api/me/evidence/{evidence_ids['portfolio']}", json={"status": "confirmed"}).status_code == 404
    assert anon.post("/api/me/skills", json=body).status_code == 401
    assert owner.post("/api/me/skills", json=body).status_code == 201

    db.expire_all()
    assert {source: row.status for source, row in rows.items()} == expected
    (other_evidence,) = db.scalars(select(SkillEvidence).where(SkillEvidence.user_id == other_id))
    assert other_evidence.status == "rejected"
    mine = owner.get("/api/me/skills").json()
    assert [item["evidence"]["id"] for item in mine["pending"]] == [evidence_ids["portfolio"]]
    assert {item["source_type"] for item in mine["skills"][0]["evidence"]} == {"self_reported", "github_manifest"}
    public = f"/api/users/{owner.user['handle']}"
    evidence = anon.get(f"{public}/skills/{sid}/evidence").json()["evidence"]
    assert [(item["source_type"], item["status"]) for item in evidence] == [("self_reported", "confirmed")]


def test_mixed_skill_counts_and_project_edges_follow_evidence_visibility(make_user, anon):
    owner = make_user()
    assert owner.patch("/api/me/profile", json={"visibility": "public"}).status_code == 200
    for title in ("Public Evidence", "Private Evidence", "Pending Evidence"):
        response = owner.post("/api/me/projects", json={"title": title, "description": "Used Python to process data."})
        assert response.status_code == 201, response.text
    pending = owner.get("/api/me/skills").json()["pending"]
    assert len(pending) == 3
    evidence = {row["evidence"]["project_id"]: row["evidence"] for row in pending}
    projects = owner.get("/api/me/projects").json()["projects"]
    for project in projects:
        status = {"Public Evidence": "confirmed", "Private Evidence": "hidden"}.get(project["title"])
        if status:
            assert (
                owner.patch(f"/api/me/evidence/{evidence[project['id']]['id']}", json={"status": status}).status_code
                == 200
            )

    sid = pending[0]["skill"]["id"]
    assert owner.post("/api/me/skills", json={"skill_id": sid, "self_level": "advanced"}).status_code == 201
    figma = owner.get("/api/skills?q=figma").json()["items"][0]["id"]
    assert owner.patch(f"/api/me/skills/{figma}", json={"self_level": "beginner"}).status_code == 200

    public = f"/api/users/{owner.user['handle']}"
    for graph, visible_titles in (
        (owner.get("/api/me/graph").json(), {"Public Evidence", "Private Evidence"}),
        (anon.get(f"{public}/graph").json(), {"Public Evidence"}),
    ):
        skills = {entry["skill"]["id"]: entry for entry in graph["skills"]}
        assert skills[sid]["evidence_count"] == len(visible_titles) + 1
        assert skills[sid]["project_count"] == len(visible_titles)
        assert skills[sid]["support"] == "mentioned"
        assert skills[figma]["evidence_count"] == 0
        assert skills[figma]["support"] == "self_reported"
        projects_by_node = {node["id"]: node["label"] for node in graph["nodes"] if node["type"] == "project"}
        uses = [edge for edge in graph["edges"] if edge["type"] == "uses"]
        assert {projects_by_node[edge["source"]] for edge in uses} == visible_titles
        assert all(edge["evidence_count"] == 1 and edge["target"] == f"s:{sid}" for edge in uses)
        assert any(edge["type"] == "claims" and edge["target"] == f"s:{sid}" for edge in graph["edges"])
