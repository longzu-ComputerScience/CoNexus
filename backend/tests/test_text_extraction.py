"""Unit tests for Vietnamese text handling, skill matching, classification and field extraction.

Texts here are short synthetic fixtures written for the tests; they are not real announcements.
"""

from datetime import date

import pytest

from conexus.ingestion.classify import classify
from conexus.ingestion.extract import clean_link, clean_title, detect_cities, extract_all, find_dates, parse_vnd
from conexus.ingestion.parse import parse_plain_text
from conexus.skills.taxonomy import match_skills
from conexus.text import fold, slugify


def ex(text: str, ref=date(2026, 11, 10), institutions=None):
    return extract_all(
        parse_plain_text(text, "https://example.com/post"), reference=ref, institutions=institutions or []
    )


def test_fold_handles_d_stroke_and_diacritics():
    assert fold("Đại học Kinh tế TP.HCM") == "dai hoc kinh te tp hcm"
    assert slugify("Cuộc thi Khởi nghiệp 2026!") == "cuoc-thi-khoi-nghiep-2026"


@pytest.mark.parametrize(
    "text, expected, absent",
    [
        ("Tham gia hoàn toàn miễn phí", set(), {"mathematics"}),
        ("Yêu cầu biết Toán học và Machine Learning", {"mathematics", "machine-learning"}, set()),
        ("ai cũng có thể tham gia", set(), {"ai"}),
        ("Đội cần người làm AI và phân tích dữ liệu", {"ai", "data-analysis"}, set()),
        ("Thành thạo C++, C# và Node.js", {"cpp", "csharp", "nodejs"}, set()),
        ("Thương mại điện tử và marketing", {"e-commerce", "marketing"}, {"electronics"}),
        ("can nguoi biet phan tich du lieu", {"data-analysis"}, set()),
    ],
)
def test_skill_matching_is_diacritic_aware(text, expected, absent):
    found = {m.slug for m in match_skills(text)}
    assert expected <= found
    assert not (absent & found)


@pytest.mark.parametrize(
    "title, body, label",
    [
        (
            "Cuộc thi Khởi nghiệp sinh viên 2026",
            "Thể lệ cuộc thi. Hạn đăng ký 30/12/2026. Giải nhất 20 triệu đồng.",
            "competition",
        ),
        ("Thông báo học bổng khuyến khích học tập", "Danh sách sinh viên nhận học bổng học kỳ 1.", "scholarship"),
        ("Khóa đào tạo kỹ năng thuyết trình", "Khóa học dành cho sinh viên năm nhất.", "event"),
        (
            "Sinh viên trường X giành giải nhất cuộc thi Y",
            "Đội thi đã giành giải nhất và nhiều thành tích tại cuộc thi. " * 4,
            "other",
        ),
        (
            "[Gia hạn] Cuộc thi Ý tưởng xanh",
            "BTC thông báo gia hạn thời gian đăng ký cuộc thi đến hết ngày 20/12/2026. Giải thưởng hấp dẫn, thể lệ không đổi.",  # noqa: E501
            "competition_update",
        ),
    ],
)
def test_classifier(title, body, label):
    assert classify(title, body).label == label


def test_deadline_range_with_time_and_opening():
    r = ex("Cuộc thi X\nThời gian đăng ký: từ ngày 01/11/2026 đến 23h59 ngày 15/12/2026.")
    assert r.fields["registration_deadline"].value == {"date": "2026-12-15", "time": "23:59:00"}
    assert r.fields["registration_opens_on"].value == "2026-11-01"


def test_date_only_deadline_keeps_no_time():
    r = ex("Hackathon Y\nHạn chót đăng ký: 30/11. Chung kết diễn ra ngày 20/12.")
    assert r.fields["registration_deadline"].value == {"date": "2026-11-30", "time": None}
    assert r.fields["event_ends_on"].value == "2026-12-20"


def test_extension_prefers_extended_deadline():
    r = ex("[GIA HẠN] Cuộc thi Z\nBTC thông báo gia hạn thời gian đăng ký đến hết ngày 20/12/2026.")
    assert r.fields["registration_deadline"].value["date"] == "2026-12-20"
    assert "deadline_extension_mentioned" in r.notes


def test_english_deadline_with_pm_time():
    r = ex("Data Challenge 2026\nRegistration closes on December 5, 2026 at 11:59 PM. Teams of up to 4 members.")
    assert r.fields["registration_deadline"].value == {"date": "2026-12-05", "time": "23:59:00"}
    assert r.fields["team_size"].value == {"min": None, "max": 4}


def test_year_inference_wraps_to_next_year():
    dates = find_dates("Chung kết ngày 15/01")
    assert dates and dates[0].year is None
    r = ex("Cuộc thi A\nHạn đăng ký: 15/01. Đăng ký tại form.", ref=date(2026, 11, 20))
    assert r.fields["registration_deadline"].value["date"] == "2027-01-15"


@pytest.mark.parametrize(
    "text, expected",
    [
        ("Vòng chung kết 3.1 Nội dung: thuyết trình", []),  # a section number, not 3 January
        ("Phiên bản 2.5 của bộ dữ liệu", []),
        ("Hạn chót ngày 10.6", [(10, 6)]),
        ("Hạn nộp 30.11.2026", [(30, 11)]),
    ],
)
def test_dotted_numbers_are_dates_only_with_a_year_or_a_date_word(text, expected):
    assert [(d.day, d.month) for d in find_dates(text)] == expected


@pytest.mark.parametrize(
    "text, size",
    [
        ("Mỗi đội từ 2-4 thành viên.", {"min": 2, "max": 4}),
        ("Mỗi đội thi gồm từ ba đến năm thành viên.", {"min": 3, "max": 5}),
        ("Đội thi tối đa 5 thành viên, tối thiểu 3 thành viên.", {"min": 3, "max": 5}),
        ("Thí sinh có thể đăng ký cá nhân hoặc theo nhóm tối đa 3 người.", {"min": 1, "max": 3}),
    ],
)
def test_team_size(text, size):
    assert ex("Cuộc thi\n" + text).fields["team_size"].value == size


def test_money_parsing():
    assert parse_vnd("200", "triệu") == 200_000_000
    assert parse_vnd("1,5", "tỷ") == 1_500_000_000
    assert parse_vnd("50.000.000", "VNĐ") == 50_000_000
    assert parse_vnd("5,000", "USD") is None


def test_full_announcement_fields_and_eligibility():
    text = (
        "CUỘC THI KHỞI NGHIỆP SINH VIÊN 2026\n"
        "Cuộc thi do Viện Đổi mới sáng tạo UEH phối hợp cùng Đoàn trường tổ chức.\n"
        "Đối tượng tham gia: Sinh viên năm 2, 3, 4 đang học tập tại các trường đại học trên địa bàn TP.HCM.\n"
        "Khuyến khích đội thi liên trường. Mỗi đội thi gồm từ 3 đến 5 thành viên.\n"
        "- Vòng sơ loại: 20/12 - 28/12/2026 (online)\n"
        "- Vòng chung kết: 10/01/2027 (trực tiếp tại Hội trường A, TP.HCM)\n"
        "Tổng giải thưởng lên đến 200 triệu đồng. Tham gia hoàn toàn miễn phí.\n"
    )
    r = ex(text)
    f = r.fields
    assert f["organizer_name"].value == "Viện Đổi mới sáng tạo UEH"
    assert f["participation_mode"].value == "hybrid"
    assert f["prize_total_vnd"].value == 200_000_000
    assert f["fee_vnd"].value == 0
    assert f["cross_university"].value == "allowed"
    kinds = {e["kind"]: e["params"] for e in r.eligibility}
    assert kinds["study_year_range"] == {"min": 2, "max": 4}
    assert kinds["city_in"] == {"cities": ["TP.HCM"]}
    assert [x["mode"] for x in r.rounds] == ["online", "offline"]
    # Nothing in the text supports these fields, so they must stay absent rather than guessed.
    assert "registration_deadline" not in f
    assert "registration_url" not in f


def test_title_cleaning_for_aggregator_headlines():
    assert (
        clean_title("[Toàn Quốc] Cơ Hội Nhận 8.000.000 VNĐ Tại Cuộc Thi ''Sáng Tác Thơ'' (Miễn Phí Tham Dự)")
        == "Cuộc Thi Sáng Tác Thơ"
    )
    assert (
        clean_title('[Toàn Quốc] Cuộc Thi "Startup Challenge" Do Khoa Quản Trị Kinh Doanh Tổ Chức 2027')
        == 'Cuộc Thi "Startup Challenge" 2027'
    )
    assert clean_title("CUỘC THI KHỞI NGHIỆP SINH VIÊN UEH 2026") == "Cuộc thi khởi nghiệp sinh viên UEH 2026"


def test_city_detection_ignores_asia_pacific_and_the_youth_union():
    assert detect_cities(fold("[Châu Á – Thái Bình Dương] Cuộc thi AIGC")) == []
    assert detect_cities(fold("Đoàn Thanh Niên Cộng Sản HCM phối hợp")) == []
    assert detect_cities(fold("Chung kết tại Bình Dương")) == ["Bình Dương"]
    assert detect_cities(fold("[HCM] Cuộc thi ý tưởng")) == ["TP.HCM"]


def test_title_cleaning_drops_announcement_wording_and_stray_punctuation():
    assert clean_title("''Đọc Sách Dệt Ước Mơ Mùa 11''") == "Đọc Sách Dệt Ước Mơ Mùa 11"
    assert clean_title("Cuộc Thi ''AI Agents In Action''") == 'Cuộc Thi "AI Agents In Action"'
    assert clean_title("Registration for the “Asian Hackathon for Green Future 2026”") == (
        "Asian Hackathon for Green Future 2026"
    )
    assert clean_title("Chính thức mở đơn vòng 1 cuộc thi MASTERMIND 2026") == "Cuộc thi MASTERMIND 2026"
    assert clean_title(
        "Cơ Hội Nhận Giấy Chứng Nhận Và Tham Gia Thi TOEIC Quốc Tế Tại Hội Thi Olympic Tiếng Anh Lần Thứ VIII 2026"
    ) == ("Hội Thi Olympic Tiếng Anh Lần Thứ VIII 2026")
    assert (
        clean_title("Sáng tạo Video – Bản đồ số “Hành trình Ký ức”.") == "Sáng tạo Video – Bản đồ số “Hành trình Ký ức”"
    )
    # Names are kept when the wording is the name itself or ends in an abbreviation.
    assert clean_title("Mở đơn") == "Mở đơn"
    assert clean_title("Giải thưởng sáng tạo Samsung Co.") == "Giải thưởng sáng tạo Samsung Co."


def test_clean_link_unwraps_redirectors_and_drops_tracking():
    fb = "https://l.facebook.com/l.php?u=https%3A%2F%2Fforms.gle%2FabcDEF%3Ffbclid%3DXYZ&h=AT0"
    assert clean_link(fb) == "https://forms.gle/abcDEF"
    assert clean_link("https://example.org/f?id=3&utm_source=x&fbclid=y") == "https://example.org/f?id=3"
    assert clean_link("https://www.google.com/search?q=hackathon") == "https://www.google.com/search?q=hackathon"
    assert clean_link("https://example.org/" + "a" * 700) is None


@pytest.mark.parametrize(
    "zone,day,clock",
    [("GMT", "2028-03-02", "03:30:00"), ("UTC+05:30", "2028-03-01", "22:00:00"), ("JST", "2028-03-01", "18:30:00")],
)
def test_entry_deadline_converts_stated_clock(zone, day, clock):
    result = ex(f"Deadline for entries: 1 March 2028 at 20:30 ({zone})")
    assert result.fields["registration_deadline"].value == {"date": day, "time": clock}


def test_round_uses_main_schedule_and_keeps_judging_instructions():
    result = ex("Vòng bán kết: các ngày 10, 11 tháng 8 năm 2028 (chọn đội từ ngày 09 tháng 7 năm 2028)")
    [stage] = result.rounds
    assert (stage["starts_on"], stage["ends_on"]) == (date(2028, 8, 10), date(2028, 8, 11))
    assert "tháng 7" in stage["instructions"]


def test_source_reference_is_not_an_audience_heading():
    result = ex("Open to amateur artists aged 16 and under.\nSee rules for eligibility criteria.\nPRIZES\n| winner |")
    assert result.fields["target_participants"].value == "Open to amateur artists aged 16 and under."


def test_section_keeps_all_conditions_and_stops_before_prizes():
    from conexus.ingestion.fetch import FetchResult
    from conexus.ingestion.parse import parse_html

    url = "https://example.com/event"
    raw = b"""<html><head><title>Design Contest</title></head><body><article><h2>Eligibility</h2>
    <ul><li>Students or alumni may apply.</li><li>At least half of each team must be students.</li></ul>
    <h2>Prizes</h2><table><tr><td>Winner</td><td>500 USD</td></tr></table></article></body></html>"""
    parsed = parse_html(FetchResult(url, url, 200, "text/html", raw))
    result = extract_all(parsed, reference=date(2028, 3, 1), institutions=[])
    assert parsed.sections["target_participants"] == [
        "Students or alumni may apply.",
        "At least half of each team must be students.",
    ]
    assert "half of each team" in result.fields["target_participants"].value
    assert [item["kind"] for item in result.eligibility] == ["other"]


def test_line_sections_retain_qualifiers_and_preserve_scope():
    from conexus.ingestion.parse import line_sections

    assert line_sections("Eligibility\nStudents and alumni may enter.\nExcept finalists\nPrizes") == {}
    assert line_sections("Eligibility\nOnly students may apply.\nKey Dates\nDeadline: June 5") == {
        "target_participants": ["Only students may apply."]
    }
    assert line_sections("II. ĐỐI\tTƯỢNG DỰ THI\n- Thí sinh là sinh viên của trường.\nIII. THỂ LỆ") == {
        "target_participants": ["Thí sinh là sinh viên của trường."]
    }
    assert line_sections("Eligibility\n- Teams only\nPrizes\nEligibility\n- Individuals only") == {}


def test_new_section_claims_remain_candidates_by_default(monkeypatch):
    from conexus.config import get_settings

    doc = parse_plain_text("Design Competition", "https://example.com/competition")
    doc.sections = {"judging_criteria": ["Use of colour", "Originality"]}
    default = extract_all(doc, reference=date(2027, 1, 1), institutions=[])
    assert "judging_criteria" not in default.fields
    assert default.as_json()["section_candidates"]["judging_criteria"] == "Use of colour\nOriginality"
    monkeypatch.setattr(get_settings(), "section_extraction_mode", "accept")
    tested = extract_all(doc, reference=date(2027, 1, 1), institutions=[])
    assert tested.fields["judging_criteria"].method == "section-span-v2"
