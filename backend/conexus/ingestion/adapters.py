"""Source adapters: list candidate document URLs from a registered source."""

from __future__ import annotations

import html
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from io import BytesIO
from urllib.parse import urljoin

import feedparser
from lxml import etree
from lxml import html as lxml_html

from conexus.ingestion.fetch import Fetcher, normalize_url
from conexus.models import Source
from conexus.text import nfc, squash_ws

KnownURLs = Callable[[set[str]], set[str]]
_ACTION_LABELS = {"xem thêm", "xem chi tiết", "xem ngay", "chi tiết", "read more"}


@dataclass
class Entry:
    url: str
    title: str | None
    published_at: datetime | None


def _rss(fetcher: Fetcher, source: Source) -> list[Entry]:
    res = fetcher.get(source.config["feed_url"], delay=source.crawl_delay_s)
    feed = feedparser.parse(BytesIO(res.body))
    pattern = re.compile(source.config.get("link_pattern", "."))
    # A whole university's news feed: only the titles that name a contest are worth asking its server for.
    title_pattern = re.compile(source.config["title_pattern"], re.I) if "title_pattern" in source.config else None
    out = []
    for e in feed.entries[: source.config.get("max_entries", 50)]:
        link = e.get("link")
        if not link or not pattern.search(link):
            continue
        title = nfc(squash_ws(html.unescape(e.get("title", "")))) or None
        if title_pattern and not title_pattern.search(title or ""):
            continue
        published = None
        if e.get("published_parsed"):
            published = datetime(*e.published_parsed[:6], tzinfo=UTC)
        out.append(Entry(normalize_url(link), title, published))
    return out


def _html_list(fetcher: Fetcher, source: Source, known_urls: KnownURLs | None = None) -> list[Entry]:
    pattern = re.compile(source.config["link_pattern"])
    title_pattern = re.compile(source.config["title_pattern"], re.I) if "title_pattern" in source.config else None
    limit = source.config.get("max_entries", 60)
    max_pages = min(3, max(1, int(source.config.get("max_pages", 1))))
    template = source.config.get("page_url_template")
    pages = source.config["list_urls"][:max_pages]
    if template:
        pages = pages[:1] + [template.format(page=n) for n in range(2, max_pages + 1)]

    titles: dict[str, str] = {}
    seen: set[str] = set()
    for number, list_url in enumerate(pages, 1):
        res = fetcher.get(list_url, delay=source.crawl_delay_s)
        tree = lxml_html.fromstring(res.text)
        links: set[str] = set()
        for a in tree.xpath("//a[@href]"):
            url = normalize_url(urljoin(res.final_url, a.get("href")))
            if not pattern.search(url):
                continue
            links.add(url)
            title = nfc(squash_ws(a.text_content() or ""))
            # Short names such as SPEAK are valid headings, unlike generic action links.
            if title.casefold() in _ACTION_LABELS:
                title = ""
            if title_pattern and not title_pattern.search(title):
                continue
            # Image links often precede the heading. Preserve listing order even for untitled cards.
            if url not in titles or len(title) > len(titles[url]):
                titles[url] = title
        if len(titles) >= limit or number == len(pages):
            break
        if template:
            # A page of non-contest posts can precede real calls. Stop on repeated links or a
            # previously synced page, not simply because the title filter matched nothing.
            candidates = links.intersection(titles) or links
            fresh = candidates - seen
            if not fresh or (known_urls and fresh <= known_urls(fresh)):
                break
            seen.update(links)
    return [Entry(url, title or None, None) for url, title in titles.items()][:limit]


def _sitemap(fetcher: Fetcher, source: Source) -> list[Entry]:
    pattern = re.compile(source.config.get("link_pattern", "."))
    res = fetcher.get(source.config["sitemap_url"], delay=source.crawl_delay_s)
    root = etree.fromstring(res.body, parser=etree.XMLParser(resolve_entities=False, no_network=True))
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    out = []
    for node in root.findall("s:url", ns):
        loc = node.findtext("s:loc", namespaces=ns)
        if not loc or not pattern.search(loc):
            continue
        lastmod = node.findtext("s:lastmod", namespaces=ns)
        published = None
        if lastmod:
            try:
                published = datetime.fromisoformat(lastmod.replace("Z", "+00:00"))
                published = published.astimezone(UTC) if published.tzinfo else published.replace(tzinfo=UTC)
            except ValueError:
                published = None
        out.append(Entry(normalize_url(loc), None, published))
    out.sort(key=lambda e: e.published_at or datetime.min.replace(tzinfo=UTC), reverse=True)
    return out[: source.config.get("max_entries", 60)]


def list_entries(fetcher: Fetcher, source: Source, *, known_urls: KnownURLs | None = None) -> list[Entry]:
    if source.access_method == "html_list":
        return _html_list(fetcher, source, known_urls)
    if source.access_method == "rss":
        return _rss(fetcher, source)
    if source.access_method == "sitemap":
        return _sitemap(fetcher, source)
    return []
