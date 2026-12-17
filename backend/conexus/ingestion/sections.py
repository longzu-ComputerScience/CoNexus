"""Recover public rules/FAQ tabs and preserve row boundaries on a single event page."""

from __future__ import annotations

import json
import re
from dataclasses import replace

from lxml import etree, html

from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import ParsedDocument
from conexus.text import fold

_BLOCKS = "//h1|//h2|//h3|//h4|//li|//p|//tr|//dt|//dd"
_WRAPPERS = {
    "props",
    "pageprops",
    "data",
    "page",
    "event",
    "contest",
    "competition",
    "contestpage",
    "eventpage",
    "competitionpage",
    "attributes",
}
_MARKUP = {"ruleshtml", "regulationshtml", "guidelineshtml", "faqhtml", "requirementshtml"}
_CONTACT = re.compile(r"@|https?://|www\.|facebook|zalo|liên hệ|điện thoại|(?:\d[\s.-]?){9,}|ignore previous", re.I)


def _clean(s: str) -> str:
    return " ".join(s.split())


def _tree(markup):
    try:
        return html.fromstring(markup, parser=html.HTMLParser(no_network=True, recover=True))
    except (ValueError, etree.LxmlError):
        return None


def _rows(tree, *, tables_only=False):
    for el in tree.xpath("//tr" if tables_only else _BLOCKS)[:600]:
        if el.xpath("ancestor::nav|ancestor::footer|ancestor::aside|ancestor::tr|ancestor::li|ancestor::template"):
            continue
        if el.tag == "tr":
            cells = [_clean(c.text_content()) for c in el.xpath("./th|./td")]
            if 2 <= len(cells) <= 6 and all(cells):
                yield "| " + " | ".join(cells) + " |"
        elif line := _clean(el.text_content()):
            yield line


def _tabs(data: dict, depth=0):
    if not isinstance(data, dict) or depth > 5:
        return
    for key, value in list(data.items())[:100]:
        key = key.lower()
        if key in _WRAPPERS and isinstance(value, dict):
            yield from _tabs(value, depth + 1)
        elif key in _MARKUP and isinstance(value, str) and len(value) <= 100_000:
            tree = _tree(value)
            if tree is not None:
                yield from _rows(tree)
        elif key in ("faq", "faqs", "mainentity") and isinstance(value, list):
            if key == "mainentity" and data.get("@type") != "FAQPage":
                continue
            for item in value[:30]:
                if not isinstance(item, dict):
                    continue
                q = item.get("question") or item.get("name")
                a = item.get("answer") or item.get("acceptedAnswer")
                if isinstance(a, dict):
                    a = a.get("text")
                if isinstance(q, str) and isinstance(a, str) and len(q + a) <= 1200:
                    tree = _tree(f"<div>{q} {a}</div>")
                    if tree is not None:
                        yield _clean(tree.text_content())


def expand(page: ParsedDocument, response: FetchResult) -> ParsedDocument:
    """No JS, linked fetches, user lists or traversal of other events in recommendation arrays."""
    if page.kind != "html" or len(page.jsonld_events) > 1:
        return page
    tree = _tree(response.text)
    if tree is None:
        return page
    extra = list(_rows(tree, tables_only=True))
    scripts = tree.xpath('//script[@type="application/json" or @type="application/ld+json"]/text()')
    for body in scripts[:10]:
        if len(body) > 1_000_000:
            continue
        try:
            data = json.loads(body)
        except (ValueError, RecursionError):
            continue
        extra.extend(_tabs(data))
    lines = dict.fromkeys(s.strip() for s in page.text.splitlines() if s.strip())
    for row in extra:
        if len(row) <= 1200 and not _CONTACT.search(row):
            lines.setdefault(row, None)
    return replace(page, text="\n".join(lines)[:90_000])


def context(page: ParsedDocument) -> ParsedDocument:
    """Keep the lead and complete relevant lines together within the existing reader budget."""
    lines = []
    remaining = 15000
    for line in page.text.splitlines():
        if not 12 <= len(line) <= 1200 or _CONTACT.search(line) or len(line) > remaining:
            continue
        if len(lines) > 8 and not re.search(
            r"du thi|san pham|doi tuong|thi sinh|giai |tieu chi|diem|vong |ban giam|tham gia|"
            r"student|eligib|submit|entry|entries|format|require|judg|prize|award|criteria|score|"
            r"voting|deadline|\b\d{1,2} \d{1,2} 20\d\d\b",
            fold(line),
        ):
            continue
        lines.append(line)
        remaining -= len(line) + 1
    title = page.title if page.title and not _CONTACT.search(page.title) else None
    return replace(
        page, title=title, text="\n".join(lines), links=[], rules_links=[], registration_links=[], jsonld_events=[]
    )
