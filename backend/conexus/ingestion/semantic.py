"""Evidence-grounded semantic reading of one competition document (overview, eligibility logic, milestones, entry
resources, prizes, deliverables, judging criteria).

A language model proposes claims; nothing it says is accepted on its word. Every claim carries a quote copied from the
page, and a deterministic validator checks that the quote is in the page and actually states the value: the day and
month of a date, the digits of an amount, a team size or an age, the names in an institution list. Links are chosen
by number from the page's own links, so the model cannot invent a URL. The overview is written from claims the model
selected first (content selection), then checked as a whole: every number and proper name in it must occur in the
page, it must not repeat the deadline, fee or team size, and promotional filler is rejected.

The result is a list of accepted claims merged into the rules extraction (`apply`), so reconciliation, provenance,
manual-edit protection and review keep working unchanged. Results are cached per document content hash and prompt
version in SourceDocument.extraction["semantic"], so a page is read by the model once.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field
from datetime import date

from conexus.ingestion.extract import Extraction, clean_link, detect_cities
from conexus.ingestion.parse import ParsedDocument
from conexus.text import fold, nfc

VERSION = "semantic-v2"
METHOD = "semantic-v2"
MAX_CHARS = 16000
MAX_LINKS = 60

LEVELS = ("high_school", "college", "undergraduate", "graduate", "any")
CONDITION_KINDS = (
    "student_status",
    "alumni_of",
    "institution_in",
    "city_in",
    "study_year_range",
    "age_range",
    "nationality",
    "discipline_in",
    "other",
)
MILESTONE_KINDS = (
    "registration_open",
    "registration_deadline",
    "submission_deadline",
    "round",
    "evaluation",
    "announcement",
    "event",
    "training",
)
DATE_STATUS = ("planned", "tentative", "rescheduled", "actual")
MODES = ("online", "offline", "hybrid", "unknown")

SYSTEM = """You read one web page or document about a student competition and record what it states, as JSON.
Rules:
- Use only what this page states. Never guess, compute, or use outside knowledge. If something is not stated, leave
  it out (empty list or null). An empty answer is better than a wrong one.
- Every claim has "quote": a passage copied character for character from the page that states it (10-300 chars).
- Links: the page's links are numbered [L1], [L2]... Refer to them only by number in "links". Never write a URL.
- Write descriptive text ("point", "description", "activities", "deliverables", "text", "overview") in natural,
  plain Vietnamese, even when the page is in English. Keep proper names (organisations, programmes, places) exactly
  as written on the page; do not translate them.

overview_points: 3-6 facts that explain what this competition is, chosen from: what participants do or make
  (the kind of entry or project); the themes, fields or tracks (name them all when the page lists them); who
  organises it (main organiser and real co-organisers, not sponsors or media partners); its purpose or the problem
  it addresses; the programme or series it belongs to; a distinctive benefit stated on the page (mentoring,
  training, incubation, publication, travel...). Not deadlines, fees, team size, prize amounts or eligibility;
  those are shown elsewhere.
overview: 2-4 sentences in Vietnamese, written in your own words from overview_points, informative and neutral like
  an encyclopedia entry: first what the competition is and who runs it, then what participants work on (themes),
  then what makes it distinctive. Do not copy promotional wording from the page: no "sân chơi", "bứt phá", "ươm mầm",
  "kiến tạo", "cơ hội vàng", "hấp dẫn", "tỏa sáng", "khẳng định bản lĩnh". Do not start with "Đây là". No dates,
  fees, team size or prize amounts.

eligibility.audiences: the alternative groups of people who may enter. If anyone in ANY group may enter, list each
  group separately (e.g. "students of any university OR alumni of school X" is two audiences). Conditions inside one
  audience must ALL hold, and every restriction stated for that group must appear as a condition: where they study
  or live, which institutions, year of study, age, field of study. Condition kinds:
  student_status (values: high_school, college, undergraduate, graduate, any), alumni_of (values: institution
  names), institution_in (values: institution names; only when entry is limited to those institutions),
  city_in (values: cities or provinces where they must study/live), study_year_range (min/max year of study),
  age_range (min/max age in years), nationality (values), discipline_in (values: fields of study), other (text).
  Use "other" only for a real restriction on the person that no other kind expresses. A broad audience that admits
  everyone in a category ("thanh thiếu niên, học sinh, sinh viên và những người yêu thích...", "anyone") is
  student_status with value any, or no condition at all. Requirements about the entry itself (language, format,
  originality) are not eligibility; put them in deliverables.
eligibility.team_rules: conditions on a team as a whole (members ratio, at least one member must..., all members
  must..., mixed schools). eligibility.exclusions: who may NOT enter.
milestones: every dated step on the page. kind: registration_open, registration_deadline (last day to register),
  submission_deadline (last day to submit work, when distinct from registration), round (a competition round),
  evaluation (judging period), announcement (results), event (ceremony, workshop), training.
  A registration period "from A to B" is ONE registration_deadline milestone with start=A and end=B; use
  registration_open only when the page gives an opening date alone. Do not turn the date of a side activity (a
  quiz, a workshop, a document check) into the date of a round.
  start/end as YYYY-MM-DD (a single day: end only). If the page gives no year, use the year implied by the page's
  other dates. time: HH:MM only if stated. timezone only if stated (e.g. "GMT", "GMT+7").
  status: actual (the page reports it happened), tentative (expected, dự kiến), rescheduled, otherwise planned.
  activities: what happens in this step (short Vietnamese). deliverables: what participants must submit or bring in
  this step, with any stated format or length limit. links: numbers of forms, templates or documents for this step.
registration: each way to register, with the audience it is for when the page says so, and its link number.
prizes.tiers: only prize levels the page names; count = number of such prizes if stated; value = amount exactly as
  written with currency; benefits = non-cash items. prizes.total = total prize value only if the page states a total.
deliverables / judging_criteria: what the final entry consists of and how it is judged, when stated for the
  competition as a whole (per-round requirements go in milestones)."""


def _q() -> dict:
    return {"type": "string"}


def _nullable(t: str) -> dict:
    return {"type": [t, "null"]}


SCHEMA = {
    "type": "object",
    "properties": {
        "competition_name": _q(),
        "overview_points": {
            "type": "array",
            "items": {"type": "object", "properties": {"point": _q(), "quote": _q()}, "required": ["point", "quote"]},
        },
        "overview": _q(),
        "eligibility": {
            "type": "object",
            "properties": {
                "audiences": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "description": _q(),
                            "quote": _q(),
                            "conditions": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "kind": {"type": "string", "enum": list(CONDITION_KINDS)},
                                        "values": {"type": "array", "items": _q()},
                                        "min": _nullable("integer"),
                                        "max": _nullable("integer"),
                                        "text": _q(),
                                    },
                                    "required": ["kind", "values", "min", "max", "text"],
                                },
                            },
                        },
                        "required": ["description", "quote", "conditions"],
                    },
                },
                "team_rules": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"text": _q(), "quote": _q()},
                        "required": ["text", "quote"],
                    },
                },
                "exclusions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"text": _q(), "quote": _q()},
                        "required": ["text", "quote"],
                    },
                },
            },
            "required": ["audiences", "team_rules", "exclusions"],
        },
        "milestones": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": list(MILESTONE_KINDS)},
                    "name": _q(),
                    "start": _nullable("string"),
                    "end": _nullable("string"),
                    "time": _nullable("string"),
                    "timezone": _nullable("string"),
                    "status": {"type": "string", "enum": list(DATE_STATUS)},
                    "mode": {"type": "string", "enum": list(MODES)},
                    "location": _nullable("string"),
                    "activities": _nullable("string"),
                    "deliverables": _nullable("string"),
                    "links": {"type": "array", "items": {"type": "integer"}},
                    "quote": _q(),
                },
                "required": ["kind", "name", "start", "end", "time", "status", "mode", "links", "quote"],
            },
        },
        "registration": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"audience": _nullable("string"), "link": {"type": "integer"}, "quote": _q()},
                "required": ["audience", "link", "quote"],
            },
        },
        "prizes": {
            "type": "object",
            "properties": {
                "total": _nullable("string"),
                "total_quote": _nullable("string"),
                "tiers": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": _q(),
                            "count": _nullable("integer"),
                            "value": _nullable("string"),
                            "benefits": _nullable("string"),
                            "track": _nullable("string"),
                            "quote": _q(),
                        },
                        "required": ["name", "count", "value", "benefits", "quote"],
                    },
                },
            },
            "required": ["total", "tiers"],
        },
        "deliverables": {
            "type": "array",
            "items": {"type": "object", "properties": {"text": _q(), "quote": _q()}, "required": ["text", "quote"]},
        },
        "judging_criteria": {
            "type": "array",
            "items": {"type": "object", "properties": {"text": _q(), "quote": _q()}, "required": ["text", "quote"]},
        },
    },
    "required": [
        "competition_name",
        "overview_points",
        "overview",
        "eligibility",
        "milestones",
        "registration",
        "prizes",
        "deliverables",
        "judging_criteria",
    ],
}


# ----------------------------------------------------------------------------------------------------- page input
_NAV = re.compile(r"^(trang chủ|home|giới thiệu|liên hệ|tin tức|đăng nhập|login|english|tiếng việt)$", re.I)


def page_links(doc: ParsedDocument) -> list[tuple[str, str]]:
    """(url, label) of links worth offering the model: those with surrounding text, deduplicated, navigation out."""
    out, seen = [], set()
    for link in doc.links:
        url = clean_link(link.url)
        if not url or url in seen or not url.startswith("http"):
            continue
        context = (link.context or "").strip()
        label = (link.text or "").strip()
        if _NAV.match(label) or (not context or context == label) and not re.search(r"\.pdf$|forms|drive|docs\.", url):
            continue
        seen.add(url)
        out.append((url, (context or label)[:160]))
        if len(out) >= MAX_LINKS:
            break
    return out


def usable_link(url: str, page_url: str | None = None) -> bool:
    """A link a student can act on: not a site's internal endpoint (Cloudflare's e-mail obfuscation is a link to
    "/cdn-cgi/l/email-protection", not a form), not the page itself."""
    from urllib.parse import urlsplit

    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or "/cdn-cgi/" in parts.path:
        return False
    if page_url:
        here = urlsplit(page_url)
        if (parts.netloc, parts.path.rstrip("/")) == (here.netloc, here.path.rstrip("/")):
            return False
    return True


def page_input(doc: ParsedDocument, reference: date) -> tuple[str, list[tuple[str, str]]]:
    links = page_links(doc)
    listing = "\n".join(f"[L{i + 1}] {label}" for i, (_, label) in enumerate(links)) or "(none)"
    text = f"Page title: {doc.title or ''}\nPage reference date: {reference.isoformat()}\n\nPage text:\n"
    text += doc.text[:MAX_CHARS] + f"\n\nLinks on the page:\n{listing}"
    return text, links


# ------------------------------------------------------------------------------------------------------ validation
def _n(text: str | None) -> str:
    return re.sub(r"\s+", " ", nfc(text or "")).strip().lower()


def quote_in_page(quote: str, page_n: str) -> bool:
    """The quote, or each part of it around an ellipsis, occurs in the page (whitespace and case normalised)."""
    # A link marker ("[L2]") is our own numbering of the page's links, not page text.
    quote = re.sub(r"\s*\[L\d+\]", "", quote or "")
    parts = [p.strip(" .,;:-–") for p in re.split(r"\.\.\.|…", _n(quote))]
    parts = [p for p in parts if p]
    return bool(parts) and sum(len(p) for p in parts) >= 8 and all(p in page_n for p in parts)


def _day_in(d: date, text: str) -> bool:
    """The quote states this day of this month together: "05/12", "5-12", a range "01-25/12", "ngày 5 tháng 12",
    "5 Dec" or "Dec 5". A day and a month found in unrelated places of the quote do not count."""
    t = _n(text).lower()
    day = rf"(?<!\d)0?{d.day}"
    month = rf"0?{d.month}(?!\d)"
    mon = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")[d.month - 1]
    patterns = (
        rf"{day}\s*[/.\-]\s*{month}",
        rf"{day}\s*(?:[-–,]|đến|và|to|and)\s*(?:ngày\s*)?\d{{1,2}}\s*[/.\-]\s*{month}",
        rf"{day}\s*(?:[-–,]|đến|và|to|and)\s*(?:ngày\s*)?\d{{1,2}}\s+tháng\s*{month}",
        rf"{mon}[a-z]*\.?\s+\d{{1,2}}\s*(?:[-–]|to|and)\s*0?{d.day}(?!\d)",
        rf"{day}\s+tháng\s*{month}",
        rf"{day}(?:st|nd|rd|th)?\s+(?:of\s+)?{mon}",
        rf"{mon}[a-z]*\.?\s+0?{d.day}(?!\d)",
        rf"{d.year}-0?{d.month}-0?{d.day}(?!\d)",
    )
    return any(re.search(p, t) for p in patterns)


def _iso(v) -> date | None:
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def _digits(text: str) -> list[str]:
    return re.findall(r"\d+", (text or "").replace(".", "").replace(",", ""))


_PROMO = re.compile(
    r"sân chơi|bứt phá|ươm mầm|kiến tạo|cơ hội vàng|hấp dẫn|đầy tiềm năng|không thể bỏ lỡ|hãy cùng|"
    r"tỏa sáng|khẳng định bản lĩnh|giới hạn bản thân|^đây là",
    re.I,
)
_OVERVIEW_REPEATS = re.compile(
    r"hạn đăng ký|lệ phí|miễn phí|tối đa \d+ (?:người|thành viên)|\d{1,2}/\d{1,2}/\d{4}", re.I
)


# Words that are part of many organisation and place names; a translated or abbreviated name made of these and of
# words found on the page is accepted ("Trường Đại học Tôn Đức Thắng" for "TDTU" pages that also say "Tôn Đức Thắng").
_GENERIC = set(
    [
        "truong",
        "dai",
        "hoc",
        "vien",
        "hoc",
        "cao",
        "dang",
        "khoa",
        "trung",
        "tam",
        "cau",
        "lac",
        "bo",
        "clb",
        "hoi",
        "doan",
        "ban",
        "to",
        "chuc",
        "quy",
        "cong",
        "ty",
        "tap",
        "doan",
        "thanh",
        "pho",
        "tp",
        "tinh",
        "viet",
        "nam",
        "ho",
        "chi",
        "minh",
        "hcm",
        "ha",
        "noi",
        "lien",
        "hop",
        "quoc",
        "bo",
        "giao",
        "duc",
        "dao",
        "tao",
        "sinh",
        "vien",
        "thanh",
        "nien",
        "cuoc",
        "thi",
        "giai",
        "thuong",
        "chuong",
        "trinh",
        "muc",
        "tieu",
        "phat",
        "trien",
        "ben",
        "vung",
        "quoc",
        "gia",
        "quoc",
        "te",
        "chau",
        "a",
        "thai",
        "binh",
        "duong",
    ]
)


def overview_problems(text: str, page_n: str, page_fold: str) -> list[str]:
    """Why an overview cannot be published; empty when it passes."""
    problems = []
    if not 120 <= len(text) <= 900:
        problems.append("length")
    if len(re.findall(r"[.!?](?:\s|$)", text)) > 5:
        problems.append("too_many_sentences")
    if _PROMO.search(text):
        problems.append("promotional")
    if _OVERVIEW_REPEATS.search(text):
        problems.append("repeats_other_sections")
    page_digits = set(_digits(page_n))
    for d in _digits(text):
        if d not in page_digits:
            problems.append(f"unsupported_number:{d}")
    # Proper names: capitalised words or acronyms not at a sentence start must occur in the page.
    page_words = set(page_fold.split())
    for m in re.finditer(r"(?<![.!?]\s)(?<!^)\b([A-ZĐ][\w&'’-]*(?:\s+[A-ZĐ][\w&'’-]*)*)", text):
        name = fold(m.group(1))
        # Vietnamese capitalises some common nouns; accept when every distinctive word occurs in the page.
        distinctive = [w for w in name.split() if w not in _GENERIC]
        if len(name) >= 3 and name not in page_fold and not all(w in page_words for w in distinctive):
            problems.append(f"unsupported_name:{m.group(1)}")
    return problems


@dataclass
class Semantic:
    """Validated claims from one document, plus what was rejected and why (kept for evaluation and review)."""

    overview: str | None = None
    overview_points: list[dict] = field(default_factory=list)
    audiences: list[dict] = field(default_factory=list)
    team_rules: list[dict] = field(default_factory=list)
    exclusions: list[dict] = field(default_factory=list)
    milestones: list[dict] = field(default_factory=list)
    registration: list[dict] = field(default_factory=list)
    prize_tiers: list[dict] = field(default_factory=list)
    prize_total: str | None = None
    deliverables: list[dict] = field(default_factory=list)
    judging_criteria: list[dict] = field(default_factory=list)
    competition_name: str | None = None
    rejected: list[dict] = field(default_factory=list)
    usage: dict = field(default_factory=dict)
    # The model's answer as returned, so a stricter validator can be re-run without asking again.
    raw: dict = field(default_factory=dict)

    def as_json(self) -> dict:
        return {k: v for k, v in self.__dict__.items()}

    @classmethod
    def from_json(cls, data: dict) -> Semantic:
        return cls(**{k: v for k, v in data.items() if k in cls.__dataclass_fields__})


def validate(raw: dict, doc: ParsedDocument, links: list[tuple[str, str]], reference: date) -> Semantic:
    page_n = _n(f"{doc.title or ''}\n{doc.text}")
    page_fold = fold(page_n)
    out = Semantic(competition_name=(raw.get("competition_name") or "").strip()[:200] or None)

    def reject(kind: str, item, reason: str) -> None:
        out.rejected.append({"kind": kind, "reason": reason, "item": item})

    def quoted(kind: str, item: dict) -> bool:
        if not quote_in_page(str(item.get("quote") or ""), page_n):
            reject(kind, item, "quote_not_in_page")
            return False
        return True

    def link(i) -> str | None:
        url = links[i - 1][0] if isinstance(i, int) and 1 <= i <= len(links) else None
        return url if url and usable_link(url, doc.url) else None

    # overview
    points = [p for p in raw.get("overview_points") or [] if isinstance(p, dict) and quoted("overview_point", p)]
    out.overview_points = [{"point": p["point"].strip(), "quote": p["quote"].strip()} for p in points[:6]]
    overview = re.sub(r"\s+", " ", nfc(raw.get("overview") or "")).strip()
    if overview:
        problems = overview_problems(overview, page_n, page_fold)
        if len(out.overview_points) < 2:
            problems.append("too_few_supported_points")
        if problems:
            reject("overview", overview, ",".join(problems))
        else:
            out.overview = overview

    # eligibility
    elig = raw.get("eligibility") or {}
    for aud in elig.get("audiences") or []:
        if not isinstance(aud, dict) or not quoted("audience", aud):
            continue
        quote_n = _n(aud["quote"])
        conditions = []
        for c in aud.get("conditions") or []:
            kind = c.get("kind")
            if kind not in CONDITION_KINDS:
                reject("condition", c, "unknown_kind")
                continue
            nums = [x for x in (c.get("min"), c.get("max")) if x is not None]
            if kind in ("study_year_range", "age_range") and (
                not nums or not all(re.search(rf"(?<!\d){n}(?!\d)", quote_n) for n in nums)
            ):
                # "năm nhất", "năm cuối" are words, not digits: accept year-of-study words.
                words = {1: "nhất", 2: "hai", 3: "ba", 4: "tư", 5: "năm"}
                if not (kind == "study_year_range" and all(words.get(n, "#") in quote_n for n in nums)):
                    reject("condition", c, "number_not_in_quote")
                    continue
            if kind in ("alumni_of", "institution_in", "city_in", "nationality") and not c.get("values"):
                reject("condition", c, "missing_values")
                continue
            if kind in ("alumni_of", "institution_in"):
                missing = [v for v in c["values"] if not _name_in(v, page_fold)]
                if missing:
                    reject("condition", c, "institution_not_in_page")
                    continue
            if kind == "student_status" and not set(c.get("values") or []) <= set(LEVELS):
                reject("condition", c, "unknown_level")
                continue
            conditions.append(
                {
                    "kind": kind,
                    "values": [str(v).strip() for v in c.get("values") or []][:12],
                    "min": c.get("min"),
                    "max": c.get("max"),
                    "text": (c.get("text") or "").strip()[:300],
                }
            )
        unmodelled = _unmodelled_restrictions(quote_n, conditions)
        if unmodelled:
            # The quote restricts who may enter in a way the structured conditions do not capture; keep the group
            # undecidable rather than let it read as open to everyone.
            reject("audience", aud, "restriction_not_modelled:" + ",".join(unmodelled))
            conditions.append({"kind": "other", "values": [], "min": None, "max": None, "text": aud["description"]})
        out.audiences.append(
            {
                "description": aud["description"].strip()[:300],
                "quote": aud["quote"].strip()[:400],
                "conditions": conditions,
            }
        )
    for key in ("team_rules", "exclusions"):
        for item in elig.get(key) or []:
            if isinstance(item, dict) and quoted(key, item):
                getattr(out, key).append({"text": item["text"].strip()[:300], "quote": item["quote"].strip()[:400]})

    # milestones
    for m in raw.get("milestones") or []:
        if not isinstance(m, dict) or m.get("kind") not in MILESTONE_KINDS or not quoted("milestone", m):
            continue
        start, end = _iso(m.get("start")), _iso(m.get("end"))
        if (m.get("start") and not start) or (m.get("end") and not end) or not (start or end):
            reject("milestone", m, "bad_or_missing_date")
            continue
        if start and end and end < start:
            reject("milestone", m, "end_before_start")
            continue
        if not all(_day_in(d, m["quote"]) for d in (start, end) if d):
            reject("milestone", m, "date_not_in_quote")
            continue
        t = m.get("time")
        if t and (not re.fullmatch(r"\d{1,2}:\d{2}", t) or str(int(t.split(":")[0])) not in _digits(m["quote"])):
            t = None  # a time the quote does not state is dropped, not invented
        tz = m.get("timezone")
        if tz and fold(tz) not in fold(m["quote"]):
            tz = None
        out.milestones.append(
            {
                "kind": m["kind"],
                "name": (m.get("name") or "").strip()[:120],
                "start": start.isoformat() if start else None,
                "end": end.isoformat() if end else None,
                "time": t,
                "timezone": tz,
                "status": m.get("status") if m.get("status") in DATE_STATUS else "planned",
                "mode": m.get("mode") if m.get("mode") in MODES else "unknown",
                "location": (m.get("location") or None) and m["location"].strip()[:200],
                "activities": (m.get("activities") or None) and m["activities"].strip()[:500],
                "deliverables": (m.get("deliverables") or None) and m["deliverables"].strip()[:600],
                "resources": [{"url": u, "label": links[i - 1][1]} for i in m.get("links") or [] if (u := link(i))][:6],
                "quote": m["quote"].strip()[:400],
            }
        )

    # registration resources
    page_urls = set(re.findall(r"https?://[^\s)\]>\"']+", doc.text))
    for r in raw.get("registration") or []:
        url = link(r.get("link")) if isinstance(r, dict) else None
        if not url and isinstance(r, dict):
            # A form address printed in the text rather than linked: accept it only as written on the page.
            in_quote = [u.rstrip(".,;") for u in re.findall(r"https?://[^\s)\]>\"']+", str(r.get("quote") or ""))]
            printed = [u for u in in_quote if (u in page_urls or u + "/" in page_urls) and usable_link(u, doc.url)]
            url = clean_link(printed[0]) if printed else None
        if not url:
            reject("registration", r, "unknown_link")
            continue
        if not quoted("registration", r):
            continue
        if information_only(r["quote"]):
            reject("registration", r, "information_only")
            continue
        if any(x["url"] == url for x in out.registration):
            continue
        out.registration.append(
            {"url": url, "audience": (r.get("audience") or None), "quote": r["quote"].strip()[:300]}
        )

    # prizes
    prizes = raw.get("prizes") or {}
    for tier in prizes.get("tiers") or []:
        if not isinstance(tier, dict) or not quoted("prize", tier):
            continue
        value = tier.get("value")
        if value and not all(d in _digits(tier["quote"]) for d in _digits(value)):
            reject("prize", tier, "amount_not_in_quote")
            continue
        count = tier.get("count")
        if count is not None and not re.search(rf"(?<!\d)0?{count}(?!\d)", _n(tier["quote"])):
            count = None
        out.prize_tiers.append(
            {
                "name": tier["name"].strip()[:80],
                "count": count,
                "value": value,
                "benefits": (tier.get("benefits") or None),
                "track": (tier.get("track") or None),
                "quote": tier["quote"].strip()[:400],
            }
        )
    total, tq = prizes.get("total"), prizes.get("total_quote") or ""
    if total and quote_in_page(tq, page_n) and all(d in _digits(tq) for d in _digits(total)):
        out.prize_total = total.strip()[:120]
    elif total:
        reject("prize_total", total, "unsupported_total")

    for key in ("deliverables", "judging_criteria"):
        for item in raw.get(key) or []:
            if not isinstance(item, dict) or not quoted(key, item):
                continue
            if key == "judging_criteria" and not _JUDGING_CUE.search(fold(item["quote"])):
                # A requirement is not a judging criterion unless the page says entries are judged on it.
                reject(key, item, "quote_does_not_state_judging")
                continue
            getattr(out, key).append({"text": item["text"].strip()[:400], "quote": item["quote"].strip()[:400]})
    return out


_JUDGING_CUE = re.compile(
    r"\b(tieu chi|cham diem|cham thi|danh gia|thang diem|diem|criteria|criterion|"
    r"judg\w*|evaluat\w*|scor\w*|assess\w*)\b"
)
_NAMED_SCHOOL = re.compile(r"\b(truong dai hoc|dai hoc|hoc vien|truong cao dang|university of|university)\s+[a-z]")
_ANY_SCHOOL = re.compile(
    r"\b(cac truong|cac co so|cac dai hoc|cac hoc vien|toan quoc|ca nuoc|tren the gioi|nationwide|any|all|across|"
    r"universities|colleges)\b"
)


def _named_institutions(quote: str, institutions: list[tuple[str, list[str]]]) -> list[str] | None:
    """Institutions an audience is limited to, when its wording names one and does not open entry to any school.
    Returns [] when a specific school is named but is not in the directory, None when entry is not limited."""
    f = fold(quote)
    if not _NAMED_SCHOOL.search(f) or _ANY_SCHOOL.search(f):
        return None
    found = []
    for canonical, aliases in institutions:
        for a in [canonical, *aliases]:
            fa = fold(a)
            if len(fa) >= 4 and re.search(rf"(?<!\w){re.escape(fa)}(?!\w)", f):
                found.append(canonical)
                break
    return sorted(set(found))


def _unmodelled_restrictions(quote_n: str, conditions: list[dict]) -> list[str]:
    """Restriction cues in an audience's own wording that none of its conditions represents."""
    kinds = {c["kind"] for c in conditions}
    f = fold(quote_n)
    found = []
    located = re.search(r"\b(tai|tren dia ban|thuoc|in|based in|khu vuc)\b", f)
    if detect_cities(f) and located and not kinds & {"city_in", "institution_in", "alumni_of", "other"}:
        found.append("location")
    if re.search(r"\btuoi\b|\baged?\b|\byears? old\b|\bunder \d", f) and "age_range" not in kinds:
        found.append("age")
    year_cue = re.search(r"\bnam (nhat|hai|ba|tu|cuoi|\d)\b|\b(first|second|third|final)[- ]year\b", f)
    if year_cue and not kinds & {"study_year_range", "other"}:
        found.append("study_year")
    if re.search(r"\b(chi danh cho|only|exclusively)\b", f) and not kinds - {"student_status"}:
        found.append("exclusive")
    return found


def _name_in(name: str, page_fold: str) -> bool:
    f = fold(name)
    if not f:
        return False
    if f in page_fold:
        return True
    # "Trường Đại học Tôn Đức Thắng" vs "Tôn Đức Thắng": the distinctive words must be there.
    generic = {"truong", "dai", "hoc", "cao", "dang", "university", "college", "of", "the", "khoa", "vien"}
    words = [w for w in f.split() if w not in generic]
    return bool(words) and all(w in page_fold.split() for w in words)


# ------------------------------------------------------------------------------------------------------ model call
REPAIR = """You rewrite a short Vietnamese overview of a competition so that it passes an editor's checks.
Use only the facts listed. Keep proper names exactly as they appear in the facts' quotes (do not translate names of
organisations). No promotional wording, no dates, fees, team size or prize amounts. 2-4 sentences, 150-700
characters. Answer with JSON: {"overview": "..."}"""
REPAIR_SCHEMA = {"type": "object", "properties": {"overview": {"type": "string"}}, "required": ["overview"]}


def read(provider, doc: ParsedDocument, reference: date, *, max_tokens: int = 8000) -> Semantic:
    """Ask the model and validate its answer. Raises ProviderError on provider failure."""
    from conexus.assistant.providers import ProviderError

    prompt, links = page_input(doc, reference)
    t0 = time.perf_counter()
    turn = provider.call(SYSTEM, provider.start([{"role": "user", "content": prompt}]), [], max_tokens, schema=SCHEMA)
    ms = round((time.perf_counter() - t0) * 1000)
    try:
        raw = json.loads(turn.text)
    except ValueError as exc:
        raise ProviderError("invalid_output") from exc
    if not isinstance(raw, dict):
        raise ProviderError("invalid_output")
    sem = validate(raw, doc, links, reference)
    sem.raw = raw
    usage = {"input_tokens": turn.input_tokens, "output_tokens": turn.output_tokens, "ms": ms, "calls": 1}
    failed = next((r for r in sem.rejected if r["kind"] == "overview"), None)
    if failed and len(sem.overview_points) >= 2:
        # One repair round, only when the overview was rejected: the editor's objections go back with the facts.
        facts = "\n".join(f"- {p['point']} (quote: {p['quote']})" for p in sem.overview_points)
        ask = f"Facts:\n{facts}\n\nRejected draft:\n{failed['item']}\n\nProblems: {failed['reason']}"
        t1 = time.perf_counter()
        try:
            fix = provider.call(
                REPAIR, provider.start([{"role": "user", "content": ask}]), [], 800, schema=REPAIR_SCHEMA
            )
            text = re.sub(r"\s+", " ", nfc(json.loads(fix.text).get("overview") or "")).strip()
            usage["input_tokens"] += fix.input_tokens
            usage["output_tokens"] += fix.output_tokens
        except (ProviderError, ValueError, AttributeError):
            text = ""
        usage["calls"] += 1
        usage["ms"] += round((time.perf_counter() - t1) * 1000)
        page_n = _n(f"{doc.title or ''}\n{doc.text}")
        problems = overview_problems(text, page_n, fold(page_n)) if text else ["empty"]
        if problems:
            sem.rejected.append({"kind": "overview_repair", "reason": ",".join(problems), "item": text})
        else:
            sem.overview = text
            failed["repaired"] = True
    sem.usage = usage
    return sem


# --------------------------------------------------------------------------------------------- into the extraction
def eligibility_rules(sem: Semantic, institutions: list[tuple[str, list[str]]]) -> list[dict]:
    """Audiences become rule groups: rules in one group must all hold; any group is enough. Team rules and
    exclusions are kept as text conditions the engine does not decide."""
    rules: list[dict] = []
    grouped = len(sem.audiences) > 1
    for gi, aud in enumerate(sem.audiences):
        group = {"group": f"g{gi + 1}", "group_label": aud["description"]} if grouped else {}
        conds = aud["conditions"] or [
            {"kind": "other", "values": [], "min": None, "max": None, "text": aud["description"]}
        ]
        named = _named_institutions(aud["quote"], institutions)
        if named is not None and not {c["kind"] for c in conds} & {"institution_in", "alumni_of", "city_in", "other"}:
            # The wording limits entry to a named school the model did not record: use the directory's name when it
            # is there, otherwise leave the group for the person to check rather than read it as open to all.
            extra = {"kind": "institution_in", "values": named} if named else {"kind": "other", "values": []}
            conds = [*conds, {"min": None, "max": None, "text": aud["description"], **extra}]
        for c in conds:
            kind, params = c["kind"], dict(group)
            text = c["text"] or aud["description"]
            if kind == "student_status":
                if "any" in c["values"] or not c["values"]:
                    vals = ["high_school", "undergraduate", "graduate"]
                else:
                    vals = [{"college": "undergraduate"}.get(v, v) for v in c["values"]]
                params["levels"] = sorted(set(vals))
            elif kind in ("study_year_range", "age_range"):
                params.update(min=c["min"], max=c["max"])
            elif kind == "city_in":
                mapped = [detect_cities(fold(v)) for v in c["values"]]
                if mapped and all(mapped):
                    params["cities"] = sorted({x for m in mapped for x in m})
                else:
                    # Profiles record Vietnamese provinces only; a place outside that list ("Hong Kong", "quốc tế")
                    # cannot be decided, so it is shown for the person to check instead of failing them.
                    kind = "other"
                    params["places"] = c["values"]
            elif kind == "institution_in":
                params["institutions"] = [_canonical(v, institutions) for v in c["values"]]
            elif kind == "alumni_of":
                kind = "other"
                params.update(relation="alumni", institutions=c["values"])
            elif kind == "nationality":
                params["values"] = c["values"]
            elif kind == "discipline_in":
                kind = "other"
                params["disciplines_text"] = c["values"]
            rules.append({"kind": kind, "params": params, "raw_text": text, "origin": "official"})
    for item in sem.team_rules:
        rules.append({"kind": "other", "params": {"scope": "team"}, "raw_text": item["text"], "origin": "official"})
    for item in sem.exclusions:
        rules.append({"kind": "other", "params": {"exclusion": True}, "raw_text": item["text"], "origin": "official"})
    return rules


def _canonical(name: str, institutions: list[tuple[str, list[str]]]) -> str:
    f = fold(name)
    for canonical, aliases in institutions:
        if any(fold(a) == f or (len(fold(a)) >= 4 and fold(a) in f) for a in [canonical, *aliases]):
            return canonical
    return name


ROUND_KIND = {
    "submission_deadline": "submission",
    "round": "round",
    "evaluation": "evaluation",
    "announcement": "results",
    "event": "event",
    "training": "training",
}


def apply(
    sem: Semantic, ex: Extraction, institutions: list[tuple[str, list[str]]], *, policy: dict | None = None
) -> None:
    """Merge validated claims into a rules extraction. `policy` says, per area, whether the semantic reading replaces
    the rules' reading ("replace"), only fills what the rules missed ("fill"), or is not used ("off")."""
    policy = {**DEFAULT_POLICY, **(policy or {})}

    def take(area: str, present: bool) -> bool:
        mode = policy.get(area, "off")
        return mode == "replace" or (mode == "fill" and not present)

    if sem.overview and take("overview", "overview" in ex.fields):
        ex.fields.pop("overview", None)
        ex.set("overview", sem.overview, "; ".join(p["quote"] for p in sem.overview_points)[:280], 0.8, METHOD)

    rules = eligibility_rules(sem, institutions)
    if rules and take("eligibility", bool(ex.eligibility)):
        ex.eligibility = rules
        if sem.audiences:
            text = "\n".join(f"- {a['description']}" for a in sem.audiences)
            ex.fields.pop("target_participants", None)
            ex.set("target_participants", text, sem.audiences[0]["quote"], 0.8, METHOD)

    regs = [m for m in sem.milestones if m["kind"] == "registration_deadline"]
    rules_deadline = ex.fields.get("registration_deadline")
    if len(regs) == 1 and rules_deadline and (regs[0]["end"] or regs[0]["start"]) != rules_deadline.value["date"]:
        # Two readings of the same page disagree on the most consequential date: neither is picked silently.
        ex.notes.append(f"deadline_disagreement:{regs[0]['end'] or regs[0]['start']}")
    elif len(regs) == 1 and not rules_deadline and policy.get("dates") == "off":
        # Only the model found a deadline: a suggestion for a moderator, not a published date.
        ex.notes.append(f"deadline_suggestion:{regs[0]['end'] or regs[0]['start']}")
    if len(regs) == 1 and take("dates", "registration_deadline" in ex.fields):
        m = regs[0]
        ex.fields.pop("registration_deadline", None)
        ex.set("registration_deadline", {"date": m["end"] or m["start"], "time": m["time"]}, m["quote"], 0.85, METHOD)
    opens = [
        m
        for m in sem.milestones
        if m["kind"] == "registration_open" or (m["kind"] == "registration_deadline" and m["start"])
    ]
    if len({m["start"] or m["end"] for m in opens}) == 1 and take("dates", "registration_opens_on" in ex.fields):
        m = opens[0]
        ex.fields.pop("registration_opens_on", None)
        ex.set("registration_opens_on", m["start"] or m["end"], m["quote"], 0.85, METHOD)

    rounds = [m for m in sem.milestones if m["kind"] in ROUND_KIND]
    if rounds and take("rounds", bool(ex.rounds)):
        ex.rounds = [
            {
                "kind": ROUND_KIND[m["kind"]],
                "name": m["name"] or m["kind"],
                "starts_on": _iso(m["start"]),
                "ends_on": _iso(m["end"]) or _iso(m["start"]),
                "mode": m["mode"],
                "location": m["location"],
                "instructions": m["activities"],
                "deliverables": m["deliverables"],
                "resources": m["resources"],
                "resource_url": m["resources"][0]["url"] if m["resources"] else None,
                "schedule_status": m["status"],
                "time": m["time"],
                "timezone": m["timezone"],
                "evidence": m["quote"][:280],
            }
            for m in rounds
        ]
        ex.rounds.sort(key=lambda r: r["starts_on"] or r["ends_on"] or date.max)

    had_link = "entry_forms" in ex.fields or "registration_url" in ex.fields
    if sem.registration and take("registration", had_link):
        if not had_link:
            # Shown to students, but not a basis for publishing without a moderator (pipeline.decide_publication).
            ex.notes.append("registration_from_reading_only")
        if len(sem.registration) > 1:
            forms = [{"url": r["url"], "label": r["audience"] or "Đăng ký"} for r in sem.registration[:8]]
            ex.fields.pop("registration_url", None)
            ex.fields.pop("entry_forms", None)
            ex.set("entry_forms", forms, sem.registration[0]["quote"], 0.85, METHOD)
        else:
            ex.fields.pop("registration_url", None)
            ex.set("registration_url", sem.registration[0]["url"], sem.registration[0]["quote"], 0.8, METHOD)

    if sem.prize_tiers and take("prizes", "prize_breakdown" in ex.fields):
        ex.set(
            "prize_breakdown",
            {
                "total": sem.prize_total,
                "tiers": [{k: t[k] for k in ("name", "count", "value", "benefits", "track")} for t in sem.prize_tiers],
            },
            sem.prize_tiers[0]["quote"],
            0.8,
            METHOD,
        )
    for key in ("deliverables", "judging_criteria"):
        items = getattr(sem, key)
        if items and take(key, key in ex.fields):
            ex.fields.pop(key, None)
            ex.set(key, "\n".join(f"- {i['text']}" for i in items[:10]), items[0]["quote"], 0.8, METHOD)


def information_only(quote: str) -> bool:
    context = fold(quote)
    return bool(
        re.search(r"\b(the le|xem chi tiet|rules|more information)\b", context)
        and not re.search(r"\b(dang ky|dang ki|nop bai|register|apply|submit|entry form)\b", context)
    )


# Decided from the benchmark (docs/evaluation.md, section 16). Dates were "fill" on dev and validation; on the
# held-out set the filled deadline was wrong once while the rules had none, which fails the gate "no worse than the
# rules on deadlines" set before that run, so dates are not taken from the reading: they become review suggestions.
DEFAULT_POLICY = {
    "overview": "replace",
    "eligibility": "replace",
    "dates": "off",
    "rounds": "replace",
    "registration": "replace",
    "prizes": "replace",
    "deliverables": "replace",
    "judging_criteria": "replace",
}
