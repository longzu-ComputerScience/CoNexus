"""Turn fetched bytes into a ParsedDocument: main text, metadata, JSON-LD events and classified links."""

from __future__ import annotations

import io
import json
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from urllib.parse import urljoin, urlsplit

import trafilatura
from dateutil import parser as dateparser
from lxml import html as lxml_html

from conexus.ingestion.fetch import FetchResult
from conexus.text import fold, nfc, squash_ws

MAX_TEXT_CHARS = 60_000

_REG_HOSTS = (
    "forms.gle",
    "docs.google.com/forms",
    "typeform.com",
    "forms.office.com",
    "jotform",
    "tally.so",
    "airtable.com",
    "eventbrite",
    "luma.com",
    "lu.ma",
    "devpost.com",
)
_REG_WORDS = (
    "dang ky",
    "register",
    "registration",
    "apply",
    "enter competition",
    "enter the competition",
    "sign up",
    "link dang ky",
    "form dang ky",
    "nop ho so",
    "dang ki",
)
_RULES_WORDS = ("the le", "rules", "quy che", "dieu le", "booklet", "guideline", "handbook", "terms")


@dataclass
class Link:
    url: str
    text: str
    context: str = ""


@dataclass
class ParsedDocument:
    url: str
    title: str | None
    text: str
    published_at: datetime | None
    language: str | None
    site_name: str | None = None
    jsonld_events: list[dict] = field(default_factory=list)
    registration_links: list[Link] = field(default_factory=list)
    rules_links: list[Link] = field(default_factory=list)
    links: list[Link] = field(default_factory=list)
    kind: str = "html"
    # Cover image the page declares for itself (Open Graph / Twitter card / schema.org Event). Only a candidate for
    # a moderator: the page's own metadata does not grant a right to reuse the image.
    image_url: str | None = None
    sections: dict[str, list[str]] = field(default_factory=dict)


def _to_dt(value) -> datetime | None:
    if not value:
        return None
    try:
        dt = dateparser.parse(str(value))
    except (ValueError, OverflowError):
        return None
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _jsonld_events(tree) -> list[dict]:
    events = []
    for node in tree.xpath('//script[@type="application/ld+json"]/text()'):
        try:
            data = json.loads(node)
        except (json.JSONDecodeError, TypeError):
            continue
        stack = data if isinstance(data, list) else [data]
        while stack:
            item = stack.pop()
            if not isinstance(item, dict):
                continue
            if "@graph" in item and isinstance(item["@graph"], list):
                stack.extend(item["@graph"])
            types = item.get("@type")
            types = types if isinstance(types, list) else [types]
            if any(t in ("Event", "EducationEvent", "BusinessEvent", "Hackathon") for t in types if t):
                events.append(item)
    return events


def _classify_links(tree, base_url: str) -> tuple[list[Link], list[Link], list[Link]]:
    all_links, reg, rules = [], [], []
    seen = set()
    for a in tree.xpath("//body//a[@href]"):
        href = a.get("href", "").strip()
        if not href or href.startswith(("#", "javascript:", "mailto:", "tel:")):
            continue
        url = urljoin(base_url, href)
        if urlsplit(url).scheme not in ("http", "https") or url in seen:
            continue
        seen.add(url)
        text = squash_ws(a.text_content() or "")[:200]
        blocks = a.xpath("ancestor::*[self::p or self::li or self::td][1]")
        context = squash_ws(blocks[0].text_content()) if blocks and len(blocks[0].xpath(".//a[@href]")) == 1 else ""
        link = Link(url=url, text=text, context=context if len(context) <= 280 else "")
        all_links.append(link)
        ftext, furl = fold(text), url.lower()
        # A registration *word* only counts in a short call-to-action anchor ("Đăng ký tại đây"); a long anchor
        # is a headline of some other post ("Chính thức mở đơn đăng ký ...") and must not become a form URL.
        if any(h in furl for h in _REG_HOSTS) or (len(text) <= 60 and any(w in ftext for w in _REG_WORDS)):
            reg.append(link)
        rules_context = fold(context) if len(context) <= 200 else ""
        if (
            any(w in ftext for w in _RULES_WORDS)
            or re.match(r"^(?:the le|quy che|official rules)\b", rules_context)
            or (furl.endswith(".pdf") and re.search(r"(?:the[-_]le|rules|handbook)", furl))
        ):
            rules.append(link)
    return all_links, reg, rules


# File names that are not a competition's own poster: site chrome, a site-wide default share image ("thumbnail.png"),
# and news-photo crops ("...-crop-1795...jpg" on Vietnamese news CDNs). Measured on the 42 declared images collected
# by 2026-12-03 (eval/gold/image_candidates.yaml): the two added patterns remove 3 non-posters and no poster.
_NOT_A_POSTER = re.compile(
    r"(logo|favicon|icon|avatar|placeholder|default|blank|sprite)[^/]*$|\.svg(\?|$)|(^|/)thumbnail\.\w+$|-crop-\d",
    re.I,
)


def _declared_image(tree, events: list[dict], base_url: str) -> str | None:
    candidates = [
        *tree.xpath('//meta[@property="og:image" or @property="og:image:secure_url"]/@content'),
        *tree.xpath('//meta[@name="twitter:image" or @name="twitter:image:src"]/@content'),
    ]
    for ev in events:
        img = ev.get("image")
        img = img[0] if isinstance(img, list) and img else img
        img = img.get("url") if isinstance(img, dict) else img
        if isinstance(img, str):
            candidates.insert(0, img)
    for raw in candidates:
        url = urljoin(base_url, raw.strip())
        if url.startswith("https://") and len(url) <= 600 and not _NOT_A_POSTER.search(urlsplit(url).path):
            return url
    return None


def _guess_language(text: str) -> str:
    sample = text[:3000]
    vi_chars = len(re.findall(r"[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]", sample.lower()))
    return "vi" if vi_chars > 15 else "en"


_SECTION_FIELDS = {
    "eligibility": "target_participants",
    "who can enter": "target_participants",
    "doi tuong du thi": "target_participants",
    "doi tuong tham gia": "target_participants",
    "submissions include": "deliverables",
    "evaluation criteria": "judging_criteria",
    "submission requirements": "deliverables",
    "bai du thi gom": "deliverables",
    "judging criteria": "judging_criteria",
    "tieu chi cham diem": "judging_criteria",
    "competition objective": "overview",
    "muc tieu cuoc thi": "overview",
}


def line_sections(text: str) -> dict[str, list[str]]:
    """Read bounded lists and paragraphs from the main text when DOM roles are unavailable (PDF or bold labels).
    Repeated labels may belong to different tracks. Never merge their requirements."""
    fields = {}
    seen = set()
    lines = text.splitlines()
    for i, line in enumerate(lines):
        label = re.sub(r"^\s*(?:[IVX]+|\d+)[.)]\s+", "", line, flags=re.I).strip().rstrip(":")
        name = _SECTION_FIELDS.get(fold(label.split("(")[0]).strip())
        if not name:
            continue
        if name in seen:
            fields.pop(name, None)
            continue
        seen.add(name)
        blocks = []
        for item in lines[i + 1 :]:
            if not item.strip():
                continue
            bullet = re.match(r"^\s*[-•+]\s+(.+)$", item)
            if not bullet:
                if not blocks and len(item) <= 280 and item.rstrip().endswith((".", "!", "?")):
                    # Accept a prose paragraph only if the next nonblank line is another section or EOF.
                    blocks.append(item.strip())
                    continue
                if blocks and not (
                    item.rstrip().endswith(":")
                    or re.match(r"^(?:[IVX]+|\d+)[.)]\s", item)
                    or fold(item)
                    in {*_SECTION_FIELDS, "key dates", "timeline", "prizes", "rules", "contact", "schedule"}
                ):
                    blocks = []
                break
            blocks.append(bullet[1].strip())
        if blocks and sum(map(len, blocks)) <= 280:
            if "(" in label:
                blocks.insert(0, label)
            fields[name] = blocks
    return fields


def _field_sections(tree, article: str) -> dict[str, list[str]]:
    """Only simple sibling blocks under an explicit heading in the extracted article.
    Reject ambiguous repeated sections (often multiple tracks), nested headings and mixed tables."""
    sections = {}
    seen = set()
    article = squash_ws(article)
    for heading in tree.xpath("//h2|//h3|//h4"):
        role = _SECTION_FIELDS.get(fold(squash_ws(heading.text_content())).strip(" :?"))
        if not role:
            continue
        if role in seen:
            sections.pop(role, None)
            continue
        seen.add(role)
        blocks = []
        for node in heading.itersiblings():
            if node.tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
                break
            if not isinstance(node.tag, str):
                continue
            if node.tag not in ("p", "ul", "ol") or node.xpath(".//table|.//form|.//script|.//ul|.//ol"):
                blocks = []
                break
            for block in node.xpath("./li") if node.tag in ("ul", "ol") else [node]:
                content = squash_ws(block.text_content())
                if content:
                    blocks.append(content)
        if blocks and all(b in article for b in blocks):
            sections[role] = blocks
    return sections


def parse_html(res: FetchResult) -> ParsedDocument:
    raw = res.text
    tree = lxml_html.fromstring(raw) if raw.strip() else None
    text = (
        trafilatura.extract(raw, url=res.final_url, favor_recall=True, include_tables=True, include_comments=False)
        or ""
    )
    meta = trafilatura.extract_metadata(raw, default_url=res.final_url)
    title = nfc(meta.title) if meta and meta.title else None
    published = _to_dt(meta.date) if meta and meta.date else None
    site_name = meta.sitename if meta else None
    events, links, reg, rules, image = [], [], [], [], None
    if tree is not None:
        events = _jsonld_events(tree)
        links, reg, rules = _classify_links(tree, res.final_url)
        image = _declared_image(tree, events, res.final_url)
        if not title:
            t = tree.findtext(".//title")
            title = squash_ws(t) if t else None
    text = nfc(text)[:MAX_TEXT_CHARS]
    return ParsedDocument(
        url=res.url,
        title=title,
        text=text,
        published_at=published,
        language=_guess_language(text),
        site_name=site_name,
        jsonld_events=events,
        registration_links=reg,
        rules_links=rules,
        links=links,
        image_url=image,
        sections={**line_sections(text), **(_field_sections(tree, text) if tree is not None else {})},
    )


_LINE_KEEP_AFTER = re.compile(r"[.:;!?)\]”\"]\s*$")
_LINE_STARTS_BLOCK = re.compile(r"^\s*(?:[-•+*–]|\d{1,2}(?:\.\d{1,2})*[.)]\s|[IVX]{1,4}\.\s|[a-zđ]\)\s|Điều\s+\d)")


def reflow_pdf_text(text: str) -> str:
    """Undo the hard line wraps of PDF text extraction so a sentence is one line again.

    A line break is kept after sentence punctuation, before a list marker or numbered heading, and around
    all-caps heading lines; every other break becomes a space ("tối\nđa 05 người" -> "tối đa 05 người").
    """
    lines = [ln.rstrip() for ln in text.splitlines()]
    out: list[str] = []
    for ln in lines:
        stripped = ln.strip()
        if not stripped:
            if out and out[-1] != "":
                out.append("")
            continue
        if not out or out[-1] == "":
            out.append(stripped)
            continue
        prev = out[-1]
        if (
            _LINE_KEEP_AFTER.search(prev)
            or _LINE_STARTS_BLOCK.match(stripped)
            or _is_heading(prev)
            or _is_heading(stripped)
        ):
            out.append(stripped)
        else:
            out[-1] = f"{prev} {stripped}"
    return "\n".join(out)


def _is_heading(line: str) -> bool:
    letters = [c for c in line if c.isalpha()]
    return len(letters) >= 4 and sum(c.isupper() for c in letters) / len(letters) > 0.8


def parse_pdf(res: FetchResult) -> ParsedDocument:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(res.body))
        if len(reader.pages) > 60:
            raise ValueError("PDF has too many pages")
        parts = [(page.extract_text() or "") for page in reader.pages]
    except (PdfReadError, ValueError) as exc:
        raise ValueError(f"cannot read PDF: {exc}") from exc
    text = reflow_pdf_text(nfc("\n".join(parts)))[:MAX_TEXT_CHARS]
    meta_title = (reader.metadata.title if reader.metadata else None) or None
    first_line = next((ln.strip() for ln in text.splitlines() if len(ln.strip()) > 10), None)
    return ParsedDocument(
        url=res.url,
        title=meta_title or first_line,
        text=text,
        published_at=None,
        language=_guess_language(text),
        kind="pdf",
        sections=line_sections(text),
    )


def parse_plain_text(text: str, url: str, title: str | None = None) -> ParsedDocument:
    text = nfc(text)[:MAX_TEXT_CHARS]
    first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), None)
    return ParsedDocument(
        url=url, title=title or first_line, text=text, published_at=None, language=_guess_language(text), kind="text"
    )


def parse(res: FetchResult) -> ParsedDocument:
    ctype = res.content_type.split(";")[0].strip()
    if ctype == "application/pdf" or res.body[:5] == b"%PDF-":
        return parse_pdf(res)
    if ctype == "text/plain":
        return parse_plain_text(res.text, res.final_url)
    return parse_html(res)
