from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from conexus.competitions import posters, preview_ocr
from conexus.ingestion import enrich, policy, prospects
from conexus.ingestion.fetch import BlockedByPolicy
from conexus.ingestion.parse import Link, ParsedDocument
from conexus.models import Source

from .test_source_previews import _comp, _png, _queued
from .test_stated import _read, _read_html


def test_draw_and_award_presentation_are_not_entry_requirements():
    ex = _read(
        "Hình thức dự thi: Trực tuyến.\nGiải thưởng: trình bày trực tiếp tại hội thảo năm sau.\n"
        "Các thí sinh bốc thăm ngẫu nhiên để thành lập nhóm, mỗi nhóm gồm từ 03 đến 04 thí sinh."
    )
    assert "team_size" not in ex.fields
    assert ex.fields["participation_mode"].value == "online"
    ex = _read("Mỗi đội thi gồm 4 thành viên.\nVòng chung kết tổ chức trực tiếp.")
    assert ex.fields["team_size"].value == {"min": 4, "max": 4}
    assert ex.fields["participation_mode"].value == "offline"


def test_round_labels_and_explicit_entry_instructions():
    ex = _read(
        "Hình thức: Vòng sơ kết trực tuyến, vòng chung kết trực tiếp tại TP.HCM. "
        "Thí sinh ở xa có thể lựa chọn hình thức dự thi trực tuyến."
    )
    assert ex.rounds[1]["instructions"].startswith("Thí sinh ở xa")
    assert [(r["mode"], r["ends_on"]) for r in ex.rounds] == [("online", None), ("offline", None)]
    assert not _read("Vòng sơ kết trực tuyến, vòng chung kết chưa công bố.").rounds
    final = _read("Đăng ký dự thi trước ngày 29/12/2026\n- Đêm Chung kết diễn ra vào ngày 26/02/2027 tại Hội trường.")
    assert final.rounds[0]["ends_on"] == date(2027, 2, 26)
    assert final.fields["registration_deadline"].value["date"] == "2026-12-29"
    ex = _read("Bước 2: Nộp trọn bộ hồ sơ dự thi gồm 01 video và 01 bài thuyết trình PDF.")
    assert ex.fields["deliverables"].value.startswith("Nộp trọn bộ")
    assert _read("Hình thức tham gia cá nhân\nTheo dõi kết quả.").fields["team_size"].value["max"] == 1
    assert "team_size" not in _read("Hình thức tham gia cá nhân\nCó thể tham gia theo đội.").fields


def test_signup_pair_requires_both_actual_links():
    body = (
        "<p>Đăng ký dự thi trước ngày 29/12/2026</p>"
        '<p>Thí sinh chưa có Đội: <a href="https://forms.gle/a">https://forms.gle/a</a></p>'
        '<p>Thí sinh đã có Đội: <a href="https://forms.gle/b">https://forms.gle/b</a></p>'
    )
    assert len(_read_html(body).fields["entry_forms"].value) == 2
    assert "entry_forms" not in _read_html(body.replace("gle/b", "gle/a")).fields


def test_entry_material_and_rules_are_not_a_registration_form():
    ex = _read_html('<p>Thông tin chi tiết về thể lệ cuộc thi <a href="/rules">TẠI ĐÂY</a></p>')
    assert ex.fields["rules_url"].value.endswith("/rules")
    assert "registration_url" not in ex.fields
    assert "deliverables" in _read("- Đề án dự thi định dạng PPT và bản Demo.").fields
    assert "deliverables" not in _read("Bài dự thi phải thuộc bản quyền thí sinh.").fields


@pytest.mark.parametrize(
    "url",
    [
        "https://127.0.0.1/notice",
        "http://site.org/rules",
        "https://a@site.org/a",
        "https://site.org/a?auth=b",
        "https://forms.gle/a",
        "https://www.facebook.com/event",
        "https://site.org:9999/a",
        "https://[::1]/",
    ],
)
def test_prospects_ignore_unsafe_or_private_destinations(url):
    assert prospects.public_link(url) is None


def test_a_lead_is_not_authorization():
    page = ParsedDocument("https://school.edu/news", None, "", None, "vi")
    page.links = [Link(f"https://org.edu/{i}.pdf", "here", "Official rules") for i in range(12)]
    assert len(prospects.evidence_links(page)) == 5
    with policy.same_origin("school.edu"):
        with pytest.raises(BlockedByPolicy):
            policy.check("https://org.edu/robots.txt")
        with pytest.raises(BlockedByPolicy):
            policy.check("http://school.edu/")


def test_optical_identity_needs_both_name_and_edition():
    c = SimpleNamespace(
        title="Future Robotics League",
        edition_year=2026,
        registration_deadline_on=date(2026, 12, 1),
        organizer_name=None,
    )
    assert preview_ocr.matches(c, "Future Robotics League 2026")
    for text in ("Future Robotics League", "Future Robotics League 2025", "different competition 2026", ""):
        assert not preview_ocr.matches(c, text)


def test_preview_only_when_still_declared_and_permitted(db, monkeypatch):
    monkeypatch.setattr(preview_ocr, "available", lambda: True)
    src = db.scalar(select(Source).where(Source.key == "ybox-cuoc-thi"))
    comp = _comp(db, "https://static.ybox.vn/{key}.jpg", page="https://ybox.vn/post", edition_year=2026)
    comp.title = "Future Robotics League"
    assert {"poster", "team_size", "participation_mode"} <= set(enrich.gaps(comp))
    assert not posters.check_declared_preview(db, comp, comp.image_source_url, None)
    assert posters.check_declared_preview(db, comp, comp.image_source_url, comp.image_url)
    payload = _queued(db, comp).payload
    monkeypatch.setattr(posters, "fetch", lambda url: (200, "image/png", _png(700, 400)))
    monkeypatch.setattr(preview_ocr, "read", lambda data: "Future Robotics League 2025")
    assert "skipped" in posters.render_job(db, payload)
    monkeypatch.setattr(preview_ocr, "read", lambda data: "Future Robotics League 2026")
    src.image_policy = "no_preview"
    assert "skipped" in posters.render_job(db, payload)
    src.image_policy = "none"
    assert posters.render_job(db, payload)["preview"]
    assert comp.image_rights == "source_preview"
    db.rollback()
