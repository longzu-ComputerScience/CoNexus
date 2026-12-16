"""Fixed competitions for the isolated e2e database (conexus_e2e), loaded by scripts/e2e.mjs after `dev-fixtures`.

The e2e corpus is a copy of the local development database, whose competitions come from crawling: which pages exist
and what was read from them differ between machines and over time. Tests that assert behaviour for a specific shape of
data (a team size, an eligibility rule set, a submission round) read these records instead, so they do not depend on
what was crawled. Dates are relative to today, so "open" and "ended" stay true.

Run with the backend's interpreter and CONEXUS_DATABASE_URL pointing at the e2e database. Refuses any other database.

`startup-challenge-2027`, which several older tests open, comes from the crawl: when the copied corpus has it, only its
eligibility rules are fixed; when it does not, a fixed record with the same slug and title is created. To check that
second case on a machine whose corpus has the page, E2E_DROP_COMPETITIONS=<slug>[,<slug>] removes those competitions
from the e2e copy before the fixtures are loaded (never from the development database).
"""

from __future__ import annotations

import os
import sys
from datetime import date, timedelta

from sqlalchemy import delete, select

import conexus.models  # noqa: F401  (every mapper, for the relationships)
from conexus.config import get_settings
from conexus.db import session_factory
from conexus.competitions.service import refresh_search
from conexus.models.competitions import Competition, CompetitionRound, EligibilityRule, FieldValue

if not get_settings().database_url.split("?")[0].endswith("/conexus_e2e") or os.environ.get("CONEXUS_ENV") == "production":
    sys.exit("refusing to load e2e fixtures outside the conexus_e2e database")

today = date.today()
# Far ahead, so lists sorted by deadline (and helpers that take the first open competition) reach the crawled corpus
# first and other tests keep the competitions they were written against.
SOON, LATER = today + timedelta(days=200), today + timedelta(days=230)
PAST = today - timedelta(days=90)

BASE = dict(
    publication_state="published",
    verification="source_verified",
    data_origin="moderator",
    participation_mode="online",
    geographic_scope="national",
    fee_vnd=0,
    fee_text="Miễn phí",
    organizer_name="Ban tổ chức kiểm thử CoNexus",
    target_participants="Sinh viên các trường đại học, cao đẳng trên toàn quốc.",
)

# Team size cases on the detail page (individual only / one person or a team / size not stated).
TEAM_SIZE = [
    dict(
        slug="e2e-thi-ca-nhan",
        title="Cuộc thi kiểm thử dành cho cá nhân",
        summary="Mỗi thí sinh dự thi một mình.",
        team_min=1, team_max=1,
        registration_url="https://example.org/dang-ky-ca-nhan",
    ),
    dict(
        slug="e2e-thi-ca-nhan-hoac-doi",
        title="Cuộc thi kiểm thử cho cá nhân hoặc đội",
        summary="Dự thi một mình hoặc theo đội tối đa 5 người.",
        team_min=1, team_max=5,
        registration_url="https://example.org/dang-ky-doi",
    ),
    dict(
        slug="e2e-thi-chua-ro-quy-mo",
        title="Cuộc thi kiểm thử chưa công bố quy mô đội",
        summary="Nguồn chưa nêu số người mỗi đội.",
        team_min=None, team_max=None,
        registration_url="https://example.org/dang-ky-chua-ro",
    ),
    # Individual only on record, but the sources disagree on the team size: the page keeps the team flow (and says
    # the sources differ); lists, which do not know of the dispute, treat it as individual only.
    dict(
        slug="e2e-thi-ca-nhan-mau-thuan",
        title="Cuộc thi kiểm thử nguồn ghi khác nhau về quy mô đội",
        summary="Một nguồn ghi thi cá nhân, nguồn khác ghi đội 2–4 người.",
        team_min=1, team_max=1,
        registration_url="https://example.org/dang-ky-mau-thuan",
        conflicting={"team_size": [{"min": 1, "max": 1}, {"min": 2, "max": 4}]},
    ),
    # The teammate journey (join the list, leave it): no fixture account starts in this pool.
    dict(
        slug="e2e-tim-dong-doi",
        title="Cuộc thi kiểm thử tìm đồng đội",
        summary="Đội 2–4 người.",
        team_min=2, team_max=4,
        registration_url="https://example.org/dang-ky-tim-doi",
    ),
]

# Submission rounds (detail.spec.ts "submission details stay scoped to their round and out of the timeline"): the
# same shapes as the two crawled pages that test was written against.
WRITING = dict(
    slug="co-hoi-nhan-2-000-000-vnd-tai-cuoc-thi-viet-doc-mot-cuon-sach-hay-hieu-mot-net-van-hoa-do-2026",
    title="Cơ hội nhận 2.000.000 VNĐ tại cuộc thi viết “Đọc một cuốn sách hay – Hiểu một nét văn hóa” 2026",
    summary="Cuộc thi viết cảm nhận về một cuốn sách.",
    categories=["communication"],
    team_min=1, team_max=1,
    overview="Thí sinh viết bài cảm nhận về một cuốn sách gắn với văn hóa Việt Nam.",
    prize_text="Giải Nhất: 2.000.000 VNĐ\nGiải Nhì: 1.000.000 VNĐ",
    prize_breakdown={
        "total": "3.000.000 VNĐ",
        "tiers": [
            {"name": "Giải Nhất", "value": "2.000.000 VNĐ", "count": 1, "benefits": None, "track": None},
            {"name": "Giải Nhì", "value": "1.000.000 VNĐ", "count": 1, "benefits": None, "track": None},
        ],
    },
    prize_total_vnd=3_000_000,
    rounds=[
        dict(
            name="Hạn nhận bài",
            kind="submission",
            ends_on=SOON,
            deliverables="Bài viết từ 1.500 đến 3.000 chữ. Thí sinh tải tệp bài viết (PDF, tối đa 10 MB) lên biểu mẫu.",
            resource_url="https://docs.google.com/forms/d/e/e2e-fixture/viewform",
        ),
    ],
)
HACKATHON = dict(
    slug="registration-for-the-asian-hackathon-for-green-future-2026",
    title="Registration for the Asian Hackathon for Green Future 2026",
    summary="A hackathon on green solutions.",
    categories=["hackathon"],
    team_min=2, team_max=5,
    registration_opens_on=PAST - timedelta(days=30),
    registration_deadline_on=PAST,
    event_ends_on=PAST + timedelta(days=30),
    rounds=[
        dict(
            name="Registration & Preliminary",
            kind="submission",
            ends_on=PAST,
            deliverables="Concept proposal (PDF, at most 5 pages) describing the problem and the solution.",
        ),
        dict(
            name="Online Training Phase",
            kind="round",
            starts_on=PAST + timedelta(days=5),
            ends_on=PAST + timedelta(days=20),
            instructions="Online workshops with mentors.",
        ),
    ],
)

# detail.spec.ts and assistant.spec.ts: two ways in (students of any university or college, or alumni of the organising
# university); the fixture student meets the first. Replaces whatever the crawl read for this page.
STARTUP_RULES = [
    dict(
        kind="student_status",
        params={"levels": ["undergraduate"], "group": "students", "group_label": "Sinh viên các trường đại học, cao đẳng"},
        raw_text="Sinh viên các trường đại học, cao đẳng trên toàn quốc.",
    ),
    dict(
        kind="institution_in",
        params={"institutions": ["Trường Đại học tổ chức"], "group": "alumni", "group_label": "Cựu sinh viên của trường tổ chức"},
        raw_text="Cựu sinh viên của trường tổ chức.",
    ),
]


# Created only when the corpus has no startup-challenge-2027: what detail.spec.ts, assistant.spec.ts, mobile.spec.ts,
# motion.spec.ts and registration.spec.ts read from it, shaped like the crawled record: open, free, online, team size
# not stated, no event dates (registration.spec.ts expects no "Thời gian" section once its two dates are cleared), and
# the two ways in above.
STARTUP = dict(
    slug="startup-challenge-2027",
    title="Startup Challenge 2027",
    summary="Cuộc thi ý tưởng khởi nghiệp dành cho sinh viên.",
    organizer_name="Khoa Quản trị Kinh doanh",
    categories=["business"],
    team_min=None, team_max=None,
    target_participants="Sinh viên các trường đại học, cao đẳng trên toàn quốc; cựu sinh viên của trường tổ chức.",
    overview="Sinh viên lập đội, phát triển ý tưởng khởi nghiệp và trình bày trước hội đồng.",
    registration_opens_on=today - timedelta(days=20),
    registration_deadline_on=today + timedelta(days=120),
    event_starts_on=None,
    event_ends_on=None,
)


def upsert(db, spec: dict) -> Competition:
    spec = {**spec}
    rounds = spec.pop("rounds", [])
    conflicting = spec.pop("conflicting", {})
    db.execute(delete(Competition).where(Competition.slug == spec["slug"]))
    db.flush()
    c = Competition(
        **{
            **BASE,
            "categories": ["startup"],
            "registration_opens_on": today - timedelta(days=10),
            "registration_deadline_on": LATER,
            "event_ends_on": LATER + timedelta(days=30),
            **spec,
        }
    )
    c.rounds = [CompetitionRound(position=i, **r) for i, r in enumerate(rounds)]
    db.add(c)
    db.flush()
    # Two sources that disagree: the detail page lists the field among its conflicts.
    for field, values in conflicting.items():
        for v in values:
            db.add(FieldValue(competition_id=c.id, field_name=field, value=v, state="conflict", origin="extracted",
                              extraction_method="e2e-fixture", evidence_text=f"{field}: {v}"))
    # Findable by search on Discover, like a crawled record (no embedding: the e2e stack runs without a model).
    refresh_search(db, c, with_embedding=False)
    return c


def main() -> None:
    drop = [x.strip() for x in os.environ.get("E2E_DROP_COMPETITIONS", "").split(",") if x.strip()]
    with session_factory()() as db:
        if drop:
            db.execute(delete(Competition).where(Competition.slug.in_(drop)))
            db.flush()
        for spec in [*TEAM_SIZE, WRITING, HACKATHON]:
            upsert(db, spec)
        startup = db.scalar(select(Competition).where(Competition.slug == STARTUP["slug"]))
        created = startup is None
        if created:
            startup = upsert(db, STARTUP)
        startup.eligibility_rules = [EligibilityRule(origin="official", **r) for r in STARTUP_RULES]
        startup.eligibility_edited = True
        db.commit()
    note = f"; dropped {', '.join(drop)}" if drop else ""
    print(f"e2e fixture competitions loaded ({STARTUP['slug']} {'created' if created else 'from the corpus'}{note})")


if __name__ == "__main__":
    main()
