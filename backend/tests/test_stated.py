"""Facts read from a listing's own layout (conexus/ingestion/stated.py) and how they reach pages already read."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from conexus.competitions.status import compute_status, status_of, status_sql
from conexus.db import session_factory
from conexus.ingestion import stated
from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import parse, parse_plain_text
from conexus.ingestion.reconcile import record_human_value
from conexus.ingestion.reread import refresh_titles, reread, stale
from conexus.models import Competition, CompetitionChange

from .test_team_size import _legacy_catalog

TODAY = date(2026, 12, 17)


def _read(text: str):
    return extract_all(parse_plain_text(text, "https://t.example.com/p"), reference=TODAY, institutions=[])


def _read_html(body: str, title: str = "Cuộc thi ảnh"):
    page = f"<html><head><title>{title}</title></head><body>{body}</body></html>".encode()
    url = "https://t.example.com/p"
    doc = parse(FetchResult(url, url, 200, "text/html; charset=utf-8", page))
    return extract_all(doc, reference=TODAY, institutions=[])


@pytest.mark.parametrize(
    "text, first, lines",
    [
        (
            "2. Prizes\n- Overall Winner: €2,000.\n- Category Winners: €1,000 each.\n3. Rules",
            "Overall Winner: €2,000.",
            2,
        ),
        ("Cơ cấu giải thưởng\n- Giải Vàng: Máy tính bảng vẽ.\n- Giải Bạc: Bảng vẽ.\nLiên hệ", "Giải Vàng: Máy tính", 2),
        ("- Giải thưởng: 5.000 RMB cho tác phẩm xuất sắc nhất", "5.000 RMB", 1),
    ],
)
def test_prizes_in_other_currencies_and_in_lists(text, first, lines):
    value = stated.prize(text, None)[0]
    assert value.startswith(first) and len(value.splitlines()) == lines


def test_a_prize_heading_without_anything_to_win_states_no_prize():
    assert stated.prize("Giải thưởng\n- Sẽ cập nhật sau\n- Theo dõi trang để biết thêm", None) is None
    headline = stated.prize("Nội dung", "[Toàn Cầu] Cơ Hội Nhận €2.000 Từ Cuộc Thi Nhiếp Ảnh")
    assert headline[0] == "Tiêu đề nguồn nêu: €2.000"  # says where it comes from


def test_here_links_are_the_sign_up_when_their_own_sentence_says_so():
    here = '<p>{} <a href="{}">TẠI ĐÂY</a></p>'
    both = here.format("Thông tin chi tiết và đăng ký", "https://org.example.com/the-le") + here.format(
        "Đăng ký tham dự", "https://org.example.com/vao-thi"
    )
    assert _read_html(both).fields["registration_url"].value == "https://org.example.com/vao-thi"
    for text, url in [
        ("Xem bài viết", "https://org.example.com/bai"),
        ("Đăng ký tham dự", "https://www.facebook.com/page/posts/1"),
        ("Đăng ký mua vé tham dự", "https://org.example.com/ve"),
        ("Đăng ký tham dự", "https://drive.google.com/drive/folders/abc"),
    ]:
        assert "registration_url" not in _read_html(here.format(text, url)).fields, text


def test_rounds_with_dates_on_a_line_below_the_name():
    ex = _read(
        "Cuộc thi A\n1. Vòng 1: Khởi động\n- Thời gian: 01/12/2026 - 17/12/2026\n- Hình thức: Online\n"
        "2. Vòng 2: Bứt phá\n- Thời gian: 26/12/2026\n- Địa điểm: Hội trường A\n"
    )
    assert [(r["name"], r["starts_on"], r["ends_on"], r["mode"]) for r in ex.rounds] == [
        ("Vòng 1: Khởi động", date(2026, 12, 1), date(2026, 12, 17), "online"),
        ("Vòng 2: Bứt phá", date(2026, 12, 26), date(2026, 12, 26), "unknown"),
    ]
    assert ex.rounds[1]["location"] == "Hội trường A"


def test_rounds_without_dates_stay_undated_and_one_mention_is_not_a_schedule():
    ex = _read(
        "Cuộc thi A\n- Vòng sơ loại (Online): thí sinh gửi video dự thi.\n- Vòng chung kết (Offline): biểu diễn.\n"
    )
    assert [(r["ends_on"], r["mode"]) for r in ex.rounds] == [(None, "online"), (None, "offline")]
    assert _read("Cuộc thi A\n- Vòng chung kết (Offline): biểu diễn trên sân khấu.\n").rounds == []


def test_a_range_in_the_round_name_is_one_round_in_one_year():
    (r,) = _read("Cuộc thi A\nVòng 1 (28/08 - 29/09/2026): Nộp bài\n").rounds
    assert (r["name"], r["starts_on"], r["ends_on"]) == ("Vòng 1", date(2026, 8, 28), date(2026, 9, 29))


@pytest.mark.parametrize(
    "text, size",
    [
        ("Thí sinh dự thi theo hình thức cá nhân hoặc nhóm, tối đa 30 thành viên.", {"min": 1, "max": 30}),
        ("- Hình thức tham dự: Cá nhân hoặc nhóm", {"min": 1, "max": None}),
        ("- Hình thức tham dự: Cá nhân", {"min": 1, "max": 1}),
        ("- Có thể đăng ký cá nhân hoặc theo nhóm.", {"min": 1, "max": None}),
        ("A maximum of 3 submissions is allowed per artist or group.", {"min": 1, "max": None}),
        ("- Đối tượng dự thi: Cá nhân.", {"min": 1, "max": 1}),
        ("Each author can participate with only one collection.", {"min": 1, "max": None}),
    ],
)
def test_individual_or_group_is_never_read_as_individual_only(text, size):
    assert _read(f"Cuộc thi A\n{text}").fields["team_size"].value == size


def test_dates_in_brackets_after_a_round_name_are_its_dates():
    rows = _read("Cuộc thi A\nVòng 1 (28/08 - 29/09/2026): Prima\nVòng 2 (10/10/2026): Finale\n").rounds
    assert [(r["name"], r["ends_on"]) for r in rows] == [
        ("Vòng 1: Prima", date(2026, 9, 29)),
        ("Vòng 2: Finale", date(2026, 10, 10)),
    ]


def test_building_a_plan_does_not_make_an_engineering_contest():
    text = "Cuộc thi ý tưởng\n" + "Xây dựng kế hoạch, xây dựng đội nhóm, thư điện tử, nguồn năng lượng tích cực.\n" * 3
    read = _read(text).fields.get("categories")
    assert read is None or "engineering" not in read.value


def test_institution_names_and_fine_print_do_not_set_the_kind_of_competition():
    club = "Cuộc thi tiếng Anh\nCLB thuộc Học viện Tài chính tổ chức. Học viện Tài chính mời bạn. Học viện Tài chính."
    assert "finance" not in (_read(club).fields["categories"].value)
    print_ = "Cuộc thi kể chuyện\n" + "Không được tạo toàn bộ tác phẩm bằng AI.\nĐồng ý xử lý dữ liệu cá nhân.\n" * 3
    assert "categories" not in _read(print_).fields or "ai_data" not in _read(print_).fields["categories"].value


def test_organizer_from_the_headline_stops_at_the_first_event():
    read = stated.organizer_in_headline
    assert read("[Toàn Quốc] Cuộc Thi Ảnh X Do Canon Việt Nam Tổ Chức 2026 (Miễn Phí Tham Dự)") == "Canon Việt Nam"
    assert read("Cuộc Thi Viết Do Nhã Nam Tổ Chức 2026 Biểu Diễn Do Lớp Quản Lý Văn Hóa Tổ Chức 2026") == "Nhã Nam"
    assert read("Cuộc Thi Viết Tự Do 2026") is None


def test_an_undated_edition_from_years_ago_has_ended():
    none = dict(lifecycle_flag="active", opens_on=None, deadline_on=None, deadline_time=None, event_ends_on=None)
    assert compute_status(**none, edition_year=date.today().year - 8) == "ended"
    assert compute_status(**none, edition_year=date.today().year) == "unknown"
    assert compute_status(**none) == "unknown"
    with session_factory()() as db:
        comp = Competition(
            slug=f"old-{uuid.uuid4().hex[:8]}", title="Ảnh Tết 2018", series_key="anh tet", edition_year=2018
        )
        db.add(comp)
        db.flush()
        assert status_of(comp) == db.scalar(select(status_sql()).where(Competition.id == comp.id)) == "ended"


def _unread(db, doc, *names):
    marks = {k: v for k, v in doc.extraction["read_with"].items() if k not in names}
    doc.extraction = {**doc.extraction, "read_with": marks}
    db.commit()


def test_reread_fills_rounds_once_and_leaves_edited_ones():
    with session_factory()() as db:
        comp, doc, page = _legacy_catalog(db, f"rd{uuid.uuid4().hex[:6]}")
        first = date.today() + timedelta(days=40)
        # PageFetcher already closes the document. Parsers can discard text after </html>.
        timeline = f"<p>Vòng 1: Khởi động</p><p>- Thời gian: {first:%d/%m/%Y}</p>".encode()
        page.body = page.body.replace(b"</body>", timeline + b"</body>", 1)
        _unread(db, doc, "rounds")
        assert "rounds" in stale(db)[doc.id]
        assert reread(db, doc.id, {"rounds"}, f=page)["changed"]["rounds"]
        db.refresh(comp)
        assert [(r.name, r.ends_on) for r in comp.rounds] == [("Vòng 1: Khởi động", first)]
        assert "rounds" not in stale(db).get(doc.id, set())
        assert reread(db, doc.id, {"rounds"}, f=page)["changed"] == {}
        comp.rounds_edited, comp.rounds[0].name = True, "Vòng do BTC nhập"
        db.commit()
        assert reread(db, doc.id, {"rounds"}, f=page)["changed"] == {}
        db.refresh(comp)
        assert comp.rounds[0].name == "Vòng do BTC nhập"


def test_a_corrected_rule_is_not_news_even_when_the_page_bytes_moved():
    with session_factory()() as db:
        comp, doc, page = _legacy_catalog(db, f"nw{uuid.uuid4().hex[:6]}")
        page.body += b"\n<!-- visit 2 -->"
        out = reread(db, doc.id, {"team_size"}, f=page)
        assert not out["unchanged"] and out["changed"]["team_size"]
        changes = db.scalars(select(CompetitionChange).where(CompetitionChange.competition_id == comp.id)).all()
        assert changes and not any(c.is_significant for c in changes)


def test_titles_lose_announcement_wording_unless_a_person_wrote_them():
    with session_factory()() as db:
        comp, _, _ = _legacy_catalog(db, f"tt{uuid.uuid4().hex[:6]}")
        other, _, _ = _legacy_catalog(db, f"tu{uuid.uuid4().hex[:6]}")
        wordy = "Cơ Hội Nhận 350 USD Từ Cuộc Thi Nhiếp Ảnh {} 2026"
        from conexus.models import FieldValue

        row = db.scalar(
            select(FieldValue).where(FieldValue.competition_id == comp.id, FieldValue.field_name == "title")
        )
        comp.title = row.value = wordy.format("A")
        record_human_value(db, other, "title", wordy.format("B"), origin="moderator", user_id=None)
        db.commit()
        refresh_titles(db)
        db.refresh(comp), db.refresh(other)
        assert comp.title == "Cuộc Thi Nhiếp Ảnh A 2026" and wordy.format("A") in comp.aliases
        assert other.title == wordy.format("B")
        assert refresh_titles(db) == 0
