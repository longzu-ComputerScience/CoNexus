"""Competition topics: reading them from a page, the roles a topic calls for, and a team's topic and roles over time
(the leader holds a role, roles keep their identity when edited, removals of held roles need confirmation)."""

import uuid
from datetime import date, timedelta

import pytest

from conexus.competitions.service import rebuild_requirements, refresh_search
from conexus.db import session_factory
from conexus.ingestion.topics import read_topics
from conexus.matching.topics import plan_roles, topic_domains
from conexus.models import Competition, TeamApplication, TeamMember

TRACKS = {
    "kind": "tracks",
    "open": False,
    "items": [
        {"key": "y-te", "name": "Y tế", "detail": None},
        {"key": "giao-duc-va-dao-tao", "name": "Giáo dục và Đào tạo", "detail": None},
        {"key": "thuong-mai-dien-tu", "name": "Thương mại điện tử", "detail": None},
    ],
}


def _names(text: str) -> list[str] | None:
    found = read_topics(text)
    return [i["name"] for i in found[0]["items"]] if found else None


@pytest.mark.parametrize(
    "text, names, kind, open_list",
    [
        (
            "2. Lĩnh vực dự thi\n- Nông nghiệp công nghệ cao;\n- Y tế & Chăm sóc sức khỏe;\n- Du lịch – Dịch vụ;\n"
            "3. Thời gian",
            ["Nông nghiệp công nghệ cao", "Y tế & Chăm sóc sức khỏe", "Du lịch – Dịch vụ"],
            "tracks",
            False,
        ),
        (
            "3. COMPETITION THEMES:\n• Theme 1: Renewable Energy (wind, solar)\n• Theme 2: Urban Air Quality\n"
            "• Theme 3: Water Resources\n4. Prizes",
            ["Renewable Energy", "Urban Air Quality", "Water Resources"],
            "tracks",
            False,
        ),
        (
            "Ba tuyến nội dung gợi ý:\n- Quyết định phát động kháng chiến: khám phá ...\n- Hiệu lệnh nổ súng: ...\n",
            ["Quyết định phát động kháng chiến", "Hiệu lệnh nổ súng"],
            "suggested",
            False,
        ),
        (
            "IV. LĨNH VỰC DỰ THI\nGồm mọi lĩnh vực, chia theo nhóm (nhưng không hạn chế): Y tế, Giáo dục, Kinh tế.",
            ["Y tế", "Giáo dục", "Kinh tế"],
            "tracks",
            True,
        ),
        (
            "2. Lĩnh vực dự thi:\n☐ Nhóm Công nghệ số ☐ Nhóm Nông nghiệp ☐ Khác",
            ["Nhóm Công nghệ số", "Nhóm Nông nghiệp"],
            "tracks",
            True,
        ),
        (
            "Hạng mục:\nA. Hội họa\n- kích thước tối đa A2\nB. Thư pháp\nC. Tác phẩm ba chiều\nGiải thưởng",
            ["Hội họa", "Thư pháp", "Tác phẩm ba chiều"],
            "tracks",
            False,
        ),
        # Challenge groups written inline after a lead-in sentence.
        (
            "Các ý tưởng tập trung vào 3 nhóm thách thức: năng lượng tái tạo và giao thông phát thải thấp; chất lượng"
            " không khí đô thị; tài nguyên nước và nông nghiệp thích ứng với biến đổi khí hậu.",
            [
                "năng lượng tái tạo và giao thông phát thải thấp",
                "chất lượng không khí đô thị",
                "tài nguyên nước và nông nghiệp thích ứng với biến đổi khí hậu",
            ],
            "tracks",
            False,
        ),
        # A PDF that split syllables ("Kh ởi") gives the name as written.
        (
            "Lĩnh vực dự thi:\n1. Nhóm Kh ởi nghiệp sáng t ạo\n2. Nhóm Công ngh ệ số\n",
            ["Nhóm Khởi nghiệp sáng tạo", "Nhóm Công nghệ số"],
            "tracks",
            False,
        ),
    ],
)
def test_reads_topic_lists(text, names, kind, open_list):
    found, evidence = read_topics(text)
    assert [i["name"] for i in found["items"]] == names
    assert (found["kind"], found["open"]) == (kind, open_list)
    assert evidence and len({i["key"] for i in found["items"]}) == len(names)


@pytest.mark.parametrize(
    "text",
    [
        # Prizes, audience divisions and exam knowledge are not topics.
        "Cơ cấu giải thưởng theo hạng mục:\n- Giải Nhất\n- Giải Nhì\n- Giải Ba",
        "Đối tượng: hai bảng thi\n- Bảng Sinh viên\n- Bảng Học sinh",
        "Nội dung: Bộ câu hỏi xoay quanh các lĩnh vực kiến thức\n- Kế toán\n- Kiểm toán\n- Thuế",
        # A bulleted sentence that mentions categories; a colon whose label is not the cue.
        "- Người tham gia các hạng mục thông thường phải từ đủ 18 tuổi.\n- Ảnh phù hợp chủ đề.\n- Tối đa 3 ảnh.",
        "- Ban Giám khảo: Gồm chuyên gia từ các lĩnh vực công nghệ, doanh nghiệp, giảng viên và cố vấn.",
        # Commas in running prose are not a list unless a heading names it.
        "Cuộc thi khuyến khích ý tưởng liên ngành, kết hợp nhiều lĩnh vực: công nghệ, môi trường, kinh tế.",
        "Cuộc thi với chủ đề “Traces Remain” tìm kiếm những bộ ảnh có tính liên kết.",
    ],
)
def test_ignores_lists_that_are_not_topics(text):
    assert _names(text) is None


def test_topic_domains_from_names():
    assert topic_domains("Thương mại điện tử & Marketing bền vững") == ["ecommerce"]
    assert topic_domains("Water Resources and Climate-Resilient Agriculture") == ["sustainability", "agriculture"]
    assert topic_domains("Công nghiệp văn hóa & sáng tạo") == ["culture"]  # not manufacturing
    assert topic_domains("Trinh thám, Phá án") == []
    assert topic_domains("Hạng mục bổ trợ – Thiết kế trực quan") == ["visual_art"]
    assert topic_domains("Lan tỏa bản sắc Trung Hoa") == ["culture"]
    assert topic_domains("Năng lực cạnh tranh của doanh nghiệp") == []  # "tranh" here is not a painting


def test_every_domain_name_reads_back_as_that_domain():
    # A CoNexus direction is stored under its domain's name; plans and team roles read the domain from that name.
    from conexus.skills.taxonomy import load_taxonomy

    for d in load_taxonomy().topic_domains:
        assert topic_domains(d.name_vi) == [d.key], d.key


def _competition(team_max=4, categories=("startup",), topics=TRACKS, title="Cuộc thi lĩnh vực", overview=None) -> str:
    with session_factory()() as db:
        c = Competition(
            slug=f"topic-{uuid.uuid4().hex[:8]}",
            title=title,
            overview=overview,
            data_origin="moderator",
            publication_state="published",
            categories=list(categories),
            team_min=1 if team_max == 1 else 2,
            team_max=team_max,
            registration_deadline_on=date.today() + timedelta(days=20),
            cross_university="allowed",
            topics=topics,
        )
        db.add(c)
        db.flush()
        rebuild_requirements(db, c, [])
        refresh_search(db, c, with_embedding=False)
        db.commit()
        return c.slug


def _plan(slug, **kw):
    with session_factory()() as db:
        c = db.query(Competition).filter_by(slug=slug).one()
        return plan_roles(db, c, **kw)


def test_plan_counts_the_leader_and_adds_topic_expertise():
    slug = _competition(team_max=4)
    general = _plan(slug)
    assert [p.role.role_key for p in general.roles] == ["product_manager", "strategist", "finance_lead", "pitcher"]
    assert general.open_seats == 0  # four people, four seats, the leader's among them
    health = _plan(slug, topic="Y tế")
    assert [p.role.key for p in health.roles][:2] == ["product_manager", "topic:health"]
    assert len(health.roles) == 4 and health.roles[1].from_topic and "Y tế" in health.roles[1].why[0]
    # A domain with a carrying role adds that role instead of a specialist seat.
    shop = _plan(slug, topic="Thương mại điện tử", size=5)
    assert [p.role.role_key for p in shop.roles][1] == "marketer"
    assert len(shop.roles) == 5
    # Smaller team: fewer seats, no invented roles.
    assert len(_plan(slug, size=2).roles) == 2


def test_individual_entry_keeps_one_role_whatever_the_topic():
    slug = _competition(team_max=1, categories=("design",))
    plan = _plan(slug, topic="Môi trường")
    assert len(plan.roles) == 1 and plan.roles[0].role.role_key == "graphic_designer"
    assert not plan.roles[0].from_topic


def test_role_plan_endpoint(anon):
    slug = _competition()
    r = anon.get(f"/api/competitions/{slug}/role-plan", params={"topic": "giao-duc-va-dao-tao"})
    assert r.status_code == 200
    body = r.json()
    assert body["topic"] == {"key": "giao-duc-va-dao-tao", "name": "Giáo dục và Đào tạo", "source": "official"}
    assert any(x["key"] == "topic:education" for x in body["roles"])
    custom = anon.get(f"/api/competitions/{slug}/role-plan", params={"custom": "Du lịch cộng đồng"}).json()
    assert custom["topic"]["source"] == "custom" and "tourism" in custom["domains"]
    assert anon.get(f"/api/competitions/{slug}/role-plan", params={"topic": "khong-co"}).status_code == 422
    detail = anon.get(f"/api/competitions/{slug}").json()
    # The page opens on its default topic, never a blank general choice.
    assert detail["topics"]["items"][0]["name"] == "Y tế" and detail["role_plan"]["topic"]["key"] == "y-te"


def test_team_created_with_topic_and_the_leaders_role(make_user):
    owner, mate = make_user("Trưởng nhóm"), make_user("Thành viên")
    slug = _competition(team_max=4)
    r = owner.post(
        "/api/teams",
        json={
            "competition_slug": slug,
            "name": "Đội y tế",
            "max_members": 3,
            "topic_key": "y-te",
            "owner_role": "topic:health",
        },
    )
    assert r.status_code == 201, r.text
    team = r.json()
    assert team["topic"]["source"] == "official"
    assert len(team["roles"]) == 3  # three people, three seats including the leader's
    held = next(x for x in team["roles"] if x["title"].startswith("Chuyên môn"))
    me = next(m for m in team["members"] if m["is_owner"])
    assert me["team_role_id"] == held["id"] and held["filled"] == 1
    cov = owner.get(f"/api/teams/{team['id']}/coverage").json()
    assert cov["owner_role"] == held["id"]
    # Only the owner sets the shared topic; members read it.
    inv = owner.post(f"/api/teams/{team['id']}/invitations", json={"invites": [{"user_id": mate.user["id"]}]})
    assert mate.post(f"/api/applications/{inv.json()['results'][0]['application_id']}/accept").status_code == 200
    assert mate.put(f"/api/teams/{team['id']}/topic", json={"custom": "Khác"}).status_code == 403
    assert mate.get(f"/api/teams/{team['id']}").json()["topic"]["key"] == "y-te"
    # The crown follows whoever leads and the role they hold now, not the role chosen at creation.
    other_role = next(x for x in team["roles"] if x["id"] != held["id"])
    assign = {"user_id": mate.user["id"], "team_role_id": other_role["id"]}
    owner.post(f"/api/teams/{team['id']}/member-role", json=assign)
    assert owner.post(f"/api/teams/{team['id']}/transfer", json={"user_id": mate.user["id"]}).status_code == 200
    assert mate.get(f"/api/teams/{team['id']}/coverage").json()["owner_role"] == other_role["id"]
    mate.post(f"/api/teams/{team['id']}/member-role", json={"user_id": mate.user["id"], "team_role_id": None})
    assert mate.get(f"/api/teams/{team['id']}/coverage").json()["owner_role"] is None
    # A role that is not in the plan is refused rather than ignored.
    other = make_user("Người khác")
    bad = other.post(
        "/api/teams",
        json={"competition_slug": slug, "name": "Đội sai", "max_members": 3, "owner_role": "không-có"},
    )
    assert bad.status_code == 422


def test_editing_roles_keeps_holders_and_asks_before_removing_held_roles(make_user):
    owner, mate, applicant = make_user("Trưởng nhóm"), make_user("Thành viên"), make_user("Ứng viên")
    slug = _competition(team_max=4)
    team = owner.post("/api/teams", json={"competition_slug": slug, "name": "Đội", "max_members": 4}).json()
    tid, roles = team["id"], team["roles"]
    inv = owner.post(
        f"/api/teams/{tid}/invitations", json={"invites": [{"user_id": mate.user["id"], "role_id": roles[0]["id"]}]}
    )
    assert mate.post(f"/api/applications/{inv.json()['results'][0]['application_id']}/accept").status_code == 200
    owner.post(f"/api/teams/{tid}/member-role", json={"user_id": mate.user["id"], "team_role_id": roles[0]["id"]})
    assert applicant.post(f"/api/teams/{tid}/join-requests", json={"message": "xin", "role_id": roles[1]["id"]})
    version = owner.get(f"/api/teams/{tid}").json()["roles_version"]

    def body(rs, **kw):
        return {
            "roles": [
                {
                    "id": x["id"],
                    "title": x["title"],
                    "role_key": x["role_key"],
                    "slots": x["slots"],
                    "skills": [{"skill_id": s["skill_id"], "importance": s["importance"]} for s in x["skills"]],
                }
                for x in rs
            ],
            "version": version,
            **kw,
        }

    # Renaming in place keeps the holder; the old full-replace would have cleared the assignment.
    renamed = [dict(roles[0], title="Quản lý sản phẩm chính"), *roles[1:]]
    r = owner.put(f"/api/teams/{tid}/roles", json=body(renamed))
    assert r.status_code == 200, r.text
    after = r.json()
    holder = next(m for m in after["members"] if m["user_id"] == mate.user["id"])
    assert holder["team_role_id"] == roles[0]["id"] and holder["role_title"] == "Quản lý sản phẩm chính"
    # The same edit again from the old version is a conflict, not an overwrite.
    assert owner.put(f"/api/teams/{tid}/roles", json=body(renamed)).status_code == 409
    version = after["roles_version"]
    # Removing the held role and the applied-for role needs confirmation.
    keep = after["roles"][2:]
    r = owner.put(f"/api/teams/{tid}/roles", json=body(keep))
    assert r.status_code == 409 and r.json()["error"]["code"] == "roles_in_use"
    assert {x["title"] for x in r.json()["error"]["details"]["roles"]} == {"Quản lý sản phẩm chính", roles[1]["title"]}
    # Fewer seats than holders is refused.
    tight = [dict(after["roles"][0], slots=1), *after["roles"][1:]]
    owner.post(f"/api/teams/{tid}/member-role", json={"user_id": owner.user["id"], "team_role_id": roles[0]["id"]})
    version = owner.get(f"/api/teams/{tid}").json()["roles_version"]
    r = owner.put(f"/api/teams/{tid}/roles", json=body(tight))
    assert r.status_code == 422 and r.json()["error"]["code"] == "slots_below_filled"
    r = owner.put(f"/api/teams/{tid}/roles", json=body(keep, confirm_removals=True))
    assert r.status_code == 200
    assert [x["id"] for x in r.json()["roles"]] == [x["id"] for x in keep]
    assert all(m["team_role_id"] is None for m in r.json()["members"])
    with session_factory()() as db:
        app = db.query(TeamApplication).filter_by(team_id=uuid.UUID(tid), status="pending").one()
        assert app.team_role_id is None  # the application stays, without the removed role
        assert db.query(TeamMember).filter_by(team_id=uuid.UUID(tid), role_title=None).count() == 2


def test_new_topic_offers_missing_roles_without_touching_existing_ones(make_user):
    owner = make_user("Trưởng nhóm")
    slug = _competition(team_max=5)
    team = owner.post("/api/teams", json={"competition_slug": slug, "name": "Đội", "max_members": 4}).json()
    tid = team["id"]
    owner.post(
        f"/api/teams/{tid}/member-role", json={"user_id": owner.user["id"], "team_role_id": team["roles"][0]["id"]}
    )
    assert owner.put(f"/api/teams/{tid}/topic", json={"key": "y-te"}).json()["topic"]["name"] == "Y tế"
    preview = owner.get(f"/api/teams/{tid}/role-plan").json()
    assert [m["key"] for m in preview["missing"]] == ["topic:health"]
    r = owner.post(
        f"/api/teams/{tid}/roles/planned", json={"keys": ["topic:health"], "version": preview["roles_version"]}
    )
    assert r.status_code == 200
    after = r.json()
    assert [x["id"] for x in after["roles"][:4]] == [x["id"] for x in team["roles"]]
    assert after["roles"][4]["title"].startswith("Chuyên môn")
    me = next(m for m in after["members"] if m["is_owner"])
    assert me["team_role_id"] == team["roles"][0]["id"]


def test_pages_read_before_the_topic_rule_get_topics_through_the_worker():
    from sqlalchemy import select

    from conexus.ingestion.parse import parse_plain_text
    from conexus.ingestion.pipeline import ingest_parsed
    from conexus.ingestion.reread import reread, stale
    from conexus.ingestion.topics import METHOD
    from conexus.models import AuditEvent, CompetitionChange, FieldValue, Job, Source, SourceDocument

    from .test_team_size import PAGE, PageFetcher

    name = f"tp{uuid.uuid4().hex[:6]}"
    deadline = (date.today() + timedelta(days=30)).strftime("%d/%m/%Y")
    text = PAGE.format(name=name, deadline=deadline) + "Lĩnh vực dự thi:\n- Y tế\n- Giáo dục\n- Du lịch\n"
    with session_factory()() as db:
        src = Source(
            key=f"agg-{name}",
            name=name,
            homepage=f"https://{name}.example.com/",
            domain=f"{name}.example.com",
            source_type="aggregator",
            access_method="manual",
            reliability="aggregator",
            permission="robots_allowed",
        )
        db.add(src)
        db.flush()
        doc = SourceDocument(url=f"https://{name}.example.com/p", source_id=src.id)
        db.add(doc)
        db.flush()
        db.refresh(doc)
        ingest_parsed(db, doc, parse_plain_text(text, doc.url))
        comp = db.get(Competition, doc.competition_id)
        # As the catalog was before the rule: no topics, no mark that the page was read for them.
        for fv in db.scalars(
            select(FieldValue).where(FieldValue.competition_id == comp.id, FieldValue.field_name == "topics")
        ):
            db.delete(fv)
        comp.topics, comp.publication_state = None, "published"
        marks = {k: v for k, v in doc.extraction["read_with"].items() if k != "topics"}
        doc.extraction = {**doc.extraction, "read_with": marks}
        db.commit()
        assert stale(db)[doc.id] == {"topics"}
        out = reread(db, doc.id, {"topics"}, f=PageFetcher(text))
        db.refresh(comp)
        assert [i["name"] for i in comp.topics["items"]] == ["Y tế", "Giáo dục", "Du lịch"]
        fv = db.scalar(
            select(FieldValue).where(FieldValue.competition_id == comp.id, FieldValue.field_name == "topics")
        )
        assert (fv.state, fv.extraction_method, fv.source_document_id) == ("accepted", METHOD, doc.id)
        assert "Lĩnh vực dự thi" in fv.evidence_text
        assert out["changed"]["topics"]["from"] is None
        assert doc.id not in stale(db)  # marked as read for topics, also for pages that list none
        assert db.scalar(
            select(AuditEvent.id).where(AuditEvent.action == "competition.reread", AuditEvent.target_id == str(comp.id))
        )
        for change_id in db.scalars(select(CompetitionChange.id).where(CompetitionChange.competition_id == comp.id)):
            notified = Job.payload["change_ids"].astext.contains(str(change_id))
            assert not db.scalar(select(Job.id).where(Job.kind == "notify.changes", notified))


def test_default_topic_follows_the_viewers_skills_else_the_organizers_order(anon, make_user):
    slug = _competition()
    # No viewer: the organizer's first topic, not claimed as a recommendation; its plan is the page's plan.
    guest = anon.get(f"/api/competitions/{slug}").json()
    assert guest["topic_options"]["default"] == "y-te" and guest["topic_options"]["basis"] == "order"
    assert [o["source"] for o in guest["topic_options"]["options"]] == ["official"] * 3
    assert guest["role_plan"]["topic"]["key"] == "y-te"
    # A viewer whose evidence fits one topic gets that topic first, the rest in the organizer's order.
    shop = make_user("Người bán hàng")
    sid = shop.get("/api/skills?q=e-commerce").json()["items"][0]["id"]
    shop.post("/api/me/skills", json={"skill_id": sid, "self_level": "advanced"})
    mine = shop.get(f"/api/competitions/{slug}").json()
    assert mine["topic_options"]["basis"] == "profile"
    assert [o["key"] for o in mine["topic_options"]["options"]] == ["thuong-mai-dien-tu", "y-te", "giao-duc-va-dao-tao"]
    assert mine["role_plan"]["topic"]["key"] == "thuong-mai-dien-tu"
    # Personalisation off: no profile basis.
    shop.patch("/api/me/profile", json={"personalization_enabled": False})
    assert shop.get(f"/api/competitions/{slug}").json()["topic_options"]["basis"] == "order"
    # An open track is the default when nothing personal decides.
    open_list = {**TRACKS, "open": True, "items": [*TRACKS["items"], {"name": "Open Track", "detail": None}]}
    other = anon.get(f"/api/competitions/{_competition(topics=open_list)}").json()["topic_options"]
    assert (other["default"], other["basis"]) == ("open-track", "open")


def test_competitions_without_a_list_get_directions_only_from_evidence(anon, make_user):
    slug = _competition(topics=None, title="Hackathon Y tế số 2027", overview="Giải pháp cho bệnh viện.")
    body = anon.get(f"/api/competitions/{slug}").json()
    assert body["topic_options"]["options"] == [{"key": "conexus:health", "name": "Y tế", "source": "conexus"}]
    assert body["topic_options"]["basis"] == "competition"
    assert any(r["key"] == "topic:health" for r in body["role_plan"]["roles"])
    plan = anon.get(f"/api/competitions/{slug}/role-plan", params={"topic": "conexus:health"}).json()
    assert plan["topic"] == {"key": "conexus:health", "name": "Y tế", "source": "conexus"}
    assert anon.get(f"/api/competitions/{slug}/role-plan", params={"topic": "conexus:none"}).status_code == 422
    # A team keeps the direction it was created with.
    owner = make_user("Trưởng nhóm")
    r = owner.post(
        "/api/teams", json={"competition_slug": slug, "name": "Đội", "max_members": 3, "topic_key": "conexus:health"}
    )
    assert r.status_code == 201, r.text
    team = r.json()
    assert team["topic"]["source"] == "conexus" and any(x["title"].startswith("Chuyên môn") for x in team["roles"])
    # One passing mention is prose, not a direction; then no topic is offered and the plan follows the rules.
    quiet = _competition(topics=None, title="Cuộc thi ý tưởng", overview="Kết nối cộng đồng sinh viên.")
    body = anon.get(f"/api/competitions/{quiet}").json()
    assert body["topic_options"] == {"options": [], "default": None, "basis": None}
    assert body["role_plan"]["topic"] is None
