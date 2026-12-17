"""Bounded source evaluation never grants access or rewrites the registry."""

from datetime import timedelta

import pytest
from sqlalchemy import func, select

from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import discovery, pipeline, policy
from conexus.ingestion.fetch import FetchError, FetchResult
from conexus.models import Job, Source, SourceDocument

KEY = "thanhnien-giao-duc"
ROOT = "https://thanhnien.vn"
FEED = ROOT + "/rss/hackathon.rss"


class Site:
    replay_dir = None

    def __init__(self, failure=None):
        self.calls = []
        self.failure = failure

    def advertised_maps(self, url):
        return [ROOT + "/sitemap.xml", "https://outside.org/map.xml"]

    def get(self, url, *, delay):
        policy.check(url)
        assert delay >= 5 and url.startswith(ROOT + "/")
        self.calls.append(url)
        action = "Cuộc thi Hackathon công nghệ"
        kind = "text/html"
        if url.endswith("giao-duc.htm"):
            body = '<a href="/rss">RSS</a><a href="https://outside.org/rss">More</a>'
        elif url.endswith("/rss"):
            body = (
                '<a href="/rss/giao-duc.rss">Current</a><a href="/rss/hackathon.rss">New</a>'
                '<link rel="alternate" type="application/rss+xml" href="/rss/sinh-vien.rss">'
                '<a href="/rss.html">Do not recurse</a><a href="https://outside.org/ai.rss">Other</a>'
            )
        elif url.endswith(".rss"):
            if self.failure:
                raise FetchError("slow down", status=self.failure)
            kind = "application/rss+xml"
            urls = [
                "https://outside.org/post",
                ROOT + "/a",
                ROOT + "/a#duplicate",
                *[ROOT + f"/{i}" for i in range(100)],
            ]
            body = (
                '<rss version="2.0"><channel>'
                + "".join(f"<item><title>{action}</title><link>{u}</link></item>" for u in urls)
                + "</channel></rss>"
            )
        else:
            body = f"<html><head><title>{action}</title></head><body><p>Đăng ký ngay hôm nay</p></body></html>"
        return FetchResult(url, url, 200, kind, body.encode())


def setup_site(db, monkeypatch, site):
    settings = get_settings()
    monkeypatch.setattr(settings, "discovery_rss_sources", KEY)
    monkeypatch.setattr(settings, "notify_changes_hold", False)
    monkeypatch.setattr(pipeline, "fetcher", lambda: site)
    source = db.scalar(select(Source).where(Source.key == KEY))
    source.status = "active"
    db.flush()
    return source


def test_seed_only_no_implicit_activation_or_write(db, monkeypatch):
    site = Site()
    src = setup_site(db, monkeypatch, site)
    before = [db.scalar(select(func.count()).select_from(m)) for m in (Source, SourceDocument, Job)]
    result = discovery.discover(db, {"url": "https://outside.org"})
    assert {x["kind"] for x in result["candidates"]} == {"rss", "sitemap"}
    feeds = result["feeds"]
    assert len(feeds) == 2
    assert all(x["entries"] == 50 and not x["review"] for x in feeds)
    assert sum(x["duplicates"] for x in feeds) == 51
    assert sum(len(x["checked"]) for x in feeds) == discovery.MAX_ARTICLES
    assert len(site.calls) == 2 + len(feeds) + discovery.MAX_ARTICLES
    assert src.config["feed_url"] not in site.calls
    assert before == [db.scalar(select(func.count()).select_from(m)) for m in (Source, SourceDocument, Job)]
    db.rollback()


@pytest.mark.parametrize("status", [401, 403, 429, 503])
def test_one_refusal_stops_the_origin(db, monkeypatch, status):
    site = Site(status)
    setup_site(db, monkeypatch, site)
    feeds = discovery.discover(db, {})["feeds"]
    assert len(feeds) == 1 and feeds[0]["status"] == status and len(site.calls) == 3
    db.rollback()


def test_unknown_access_hold_and_replay_do_not_probe(db, monkeypatch):
    site = Site()
    src = setup_site(db, monkeypatch, site)
    src.permission = "unverified"
    db.flush()
    assert not discovery.discover(db, {})["feeds"]
    src.permission = "robots_allowed"
    db.flush()
    monkeypatch.setattr(get_settings(), "notify_changes_hold", True)
    assert not discovery.discover(db, {})["feeds"]
    monkeypatch.setattr(get_settings(), "notify_changes_hold", False)
    site.replay_dir = "archive"
    assert discovery.discover(db, {}) == {"skipped": "replay"}
    assert not site.calls
    db.rollback()


def test_channel_cooldown_is_not_permission(db, monkeypatch):
    site = Site()
    setup_site(db, monkeypatch, site)
    monkeypatch.setattr(
        discovery, "_history", lambda db: {FEED: (utcnow() - timedelta(hours=48), {"interval_hours": 72})}
    )
    result = discovery.discover(db, {})
    assert FEED not in site.calls
    assert len(result["feeds"]) == 1
    assert result["feeds"][0]["interval_hours"] == 72
    db.rollback()
