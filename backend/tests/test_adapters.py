from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select

from conexus.ingestion.adapters import list_entries
from conexus.ingestion.fetch import FetchResult
from conexus.models import Source


class Listing:
    def __init__(self, *pages):
        self.pages = pages
        self.requests = []

    def get(self, url, *, delay):
        body = self.pages[len(self.requests)]
        self.requests.append((url, delay))
        return FetchResult(url, url, 200, "text/html", body.encode())


def test_image_anchors_do_not_hide_ybox_titles(db):
    source = db.scalar(select(Source).where(Source.key == "ybox-cuoc-thi"))
    card = (Path(__file__).parent / "fixtures" / "ybox-card.html").read_text(encoding="utf-8")
    # Shape of the 2026-12-07 listing: 39 image-first (including a five-letter title), 10 captioned.
    page = "".join(
        card.format(
            slug=f"event-{i:024x}",
            caption=f"Bản tin số {i}" if i < 10 else "",
            title=f"Cuộc thi sinh viên {i}" if i < 48 else "SPEAK",
        )
        for i in range(49)
    )
    entries = list_entries(Listing(page), source)
    assert len(entries) == 49
    assert [e.title for e in entries] == [f"Cuộc thi sinh viên {i}" for i in range(48)] + ["SPEAK"]
    no_heading = card.format(slug=f"untitled-{50:024x}", caption="Xem thêm", title="")
    assert list_entries(Listing(no_heading), source)[0].title is None


def test_mixed_sitemap_dates_sort_in_utc():
    page = (
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        + "".join(
            f"<url><loc>https://example.org/{i}</loc><lastmod>{stamp}</lastmod></url>"
            for i, stamp in enumerate(["bad", "2026-12-14", "2026-12-14T06:00:00+07:00", "2026-12-14T01:00:00Z"])
        )
        + "</urlset>"
    )
    source = Source(access_method="sitemap", config={"sitemap_url": "https://example.org/sitemap.xml"})
    entries = list_entries(Listing(page), source)
    assert [e.published_at for e in entries] == [
        datetime(2026, 12, 14, 1, tzinfo=UTC),
        datetime(2026, 12, 14, tzinfo=UTC),
        datetime(2026, 12, 13, 23, tzinfo=UTC),
        None,
    ]


def _source(**options):
    return Source(
        access_method="html_list",
        crawl_delay_s=7,
        config={
            "list_urls": ["https://example.org/list"],
            "page_url_template": "https://example.org/list?page={page}",
            "link_pattern": r"^https://example\.org/event-",
            **options,
        },
    )


def _page(slug, title="Cuộc thi sinh viên"):
    return f'<a href="/event-{slug}">{title}</a>'


def test_pagination_is_opt_in_bounded_and_stops_at_entry_limit():
    assert len(list_entries(Listing(_page("a")), _source())) == 1
    listing = Listing(_page("a"), _page("b"), _page("c"))
    entries = list_entries(listing, _source(max_pages=100))
    assert len(entries) == 3
    assert listing.requests == [
        ("https://example.org/list", 7),
        ("https://example.org/list?page=2", 7),
        ("https://example.org/list?page=3", 7),
    ]
    assert len(list_entries(Listing(_page("a")), _source(max_pages=3, max_entries=1))) == 1


def test_repeated_or_already_synced_page_stops_pagination_but_keeps_refresh_candidates():
    source = _source(max_pages=3)
    repeated = Listing(_page("a"), _page("a", "Cuộc thi sinh viên toàn quốc"))
    assert [e.title for e in list_entries(repeated, source)] == ["Cuộc thi sinh viên toàn quốc"]
    known = Listing(_page("a"), _page("b"))
    entries = list_entries(known, source, known_urls=lambda urls: urls & {"https://example.org/event-b"})
    assert len(entries) == 2
    assert len(list_entries(Listing(_page("b")), source, known_urls=lambda urls: urls)) == 1


def test_registrations_after_a_trial_keep_their_scope(db):
    """What the trial of 2026-12-17 showed decides which read on their own; the others wait, with the reason noted."""
    keys = {
        "khoahoctre",
        "opportunity-desk-contests",
        "vn-student-union-activities",
        "uit-activities",
        "ctu-youth",
        "ptit-tel",
        "ptit-iec",
    }
    pilots = {s.key: s for s in db.scalars(select(Source).where(Source.key.in_(keys)))}
    assert pilots.keys() == keys
    assert not any(s.store_full_text for s in pilots.values())
    assert {k for k, s in pilots.items() if s.status == "active"} == {"khoahoctre", "ctu-youth", "ptit-tel", "ptit-iec"}
    assert all("Paused after a trial" in s.permission_note for s in pilots.values() if s.status == "paused")
    assert db.scalar(select(Source.access_method).where(Source.key == "vn-student-union")) == "manual"
    # The first page may contain only unrelated student activities. Page two can still have a call.
    listing = Listing(
        '<a href="/bai-viet/example">Hội thảo sinh viên</a>',
        '<a href="/bai-viet/contest"><img></a><a href="/bai-viet/contest">Cuộc thi lập trình</a>',
        '<a href="https://unrelated.example/bai-viet/other">Cuộc thi lập trình</a>',
    )
    assert [e.url for e in list_entries(listing, pilots["uit-activities"])] == [
        "https://www.uit.edu.vn/bai-viet/contest"
    ]
    feed = Listing(
        "<rss version='2.0'><channel><title>News</title>"
        "<item><link>https://tel.ptit.edu.vn/contest/</link></item>"
        "<item><link>https://tel.ptit.edu.vn.example/contest/</link></item></channel></rss>"
    )
    assert [e.url for e in list_entries(feed, pilots["ptit-tel"])] == ["https://tel.ptit.edu.vn/contest/"]
    # A general news feed: only titles that name a contest are opened.
    news = Listing(
        "<rss version='2.0'><channel><title>News</title>"
        "<item><title>Tuyển sinh lớp lập trình</title><link>https://khoahoctre.com.vn/lop/</link></item>"
        "<item><title>Cuộc thi Vibe Coding</title><link>https://khoahoctre.com.vn/thi/</link></item></channel></rss>"
    )
    assert [e.url for e in list_entries(news, pilots["khoahoctre"])] == ["https://khoahoctre.com.vn/thi/"]
