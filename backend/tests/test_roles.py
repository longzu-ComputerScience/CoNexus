"""Which roles CoNexus suggests (conexus/competitions/roles.py): from what entrants make, never invented."""

import uuid

import pytest
from sqlalchemy import select

from conexus.competitions import roles
from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.db import session_factory
from conexus.models import Competition, CompetitionRequirement


def _comp(title="Cuộc thi X", **kw) -> Competition:
    return Competition(slug=f"r-{uuid.uuid4().hex[:8]}", title=title, series_key="x", **kw)


def _keys(c) -> list[str]:
    return [s.role_key for s in roles.suggest(c, CATEGORY_LABELS_VI)]


@pytest.mark.parametrize(
    "title, categories, expected",
    [
        ("Cuộc thi nhiếp ảnh Sắc màu", ["communication"], ["photographer"]),
        ("Cuộc thi viết truyện ngắn", ["communication", "social_impact"], ["writer"]),
        ("PHODAR Photo Essay Awards", ["communication"], ["photographer"]),
        ("Cuộc thi thiết kế vi mạch", ["engineering"], ["hardware_engineer"]),
        ("Cuộc thi tài năng âm nhạc", ["communication"], []),
    ],
)
def test_a_contest_of_one_craft_asks_for_that_craft(title, categories, expected):
    assert _keys(_comp(title, categories=categories)) == expected


def test_a_start_up_contest_that_also_wants_a_video_stays_a_start_up_contest():
    keys = _keys(_comp("Cuộc thi khởi nghiệp", categories=["startup"], deliverables="Video giới thiệu dự án 3 phút"))
    assert "product_manager" in keys and "video_maker" not in keys


def test_software_tracks_name_builders_not_only_contest_programmers():
    topics = {"kind": "tracks", "open": False, "items": [
        {"key": "app", "name": "Ứng dụng", "detail": "Website, ứng dụng di động"},
        {"key": "game", "name": "Game", "detail": None},
    ]}  # fmt: skip
    keys = _keys(
        _comp("Cuộc thi sản phẩm công nghệ", categories=["programming"], topics=topics, team_min=1, team_max=6)
    )
    assert {"frontend_engineer", "backend_engineer"} <= set(keys)
    assert "competitive_programmer" not in keys


def test_an_ai_product_needs_builders_beyond_the_model():
    keys = _keys(_comp("Cuộc thi AI Agents", categories=["ai_data"], team_min=2, team_max=5))
    assert {"ml_engineer", "backend_engineer", "product_designer"} <= set(keys)


def test_the_number_of_roles_follows_the_contest():
    assert _keys(_comp(categories=[])) == []  # nothing known: nothing suggested
    assert len(_keys(_comp(categories=["startup"], team_min=1, team_max=1))) == 1
    many = _keys(_comp(categories=["startup", "ai_data", "marketing"]))
    assert len(many) == len(set(many)) == roles.MAX_SUGGESTED


def test_refresh_is_idempotent_and_never_touches_what_the_organizer_asks_for():
    with session_factory()() as db:
        c = _comp("Cuộc thi nhiếp ảnh", categories=["communication"])
        db.add(c)
        db.flush()
        db.add(
            CompetitionRequirement(competition_id=c.id, role_key="marketer", importance="critical", origin="official")
        )
        db.flush()
        assert roles.refresh(db, c) and not roles.refresh(db, c)
        rows = db.scalars(select(CompetitionRequirement).where(CompetitionRequirement.competition_id == c.id)).all()
        assert {(r.role_key, r.origin) for r in rows} == {("marketer", "official"), ("photographer", "inferred")}
        assert all(r.rationale for r in rows if r.origin == "inferred")
