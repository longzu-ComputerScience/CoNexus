"""Discover sibling RSS channels of reviewed publishers. No recursive crawling, permissions or new hosts."""

from __future__ import annotations

import re
from collections import Counter
from datetime import timedelta
from urllib.parse import urljoin, urlsplit

from lxml import etree, html
from sqlalchemy import select

from conexus import jobs
from conexus.competitions.status import local_now, status_of
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.ingestion import editions, policy
from conexus.ingestion.adapters import list_entries
from conexus.ingestion.classify import classify
from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import FetchError
from conexus.ingestion.parse import parse
from conexus.ingestion.prospects import public_link
from conexus.ingestion.resolve import resolve
from conexus.models import Competition, Job, Source, SourceDocument
from conexus.text import fold

MAX_FEEDS = 8
MAX_ARTICLES = 4
_TOPICS = {
    "ai_data": ("tri-tue-nhan-tao", "du-lieu", "ai"),
    "engineering": ("cong-nghe", "ky-thuat", "khoa-hoc-cong-nghe"),
    "programming": ("lap-trinh", "phan-mem", "hackathon"),
    "research": ("nghien-cuu", "khoa-hoc"),
    "startup": ("khoi-nghiep", "doi-moi-sang-tao"),
    "student": ("sinh-vien", "gioi-tre", "doan-hoi", "nha-truong", "cuoc-thi", "giao-duc", "hoc-duong"),
    "communication": ("van-hoa", "sang-tac", "viet-tre", "cong-dong"),
}
_CALL = re.compile(r"\b(cuoc thi|hoi thi|giai thuong|olympic|hackathon|challenge|competition|phat dong|mo don)\b")
_RESULT = re.compile(r"\b(dat giai|trao giai|chung ket|tong ket|vinh danh|quan quan|ket qua|chien thang)\b")


def inventory(db):
    """Documents for existing editions. Being linked does not establish authority or permission."""
    counts = Counter()
    leads = {}
    counted = set()
    registered = {d.removeprefix("www.") for d in db.scalars(select(Source.domain))}
    for comp, doc in db.execute(
        select(Competition, SourceDocument)
        .join(SourceDocument, SourceDocument.competition_id == Competition.id)
        .where(
            Competition.publication_state.in_(("published", "disputed")),
            SourceDocument.state == "resolved",
            SourceDocument.submitted_by.is_(None),
            SourceDocument.superseded_at.is_(None),
        )
        .order_by(Competition.registration_deadline_on, Competition.slug)
        .limit(500)
    ):
        if status_of(comp) not in ("open", "closing_soon", "upcoming", "unknown"):
            continue
        if comp.id not in counted:
            counts.update(comp.categories or [])
            counted.add(comp.id)
        urls = [
            *(doc.extraction or {}).get("evidence_links", []),
            comp.registration_url,
            comp.rules_url,
            comp.official_url,
        ]
        for raw in urls:
            url = public_link(raw) if raw else None
            if url and (host := policy.hostname(url)).removeprefix("www.") not in registered:
                leads.setdefault(
                    host.removeprefix("www."),
                    {"host": host, "example": url, "slug": comp.slug, "state": "verify_access"},
                )
    return counts, list(leads.values())[:50]


def advertised(response, host):
    """Read explicit feed declarations, RSS directories and announcement sections on this page only."""
    if response.from_cache or not response.text.strip() or "html" not in response.content_type:
        return {}
    try:
        tree = html.fromstring(response.text)
    except (etree.ParserError, ValueError):
        return {}
    out = {}
    for node in tree.xpath('//link[@rel="alternate" and @href]|//a[@href]')[:2000]:
        try:
            url = public_link(urljoin(response.final_url, node.get("href")))
        except ValueError:
            continue
        if not url or policy.hostname(url) != host or "comments" in url:
            continue
        path = urlsplit(url).path.lower().rstrip("/")
        if node.get("type") in ("application/rss+xml", "application/atom+xml") or path.endswith(
            (".rss", "/feed", "/rss.xml")
        ):
            out[url] = "rss"
        elif path.endswith(("/rss", "/rss.html", "/rss.htm")):
            out[url] = "directory"
        elif path.endswith(("/thong-bao", "/cuoc-thi", "/competitions", "/hackathons")) or (
            "/category/" in path and _CALL.search(fold(path.rsplit("/", 1)[-1]))
        ):
            out[url] = "section"
    return out


def priority(url, coverage):
    path = urlsplit(url).path.lower().rstrip("/").removesuffix("/feed").rsplit("/", 1)[-1].split(".")[0]
    if "/video/" in url:
        return 100
    if "/category/" in url and _CALL.search(fold(path)):
        return 0
    if path in {"competitions", "hackathons"}:
        return 0
    return min(
        (coverage.get(k, 0) if k != "student" else 5 for k, words in _TOPICS.items() if path in words), default=100
    )


def evaluate(db, src, entry, f):
    """A title is not evidence of an open call. Check entry facts and edition before recommending review."""
    from conexus.ingestion.pipeline import _institutions

    res = f.get(entry.url, delay=src.crawl_delay_s)
    if res.from_cache or res.final_url != entry.url:
        return "unverified"
    page = parse(res)
    cls = classify(page.title or entry.title or "", page.text)
    if cls.label != "competition" or cls.score < 6:
        return "not_call"
    today = local_now().date()
    ref = page.published_at or entry.published_at
    ex = extract_all(page, reference=ref.date() if ref else today, institutions=_institutions(db))
    ident = editions.identity(ex)
    if not ident["title"] or not ident["deadline"] or not today < ident["deadline"] <= today + timedelta(days=365):
        return "no_future_deadline"
    audience = ex.fields.get("target_participants")
    if not audience or not re.search(r"\b(sinh vien|students?|university|dai hoc)\b", fold(str(audience.value))):
        return "audience_unclear"
    if not (ident["reg_url"] or "entry_forms" in ex.fields):
        return "incomplete"
    doc = SourceDocument(url=entry.url, source_id=src.id)
    decision = resolve(db, doc=doc, is_update=False, **ident)
    return "eligible" if decision.decision == "new" else "duplicate_or_uncertain"


def _history(db):
    last = {}
    for job in db.scalars(
        select(Job)
        .where(Job.kind == "source.discover", Job.status == "succeeded", Job.finished_at > utcnow() - timedelta(days=8))
        .order_by(Job.finished_at.desc())
        .limit(16)
    ):
        for row in (job.result or {}).get("feeds", []):
            if not row.get("error"):
                last.setdefault(row["url"], (job.finished_at, row))
    return last


@jobs.handler("source.discover")
def discover(db, payload):
    from conexus.ingestion.pipeline import fetcher

    coverage, leads = inventory(db)
    result = {"leads": leads, "feeds": [], "candidates": [], "errors": []}
    settings = get_settings()
    seeds = [key.strip() for key in settings.discovery_rss_sources.split(",") if key.strip()][:3]
    if not seeds or settings.notify_changes_hold:
        return result
    f = fetcher()
    if getattr(f, "replay_dir", None) is not None:
        return {"skipped": "replay"}
    known_feeds = {s.config.get("feed_url") for s in db.scalars(select(Source).where(Source.access_method == "rss"))}
    history = _history(db)
    candidates = {}
    stopped = set()
    for src in db.scalars(
        select(Source)
        .where(
            Source.key.in_(seeds),
            Source.status == "active",
            Source.permission.in_(("robots_allowed", "permission_granted", "terms_allowed")),
            Source.access_method == "rss",
        )
        .order_by(Source.key)
    ):
        host = policy.hostname(src.homepage)
        if host != src.domain or host in stopped or policy.hostname(src.config.get("feed_url", "")) != host:
            continue
        with policy.registry(db), policy.same_origin(host):
            try:
                home = f.get(src.homepage, delay=src.crawl_delay_s)
                if home.from_cache:
                    continue
                found = advertised(home, host)
                for url in f.advertised_maps(src.homepage):
                    if (safe := public_link(url)) and policy.hostname(safe) == host:
                        found[safe] = "sitemap"
                directory = next((url for url, v in found.items() if v == "directory"), None)
                if directory:
                    found.update(advertised(f.get(directory, delay=src.crawl_delay_s), host))
                else:
                    # Campus sites often advertise a category feed only on that section itself.
                    # Use the same one-hop allowance as the RSS directory. Never guess a feed path.
                    sections = [u for u, k in found.items() if k == "section" and priority(u, coverage) < 100]
                    if sections:
                        url = min(sections, key=lambda u: (priority(u, coverage), u))
                        found.update(advertised(f.get(url, delay=src.crawl_delay_s), host))
                for url, kind in found.items():
                    if (
                        url not in known_feeds
                        and kind != "directory"
                        and (kind != "rss" or priority(url, coverage) < 100)
                    ):
                        candidates.setdefault(url, (kind, src))
            except (FetchError, ValueError) as exc:
                stopped.add(host)
                result["errors"].append(
                    {"source": src.key, "status": getattr(exc, "status", None), "error": type(exc).__name__}
                )
    seen = set()
    checked = 0
    for url in sorted(candidates, key=lambda u: (priority(u, coverage), u))[:50]:
        kind, src = candidates[url]
        result["candidates"].append({"url": url, "kind": kind, "source": src.key})
        if src.domain in stopped or kind != "rss" or len(result["feeds"]) >= MAX_FEEDS:
            continue
        if url in history:
            at, prior = history[url]
            if utcnow() - at < timedelta(hours=prior["interval_hours"]):
                continue
        row = {"url": url, "entries": 0, "duplicates": 0, "calls": 0, "stale": 0, "checked": [], "interval_hours": 168}
        result["feeds"].append(row)
        feed = Source(access_method="rss", config={"feed_url": url, "max_entries": 50}, crawl_delay_s=src.crawl_delay_s)
        with policy.registry(db), policy.same_origin(src.domain):
            try:
                entries = list_entries(f, feed)
                row["entries"] = len(entries)
                urls = {e.url for e in entries}
                seen.update(db.scalars(select(SourceDocument.url).where(SourceDocument.url.in_(urls))))
                seen.update(db.scalars(select(SourceDocument.final_url).where(SourceDocument.final_url.in_(urls))))
                for e in entries:
                    if e.url in seen:
                        row["duplicates"] += 1
                        continue
                    seen.add(e.url)
                    title = fold(e.title or "")
                    if not _CALL.search(title) or _RESULT.search(title):
                        continue
                    row["calls"] += 1
                    if e.published_at and e.published_at < utcnow() - timedelta(days=90):
                        row["stale"] += 1
                        continue
                    if checked >= MAX_ARTICLES or public_link(e.url) != e.url or policy.hostname(e.url) != src.domain:
                        continue
                    checked += 1
                    outcome = evaluate(db, src, e, f)
                    row["checked"].append({"url": e.url, "outcome": outcome})
                eligible = any(c["outcome"] == "eligible" for c in row["checked"])
                row["review"] = eligible
                interval = 24 if eligible else 72 if row["checked"] else 168
                row["interval_hours"] = max(interval, src.effective_interval_hours)
            except (FetchError, ValueError) as exc:
                stopped.add(src.domain)
                row["error"] = type(exc).__name__
                row["status"] = getattr(exc, "status", None)
    return result
