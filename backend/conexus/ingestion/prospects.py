"""Record leads, never permission. Only public-looking destinations, no forms, queries or pasted submissions."""

import re
from urllib.parse import urlsplit

from conexus.ingestion import policy
from conexus.ingestion.extract import clean_link
from conexus.ingestion.fetch import BlockedByPolicy, normalize_url
from conexus.ingestion.parse import ParsedDocument
from conexus.text import fold

_UNSUITABLE = re.compile(
    r"(?:^|\.)(?:facebook\.com|fb\.me|fb\.com|instagram\.com|linkedin\.com|youtube\.com|"
    r"google\.com|forms\.gle|jotform\.com|bit\.ly|tinyurl\.com|zalo\.me|tiktok\.com|x\.com)$"
)
_EVIDENCE = re.compile(
    r"\b(?:the le|quy che|thong tin chi tiet|xem chi tiet|chi tiet cuoc thi|official|faq|rules|guidelines|"
    r"website|ban to chuc|trang chu|thong bao|cuoc thi|contest|challenge|hackathon|competition)\b"
)


def public_link(raw: str) -> str | None:
    try:
        url = normalize_url(clean_link(raw) or "")
        parts = urlsplit(url)
        host = policy.hostname(url)
    except (BlockedByPolicy, ValueError, UnicodeError):
        return None
    if (
        parts.scheme != "https"
        or parts.netloc != host
        or parts.query
        or len(url) > 500
        or not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", host)
        or _UNSUITABLE.search(host)
        or re.search(r"(?i)(?:login|password|token|oauth|unsubscribe|/account|/admin|/forms?/|/share/)", url)
    ):
        return None
    return url


def evidence_links(page: ParsedDocument) -> list[str]:
    """A bounded part of this article, not the site's menu or other articles."""
    out = []
    for link in page.links[:150]:
        if not link.context or not (url := public_link(link.url)):
            continue
        if not (_EVIDENCE.search(fold(link.context)) or url.lower().endswith(".pdf")):
            continue
        if policy.hostname(url) == policy.hostname(page.url) and link not in page.rules_links:
            continue
        if url not in out:
            out.append(url)
        if len(out) == 5:
            break
    return out
