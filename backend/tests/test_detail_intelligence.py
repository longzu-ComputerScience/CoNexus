"""Regression cases from Ybox Startup Challenge 2027, TDTU CECS node/2900, and synthetic boundaries."""

from datetime import date
from ipaddress import ip_network

import pytest
from starlette.requests import Request

from conexus.api.deps import client_key
from conexus.assistant.service import _direct_text, route
from conexus.assistant.tools import ToolResult
from conexus.competitions.awards import award_tiers
from conexus.config import get_settings
from conexus.ingestion.extract import ACTUAL_FINAL_METHOD, actual_final, extract_all
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import Link, parse_html, parse_plain_text


def extract(text, links=()):
    doc = parse_plain_text(text, "https://example.org/contest", "Cuộc thi thử nghiệm")
    doc.links = list(links)
    return extract_all(doc, reference=date(2026, 12, 6), institutions=[])


def test_separate_applicant_pathways_and_registration_window():
    audience = "Sinh viên toàn quốc và cựu sinh viên Tôn Đức Thắng"
    text = f"Đối tượng tham gia: {audience} - Thời gian đăng ký: 17/11/2026 - 28/02/2027."
    links = [
        Link(f"https://forms.gle/{i}", "Tại đây", f"{group} đăng ký tại đây")
        for i, group in enumerate(["Cựu sinh viên", "Sinh viên đang theo học"])
    ]
    ex = extract(text, links)
    assert ex.fields["target_participants"].value == audience
    assert ex.fields["registration_deadline"].value["date"] == "2027-02-28"
    assert [(r["kind"], r["raw_text"]) for r in ex.eligibility] == [("other", audience)]
    assert [f["url"] for f in ex.fields["entry_forms"].value] == [link.url for link in links]
    assert "registration_url" not in ex.fields


def test_round_repeated_in_teaser_and_award_conditions():
    ex = extract(
        "Vòng Bán kết: 22/12/2026 - 25/12/2026\n"
        "Vòng Bán kết: 22/12/2026 - 25/12/2026 (Trưng bày poster tại Sảnh ngoài Hội trường 10F, chọn Top 10).\n"
        "01 Giải Nhất: hiện kim 10.000.000 đồng\n02 Giải Khuyến khích: 3.000.000 đồng và quà nếu có."
    )
    assert len(ex.rounds) == 1
    assert "poster" in ex.rounds[0]["instructions"]
    tiers = award_tiers(ex.fields["prize_text"].value)
    assert [(t["name"], t["count"]) for t in tiers] == [("Giải Nhất", 1), ("Giải Khuyến khích", 2)]
    assert "nếu có" in tiers[1]["benefit"]
    assert "prize_total_vnd" not in ex.fields


def test_submission_and_resources_belong_to_their_own_milestone():
    link = Link("https://example.org/model", "Mẫu", "Hạn nộp poster: biểu mẫu")
    ex = extract("Hạn nộp poster: 12/12/2026.\nCông bố kết quả: 24/12/2026.", [link])
    assert "registration_deadline" not in ex.fields
    assert [(r["kind"], r["ends_on"].day) for r in ex.rounds] == [("submission", 12), ("results", 24)]
    assert ex.rounds[0]["resource_url"] == link.url
    assert not ex.rounds[1].get("resource_url")


@pytest.mark.parametrize(
    ("question", "payload", "expected"),
    [
        ("Cơ cấu giải thưởng?", {"prizes": "Giải nhì: học bổng"}, "Giải nhì: học bổng"),
        ("Cần nộp hồ sơ gì?", {}, "Nguồn hiện có chưa nêu thành phần bài dự thi."),
        (
            "Vòng bán kết cần làm gì?",
            {"rounds": [{"name": "Vòng Bán kết", "instructions": "Trưng bày poster"}]},
            "Trưng bày poster",
        ),
    ],
)
def test_direct_answers_use_accepted_fields(question, payload, expected):
    name, args = route(question, "demo")
    assert (name, args) == ("get_competition_details", {"slug": "demo"})
    assert _direct_text(name, ToolResult(payload), question) == expected


@pytest.mark.parametrize(
    ("peer", "real", "expected"),
    [
        ("192.0.2.3", ["203.0.113.8"], "192.0.2.3"),
        ("10.20.0.1", ["2001:db8::2"], "2001:db8::2"),
        ("10.20.0.1", ["203.0.113.8, 203.0.113.9"], "10.20.0.1"),
        ("10.20.0.1", ["203.0.113.8", "203.0.113.9"], "10.20.0.1"),
        ("::ffff:192.0.2.3", [], "192.0.2.3"),
    ],
)
def test_ingress_identity_uses_only_an_explicit_transport_boundary(monkeypatch, peer, real, expected):
    monkeypatch.setattr(get_settings(), "trusted_ingress_networks", [ip_network("10.20.0.1/32")])
    headers = [(b"x-forwarded-for", b"203.0.113.99"), *((b"x-real-ip", v.encode()) for v in real)]
    request = Request({"type": "http", "client": (peer, 12345), "headers": headers})
    assert client_key(request) == expected


def test_foreign_currency_pool_does_not_replace_awards_or_become_vnd():
    ex = extract(
        "The total prize pool is USD 24,000.\n"
        "i. 01 First Prize: USD 8,000 (cash)\niii. 02 Third Prizes: USD 3,000 each (cash)"
    )
    text = ex.fields["prize_text"].value
    assert "USD 24,000" in text and "prize_total_vnd" not in ex.fields
    assert [(r["count"], r["benefit"]) for r in award_tiers(text)] == [
        (1, "USD 8,000 (cash)"),
        (2, "USD 3,000 each (cash)"),
    ]


def test_rulebook_phase_keeps_its_submission_form_and_tentative_dates():
    ex = extract(
        "a. Registration & Preliminary (April 6 – May 17, 2026)\n"
        "https://forms.gle/demo Application Dossier Includes:\n"
        "• Concept proposal (mandatory): Maximum of three (03) A4 pages (approximately 1,500 words).\n"
        "b. Online Training Phase (June 2 – June 28, 2026)\n"
        "c. Hackathon & Final Round (Tentatively July 2 – July 5, 2026)"
    )
    preliminary, training, final = ex.rounds
    assert preliminary["resource_url"] == "https://forms.gle/demo" and "1,500 words" in preliminary["instructions"]
    assert not training.get("resource_url") and not training["instructions"]
    assert training["mode"] == "online" and "dự kiến" in final["name"]


def test_ambiguous_rulebook_forms_are_not_assigned_to_a_round():
    ex = extract(
        "a. Registration & Preliminary (April 6 – May 17, 2026)\n"
        "https://forms.gle/applicants\nhttps://forms.gle/mentors"
    )
    assert not ex.rounds[0].get("resource_url")


def test_ctu_application_checklist_stops_before_submission_channels():
    ex = extract(
        "- Hồ sơ cần nộp:\n"
        "+ Bản đăng ký theo mẫu\n"
        "+ Bản thuyết minh\n"
        "+ Video tối đa 3 phút\n"
        "- Cách thức nộp:\n"
        "+ Qua email và nộp bản cứng\n"
    )
    assert ex.fields["deliverables"].value.splitlines() == [
        "Bản đăng ký theo mẫu",
        "Bản thuyết minh",
        "Video tối đa 3 phút",
    ]


def test_english_dossier_keeps_both_mandatory_items_and_their_limits():
    ex = extract(
        "a. Registration & Preliminary (April 6 – May 17, 2026)\n"
        "https://forms.gle/demo Application Dossier Includes:\n"
        "• Team information: Team name.\n"
        "• Concept proposal (mandatory): Up to three A4 pages (approximately 1,500 words), in PDF.\n"
        "• Introduction video (mandatory): Approximately three minutes, introducing your team.\n"
        "b. Online Training Phase (June 2 – June 28, 2026)\n"
        "• Required report (mandatory): One page.\n"
    )
    expected = (
        "Concept proposal (mandatory): Up to three A4 pages (approximately 1,500 words)\n"
        "Introduction video (mandatory): Approximately three minutes"
    )
    assert ex.fields["deliverables"].value == expected
    assert ex.rounds[0]["instructions"] == expected
    assert "One page" in ex.rounds[1]["instructions"]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Vòng sơ khảo dùng biểu mẫu nào?", "https://forms.gle/round"),
        ("Vòng sơ tuyển cần nộp gì?", "Bản đề xuất và video"),
        ("Chung kết khi nào?", "Final Round (dự kiến): 2026-07-05"),
        ("Vòng bán kết dùng biểu mẫu nào?", "Nguồn hiện có chưa nêu mốc riêng cho vòng bạn hỏi."),
    ],
)
def test_direct_answer_uses_round_context_for_forms_and_dates(question, expected):
    data = {
        "registration_url": "https://forms.gle/general",
        "rounds": [
            {
                "name": "Registration & Preliminary",
                "resource_url": "https://forms.gle/round",
                "instructions": "Bản đề xuất và video",
            },
            {"name": "Final Round (dự kiến)", "ends_on": "2026-07-05"},
        ],
    }
    assert _direct_text("get_competition_details", ToolResult(data), question) == expected


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ("Sáng ngày 13/9/2026, trường tổ chức vòng Chung kết cuộc thi.", "2026-09-13"),
        ("Ngày 13/9/2026, trường sẽ tổ chức vòng Chung kết cuộc thi.", None),
        ("The final round was held on September 13, 2026. Results were published on September 17, 2026.", "2026-09-13"),
        ("The final round was held on September 13, 2026 or September 20, 2026.", None),
        ("Ngày 13/9/2026, trường công bố danh sách cuộc thi, vòng chung kết dự kiến tháng 12.", None),
    ],
)
def test_actual_final_is_a_completed_event_not_a_notice_date(body, expected):
    claim = actual_final(parse_plain_text(body, "https://example.org/results"), date(2026, 12, 6))
    assert (claim.value if claim else None) == expected
    if claim:
        assert claim.method == ACTUAL_FINAL_METHOD


def test_submission_limit_and_judging_facts_exclude_unrelated_lines():
    ex = extract(
        "You may submit between 8 and 20 images forming a series.\n"
        "Entries will be judged by an independent panel.\n"
        "Entries will be judged on originality and relevance."
    )
    assert "8 and 20 images" in ex.fields["deliverables"].value
    assert ex.fields["judging_criteria"].value == "originality and relevance."


def test_english_day_first_deadline_preserves_full_year():
    ex = extract("The deadline is 1 January 2027\nThe eligibility period excludes photos before 1 January 2025.")
    assert ex.fields["registration_deadline"].value == {"date": "2027-01-01", "time": None}


def test_online_submission_clock_and_postal_receipt_are_distinct():
    ex = extract(
        "Submission Period: Thursday, January 14, 2027, through Friday, March 12, 2027, at 6:00 p.m. (JST).\n"
        "Information regarding online registration will be posted here.\n"
        "Postal receipt deadline: March 20, 2027."
    )
    assert ex.fields["registration_opens_on"].value == "2027-01-14"
    assert ex.fields["registration_deadline"].value == {"date": "2027-03-12", "time": "16:00:00"}


def test_english_entry_link_points_to_the_form_not_the_faq():
    url = "https://example.org/faqs/"
    doc = parse_html(
        FetchResult(
            url,
            url,
            200,
            "text/html",
            b'<html><body><nav><a href="/enter-competition/">Enter Competition</a></nav>'
            b"<h1>FAQs</h1><p>Entry requirements.</p></body></html>",
        )
    )
    ex = extract_all(doc, reference=date(2026, 12, 6), institutions=[])
    assert ex.fields["registration_url"].value == "https://example.org/enter-competition/"
