"""Deterministic field extraction for Vietnamese/English competition announcements.

Every extracted value carries the sentence it came from, a confidence and the rule that produced it. Values
that cannot be found stay absent; nothing is defaulted or guessed (a date without a time keeps no time).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from conexus.competitions.awards import award_tiers
from conexus.ingestion import stated
from conexus.ingestion.parse import ParsedDocument
from conexus.ingestion.topics import METHOD as TOPICS_METHOD
from conexus.ingestion.topics import read_topics
from conexus.text import CueSet, fold, is_accented, keep_norm, nfc, squash_ws, strip_diacritics

METHOD = "rules-v1"
ACTUAL_FINAL_METHOD = "official-final-actual-v1"
# v2 keeps "cá nhân hoặc nhóm 3–5" as a team range plus individual entry (v1 widened it to 1–5, admitting pairs).
TEAM_SIZE_METHOD = "rules-team-size-v5"
READ_WITH = {
    "dossier": "stated-dossier-v1",
    "team_size": TEAM_SIZE_METHOD,
    "topics": TOPICS_METHOD,
    "prize_text": stated.PRIZE_METHOD,
    "registration_url": stated.REGISTRATION_METHOD,
    "categories": stated.CATEGORIES_METHOD,
    "organizer_name": stated.ORGANIZER_METHOD,
    "rounds": stated.ROUNDS_METHOD,  # not a column: rows of their own, filled only when a competition has none
}


@dataclass
class Extracted:
    value: Any
    evidence: str | None
    confidence: float
    method: str = METHOD


@dataclass
class Extraction:
    fields: dict[str, Extracted] = field(default_factory=dict)
    rounds: list[dict] = field(default_factory=list)
    eligibility: list[dict] = field(default_factory=list)
    skill_mentions: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def set(self, name: str, value: Any, evidence: str | None, confidence: float, method: str = METHOD) -> None:
        if value is None or value == [] or value == "":
            return
        current = self.fields.get(name)
        if current is None or confidence > current.confidence:
            self.fields[name] = Extracted(value, _clip(evidence), round(confidence, 2), method)

    def as_json(self) -> dict:
        return {
            "fields": {
                k: {"value": _jsonable(v.value), "evidence": v.evidence, "confidence": v.confidence, "method": v.method}
                for k, v in self.fields.items()
            },
            "rounds": [{k: _jsonable(v) for k, v in r.items()} for r in self.rounds],
            "eligibility": self.eligibility,
            "skill_mentions": self.skill_mentions,
            "notes": self.notes,
            # Rules whose version this reading reflects; re-reads use it to find pages read before a rule existed.
            "read_with": dict(READ_WITH),
        }


def _jsonable(v):
    if isinstance(v, (date, datetime, time)):
        return v.isoformat()
    if isinstance(v, dict):
        return {k: _jsonable(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_jsonable(x) for x in v]
    return v


def _clip(s: str | None, n: int = 280) -> str | None:
    if not s:
        return None
    s = squash_ws(s)
    return s if len(s) <= n else s[: n - 1] + "…"


def actual_final(doc: ParsedDocument, reference: date) -> Extracted | None:
    """Recognize an explicitly completed final in a recap, keeping dates of announcements separate."""
    dates = {}
    for _, sentence in sentences(doc.text[:2600]):
        f = fold(sentence)
        if not re.search(r"\b(chung ket|finals? round|final round)\b", f):
            continue
        if re.search(r"\b(du kien|se to chuc|se dien ra|hoan|postponed|will|scheduled to)\b", f):
            continue
        completed = re.search(r"\b(da to chuc|da dien ra|took place|was held|was hosted)\b", f)
        # Reports commonly lead with a full date and the organizer as the actor of "tổ chức".
        report_lead = re.match(r"(?:(?:sang|chieu|toi) )?ngay \d", f) and re.search(r"\bto chuc vong chung ket\b", f)
        if not completed and not report_lead:
            continue
        days = {m.as_date() for m in find_dates(sentence) if m.year is not None}
        if len(days) == 1:
            day = days.pop()
            if day and day <= reference:
                dates[day] = sentence
    if len(dates) != 1:
        return None
    day, evidence = dates.popitem()
    return Extracted(day.isoformat(), _clip(evidence), 0.95, ACTUAL_FINAL_METHOD)


# --------------------------------------------------------------------------------------------- sentences
_SENT_SPLIT = re.compile(r"(?<=[.!?;])\s+(?=[A-ZÀ-Ỹ0-9\-•*])|\n+")


def sentences(text: str) -> list[tuple[int, str]]:
    out, pos = [], 0
    for part in _SENT_SPLIT.split(text):
        idx = text.find(part, pos)
        if part.strip():
            out.append((max(idx, 0), part.strip()))
        if idx >= 0:
            pos = idx + len(part)
    return out


# --------------------------------------------------------------------------------------------- dates
_MONTHS_EN = {
    m: i
    for i, m in enumerate(
        [
            "january",
            "february",
            "march",
            "april",
            "may",
            "june",
            "july",
            "august",
            "september",
            "october",
            "november",
            "december",
        ],
        start=1,
    )
}
_MONTHS_EN.update({k[:3]: v for k, v in list(_MONTHS_EN.items())})

_D_NUM = re.compile(r"(?<!\d)(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?:\s*[/\-.]\s*(\d{4}|\d{2}))?(?![\d/])")
_D_VI = re.compile(r"ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*năm\s*(\d{4}))?", re.I)
_D_ISO = re.compile(r"(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)")
_D_EN1 = re.compile(r"\b(" + "|".join(_MONTHS_EN) + r")\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?\s*(\d{4})?", re.I)
_D_EN2 = re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(" + "|".join(_MONTHS_EN) + r")\.?,?\s*(\d{4})?", re.I)
# "23h59", "17:00", "16g30" (common in official documents), "11:59 PM".
_TIME = re.compile(
    r"(?<![\d/])(\d{1,2})\s*(?:h|giờ|:(?=\s*\d{2})|g(?=\d{2}))\s*(\d{2})?"
    r"(?:\s*(a\.?m\.?|p\.?m\.?|sáng|chiều|tối))?(?![\d/])",
    re.I,
)


_DATE_CUE = re.compile(r"(ngày|ngay|từ|tu|đến|den|tới|hạn|han|trước|truoc|sau|date|on|by|until|[-–])\s*$", re.I)
_RANGE_SEP = re.compile(
    r"\s*(-|–|—|đến|den|tới|to)\s*(?:trước\s*)?(\d{1,2}\s*(h|:|giờ|g)\s*\d{0,2}\s*)?(ngày\s*)?", re.I
)


@dataclass
class DateMention:
    start: int
    end: int
    day: int
    month: int
    year: int | None
    time: time | None = None
    year_inferred: bool = False

    def as_date(self) -> date | None:
        if self.year is None:
            return None
        try:
            return date(self.year, self.month, self.day)
        except ValueError:
            return None


def _norm_year(y: str | None) -> int | None:
    if not y:
        return None
    n = int(y)
    return n + 2000 if n < 100 else n


def find_dates(text: str) -> list[DateMention]:
    found: list[DateMention] = []
    taken: list[tuple[int, int]] = []

    def add(m: re.Match, d: int, mo: int, y: int | None):
        if not (1 <= d <= 31 and 1 <= mo <= 12):
            return
        if y is not None and not (2000 <= y <= 2100):
            return
        if any(not (m.end() <= a or m.start() >= b) for a, b in taken):
            return
        taken.append((m.start(), m.end()))
        found.append(DateMention(m.start(), m.end(), d, mo, y))

    for m in _D_ISO.finditer(text):
        add(m, int(m.group(3)), int(m.group(2)), int(m.group(1)))
    for m in _D_VI.finditer(text):
        add(m, int(m.group(1)), int(m.group(2)), _norm_year(m.group(3)))
    for m in _D_EN1.finditer(text):
        add(
            m,
            int(m.group(2)),
            _MONTHS_EN[m.group(1).lower().rstrip(".")[:3] if len(m.group(1)) <= 4 else m.group(1).lower()],
            _norm_year(m.group(3)),
        )
    for m in _D_EN2.finditer(text):
        add(
            m,
            int(m.group(1)),
            _MONTHS_EN[m.group(2).lower().rstrip(".")[:3] if len(m.group(2)) <= 4 else m.group(2).lower()],
            _norm_year(m.group(3)),
        )
    for m in _D_NUM.finditer(text):
        # Skip things like version numbers "2.0" or scores "8/10" when no plausible date context exists.
        if m.group(3) is None and int(m.group(2)) > 12:
            continue
        # "3.1 Nội dung" is a section number, "2.5" a version: a dotted day.month without a year counts only right
        # after a date word ("ngày 3.1", "đến 10.6").
        if m.group(3) is None and "." in m.group(0) and not _DATE_CUE.search(text[max(0, m.start() - 14) : m.start()]):
            continue
        add(m, int(m.group(1)), int(m.group(2)), _norm_year(m.group(3)))
    found.sort(key=lambda d: d.start)
    # Attach times written right before or after the date ("23h59 ngày 30/11", "30/11/2026 lúc 17:00").
    for dm in found:
        window_before = text[max(0, dm.start - 22) : dm.start]
        window_after = text[dm.end : dm.end + 18]
        tm = None
        mb = list(_TIME.finditer(window_before))
        ma = _TIME.search(window_after)
        if mb and re.fullmatch(r"\s*(ngày|ngay|,|-|–)?\s*", window_before[mb[-1].end() :], re.I) is not None:
            tm = mb[-1]
        elif ma and re.fullmatch(r"\s*[-,(–]?\s*(?:lúc|vào lúc|at)?\s*", window_after[: ma.start()], re.I):
            tm = ma
        if tm:
            hh = int(tm.group(1))
            mm = int(tm.group(2) or 0)
            mer = (tm.group(3) or "").lower().replace(".", "")
            if mer in ("pm", "chiều", "tối") and hh < 12:
                hh += 12
            elif mer == "am" and hh == 12:
                hh = 0
            if 0 <= hh <= 23 and 0 <= mm <= 59:
                dm.time = time(hh, mm)
    # Ranges like "15 - 20/12/2026" or "15/11 - 20/12/2026": earlier part inherits the year.
    for i in range(len(found) - 1):
        a, b = found[i], found[i + 1]
        between = text[a.end : b.start]
        if a.year is None and b.year is not None and _RANGE_SEP.fullmatch(between):
            a.year = b.year if (a.month, a.day) <= (b.month, b.day) else b.year - 1
    return found


def infer_years(mentions: list[DateMention], reference: date) -> None:
    """Assign a year to day/month-only dates: the occurrence nearest after (reference - 60 days)."""
    for dm in mentions:
        if dm.year is not None:
            continue
        for y in (reference.year - 1, reference.year, reference.year + 1):
            try:
                cand = date(y, dm.month, dm.day)
            except ValueError:
                continue
            if (cand - reference).days >= -60 and (cand - reference).days <= 300:
                dm.year, dm.year_inferred = y, True
                break


_DEADLINE_CUES = (
    "han chot",
    "han cuoi",
    "han dang ky",
    "han dang ki",
    "thoi han",
    "deadline",
    "han nop",
    "ket thuc dang ky",
    "dong don",
    "dong cong",
    "den het ngay",
    "cham nhat",
    "truoc ngay",
    "truoc",
    "closes",
    "close on",
    "due",
    "registration ends",
    "het han",
    "dang ky den",
    "nhan ho so den",
    "nhan bai den",
    "nop bai truoc",
)
_OPEN_CUES = ("mo don", "mo cong", "bat dau dang ky", "mo dang ky", "opens", "open on", "bat dau nhan", "bat dau")
_REG_CONTEXT = (
    "dang ky",
    "dang ki",
    "registration",
    "register",
    "nop ho so",
    "ho so du thi",
    "mo don",
    "thoi gian nhan bai",
    "nhan bai du thi",
    "thoi gian du thi",
    "thoi gian nop bai",
    "submission",
    "application period",
    "entry period",
    "tiep nhan tac pham",
    "nhan tac pham",
)
_EVENT_CUES = (
    "chung ket",
    "final",
    "dien ra",
    "to chuc vao",
    "le trao giai",
    "demo day",
    "ngay thi",
    "thoi gian thi",
    "thoi gian to chuc",
    "event date",
    "takes place",
    "bao ve",
    "trinh bay",
)
_EXTEND_CUES = ("gia han", "extended", "extend", "keo dai")
# A notice whose subject is a schedule change ("THÔNG BÁO Về việc điều chỉnh và thay đổi thời gian ...") moves the
# deadline even when the deadline sentence itself has no extension wording.
_SCHEDULE_CHANGE = re.compile(
    r"\b(dieu chinh|thay doi|doi|lui|gia han|keo dai)\s+(va thay doi\s+)?(thoi gian|lich|thoi han|han)\b"
    r"|\b(deadline|schedule)\s+(extended|change[ds]?|update[ds]?)\b"
)
_ROUND_LINE = re.compile(
    r"^\s*[-•*+]?\s*((?:vòng|round|giai đoạn|phase)\s*[^\n:]{0,40}?)\s*[:\-–]\s*(.+)$", re.I | re.M
)


def _nearest_cue(prefix: str) -> str | None:
    """Label of the cue closest to the date (deadline / open / event), within the same sentence."""
    best, best_end = None, -1
    for label, cues in (("deadline", _DEADLINE_CUES), ("open", _OPEN_CUES), ("event", _EVENT_CUES)):
        for cue in cues:
            pos = prefix.rfind(cue)
            if pos >= 0 and pos + len(cue) > best_end:
                best, best_end = label, pos + len(cue)
    return best


def _mandatory_application_items(section: str) -> str | None:
    items = re.findall(r"(?im)^[•*-][ \t]+([^:\n]{2,70}\(mandatory\):[^\n]+)", section)
    # Keep the requirement and any leading size/duration limit. Split on prose commas, preserving "1,500".
    summary = "\n".join(re.split(r",\s+|\.\s+", line, maxsplit=1)[0].strip() for line in items)
    return summary if 0 < len(summary) <= 500 else None


def extract_dates(doc: ParsedDocument, ex: Extraction, reference: date) -> None:
    text = doc.text
    mentions = find_dates(text)
    # Year-less dates ("01/5") belong to the document's own timeline: anchor inference on the dates it writes in
    # full, and fall back to the publication date (or today) only when it has none.
    explicit = sorted(d for d in (m.as_date() for m in mentions if m.year is not None) if d is not None)
    anchor = explicit[len(explicit) // 2] if explicit else reference
    infer_years(mentions, anchor)
    deadlines, opens, events = [], [], []
    sents = sentences(text)

    def sentence_start(pos: int) -> int:
        cur = 0
        for start, _s in sents:
            if start <= pos:
                cur = start
            else:
                break
        return cur

    def sentence_of(pos: int) -> str:
        cur = ""
        for start, sent_text in sents:
            if start <= pos:
                cur = sent_text
            else:
                break
        return cur

    # A labelled submission or results deadline is a separate milestone, even on a page with no registration date.
    milestone_sentences = set()
    for _, sentence in sents:
        task = re.match(
            r"^\s*[-•]?\s*(hạn nộp (?:proposal|video|poster|bài thi vòng [^:\n]{1,40})|"
            r"(?:proposal|video|poster) submission deadline|công bố kết quả(?: vòng [^:\n]{1,40})?)\s*:\s*(.+)$",
            sentence,
            re.I,
        )
        if not task:
            continue
        dates = find_dates(task[2])
        if len(dates) != 1:
            continue
        infer_years(dates, anchor)
        if day := dates[0].as_date():
            milestone_sentences.add(sentence)
            ex.rounds.append(
                {
                    "kind": "results" if fold(task[1]).startswith("cong bo") else "submission",
                    "name": task[1],
                    "starts_on": None,
                    "ends_on": day,
                    "mode": "unknown",
                    "instructions": task[2][:280],
                    "evidence": _clip(sentence),
                }
            )
    for i, dm in enumerate(mentions):
        d = dm.as_date()
        if d is None:
            continue
        sent = sentence_of(dm.start)
        if sent in milestone_sentences:
            continue
        prefix = fold(text[max(sentence_start(dm.start), dm.start - 120) : dm.start])
        conf_base = 0.65 if dm.year_inferred else 0.85
        prev = mentions[i - 1] if i else None
        is_range_end = prev is not None and _RANGE_SEP.fullmatch(text[prev.end : dm.start]) is not None
        nxt = mentions[i + 1] if i + 1 < len(mentions) else None
        is_range_start = nxt is not None and _RANGE_SEP.fullmatch(text[dm.end : nxt.start]) is not None
        reg_ctx = any(c in prefix for c in _REG_CONTEXT)
        # A dated round task is distinct from the application period.
        if re.search(
            r"\b(?:quiz|bai (?:quiz|kiem tra)|bai thi vong|nop (?:poster|proposal|video)|submission deadline)\b", prefix
        ) and not re.search(r"\b(?:dang ky|registration)\b", prefix):
            continue
        cue = _nearest_cue(prefix)
        if cue == "deadline" and not (is_range_start and reg_ctx):
            deadlines.append((d, dm.time, sent, conf_base, any(c in fold(sent) for c in _EXTEND_CUES)))
        elif cue != "event" and reg_ctx and is_range_end:
            deadlines.append((d, dm.time, sent, conf_base - 0.05, False))
        elif cue != "event" and reg_ctx and is_range_start:
            opens.append((d, sent, conf_base - 0.05))
        elif cue == "open":
            opens.append((d, sent, conf_base))
        elif cue == "event":
            events.append((d, sent, conf_base - 0.1))

    if deadlines:
        extended = [x for x in deadlines if x[4]]
        pool = extended or deadlines
        # Registration deadlines win over submission deadlines when both exist.
        reg = [x for x in pool if any(c in fold(x[2]) for c in _REG_CONTEXT)]
        pool = reg or pool
        # Latest date wins; for the same date, the mention that states a time is the more precise one.
        d, t, sent, conf, ext = max(pool, key=lambda x: (x[0], x[3], x[1] is not None))
        ex.set("registration_deadline", {"date": d.isoformat(), "time": t.isoformat() if t else None}, sent, conf)
        if ext or _SCHEDULE_CHANGE.search(fold(text[:1200])):
            ex.notes.append("deadline_extension_mentioned")

    # An explicitly stated entry cutoff agrees across the document or remains a proposal for review.
    explicit = {}
    for _, sentence in sents:
        cutoff = re.match(r"(?i)^the deadline is\s+(.+)", sentence)
        if cutoff and _nearest_cue(fold(sentence)) != "event":
            dates = find_dates(cutoff[1])
            if len(dates) == 1 and dates[0].year is not None and (day := dates[0].as_date()):
                explicit[day] = sentence
    if len(explicit) == 1 and "deadline_extension_mentioned" not in ex.notes:
        day, evidence = explicit.popitem()
        ex.set("registration_deadline", {"date": day.isoformat(), "time": None}, evidence, 0.94)
    if opens:
        d, sent, conf = min(opens, key=lambda x: x[0])
        ex.set("registration_opens_on", d.isoformat(), sent, conf)

    # Rounds: "Vòng sơ loại: 01/12 - 15/12/2026 (online)"
    for m in _ROUND_LINE.finditer(text):
        name, rest = squash_ws(m.group(1)), m.group(2)
        if "(" in name and ")" not in name:
            # "Vòng 1 (28/08 - 29/09): ...": the dash inside the brackets is not where the name ends.
            name, _, inside = m.group(0).partition("(")
            name, rest = squash_ws(name).lstrip("-•*+ "), inside
        ds = find_dates(rest)
        infer_years(ds, anchor)
        dd = [x.as_date() for x in ds if x.as_date()]
        if not dd:
            continue
        if len(dd) == 2 and dd[0] > dd[1] and (same := date(dd[1].year, dd[0].month, min(dd[0].day, 28))) <= dd[1]:
            dd[0] = same.replace(day=dd[0].day)  # "28/08 - 29/09": one round, one year
        frest = fold(rest)
        mode = (
            "online"
            if ("online" in frest or "truc tuyen" in frest)
            else ("offline" if ("offline" in frest or "truc tiep" in frest) else "unknown")
        )
        details = re.search(r"\(([^()]{4,250})\)\s*[.]?\s*$", rest)
        instructions = (
            details[1]
            if details
            and re.search(r"\b(chon|nop|trung bay|thuyet trinh|pitch|submit|present|danh gia)\b", fold(details[1]))
            else None
        )
        # A teaser often repeats the round above the full schedule.
        duplicate = next(
            (
                r
                for r in ex.rounds
                if fold(r["name"]) == fold(name) and r["starts_on"] == min(dd) and r["ends_on"] == max(dd)
            ),
            None,
        )
        if duplicate:
            if instructions:
                duplicate.update(instructions=instructions, evidence=_clip(m.group(0)))
            continue
        ex.rounds.append(
            {
                "name": name[:120],
                "starts_on": min(dd),
                "ends_on": max(dd),
                "mode": mode,
                "instructions": instructions,
                "evidence": _clip(m.group(0)),
            }
        )
        events.append((min(dd), m.group(0), 0.6))
        events.append((max(dd), m.group(0), 0.6))
    # English rulebooks often mark sections "a. Preliminary Round (April 6 – May 17, 2026)".
    # Use only the date range in that heading and instructions within its own section.
    phase_headers = list(re.finditer(r"(?im)^[a-z][.)][ \t]+([^\n()]{3,95})[ \t]*\(([^()\n]{5,85})\)[ \t]*$", text))
    for i, header in enumerate(phase_headers):
        name, schedule = header[1].strip(), header[2]
        if not re.search(r"\b(preliminary|phase|round|hackathon)\b", name, re.I):
            continue
        days = [d.as_date() for d in find_dates(schedule)]
        if len(days) != 2 or not all(days) or days[1] < days[0]:
            continue
        stop = phase_headers[i + 1].start() if i + 1 < len(phase_headers) else len(text)
        section = re.split(r"(?m)^[IVX]+\.\s+[A-Z ]{4,}$", text[header.end() : stop], maxsplit=1)[0][:3500]
        required = _mandatory_application_items(section)
        tentative = re.search(r"\b(tentative(?:ly)?|expected|provisional)\b", schedule, re.I)
        milestone = {
            "kind": "round",
            "name": name + (" (dự kiến)" if tentative else ""),
            "starts_on": days[0],
            "ends_on": days[1],
            "mode": "online" if "online" in fold(name) else "unknown",
            "instructions": required,
            "evidence": _clip(header[0]),
        }
        forms = set(re.findall(r"(?im)^\s*(https://forms\.gle/[A-Za-z0-9]+)\b", section))
        if len(forms) == 1 and "registration" in fold(name):
            milestone["resource_url"] = forms.pop()
        ex.rounds.append(milestone)
    for milestone in ex.rounds:
        name = fold(milestone["name"])
        resources = {
            clean_link(link.url)
            for link in doc.links
            if link.context
            and name in fold(link.context)
            and re.search(r"\b(bieu mau|mau nop bai|mau ho so|submission form|template)\b", fold(link.context))
            and len(link.context) < 280
        } - {None}
        if len(resources) == 1:
            milestone["resource_url"] = resources.pop()

    def days_in(line: str) -> list[date]:
        found = find_dates(line)
        infer_years(found, anchor)
        return [d for x in found if (d := x.as_date())]

    listed = stated.rounds(text, days_in)[:8]
    # A page that lists every round with its dates says more than the one round a sentence rule caught.
    if not ex.rounds or (
        len(listed) > len(ex.rounds)
        and all(r["ends_on"] for r in listed)
        and not any(r.get("resource_url") for r in ex.rounds)
    ):
        ex.rounds = listed
        for row in ex.rounds:
            if row["ends_on"]:
                events += [(row["starts_on"], row["evidence"], 0.6), (row["ends_on"], row["evidence"], 0.6)]
    ex.rounds.sort(key=lambda r: r["starts_on"] or r["ends_on"] or date.max)
    if events:
        all_days = [e[0] for e in events]
        start = min(all_days)
        end = max(all_days)
        ev = max(events, key=lambda e: e[0])
        ex.set("event_ends_on", end.isoformat(), ev[1], max(e[2] for e in events))
        if start != end:
            ex.set("event_starts_on", start.isoformat(), min(events, key=lambda e: e[0])[1], 0.55)
        # An explicitly dated final can also be the only round named in the article.
        if not ex.rounds:
            final = re.search(
                r"(?im)^[ \t•-]*(đêm chung kết|vòng chung kết) diễn ra vào ngày (\d{1,2}/\d{1,2}/\d{4})\b", text
            )
            if final and days_in(final[2]) == [end]:
                ex.rounds.append(
                    {"name": final[1], "starts_on": end, "ends_on": end, "mode": "unknown", "evidence": final[0]}
                )


# --------------------------------------------------------------------------------------------- numbers
_VI_NUM = {
    "mot": 1,
    "hai": 2,
    "ba": 3,
    "bon": 4,
    "tu": 4,
    "nam": 5,
    "sau": 6,
    "bay": 7,
    "tam": 8,
    "chin": 9,
    "muoi": 10,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
}
_NUM = r"(\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi|one|two|three|four|five|six)"
_MEMBER = r"(?:thanh vien|nguoi|sinh vien|ban|thi sinh|members?|people|participants|persons?)"


def fold_punct(text: str) -> str:
    """Diacritic-free lowercase text that keeps punctuation such as '2-4'."""
    return squash_ws(strip_diacritics(nfc(text)).lower())


def _num(tok: str) -> int:
    return int(tok) if tok.isdigit() else _VI_NUM[tok]


# Who may enter, when no size is stated: "đăng ký cá nhân hoặc theo nhóm", "2 posters per artist or group".
_EITHER_ENTRY = re.compile(
    r"\b(?:dang ky|du thi|tham gia|tham du|tu cach|huong den(?: cac)?|danh cho(?: cac)?)\b[^.;:]{0,25}\bca nhan"
    r" (?:hoac|hay|va) (?:theo |cac )?(?:nhom|doi)\b"
    r"|\b(?:per|each|by) (?:artist|individual|author|participant|entrant) or (?:group|team)\b"
)
# One person, one entry: "Đối tượng dự thi: Cá nhân.", "Each author can participate with only one collection".
_ONE_PERSON_ENTRY = re.compile(
    r"^\W*doi tuong (?:du thi|tham gia|tham du)\s*:\s*ca nhan\W*$"
    r"|\bmoi ca nhan (?:chi )?(?:duoc|co the) (?:dang ky|tham gia|du thi|gui|nop)\b"
    r"|\beach (?:author|participant|photographer|artist) (?:can|may) (?:participate|enter)\b"
)


def extract_team_size(doc: ParsedDocument, ex: Extraction) -> None:
    prev = ""
    for _, sent in sentences(doc.text):
        f = fold_punct(sent)
        ctx = fold_punct(prev[-80:] + " " + sent)
        prev = sent
        # A draw among qualifiers is not a restriction on the teams that may register.
        if re.search(r"\b(?:boc tham|chia ngau nhien|ghep ngau nhien|randomly assigned)\b", f):
            continue
        lo = hi = None
        conf = 0.8
        m = re.search(rf"(?:tu\s+)?{_NUM}\s*(?:-|–|—|den|toi|to)\s*{_NUM}\s*{_MEMBER}", f)
        if m and ("doi" in f or "nhom" in f or "team" in f):
            lo, hi = _num(m.group(1)), _num(m.group(2))
        else:
            m1 = re.search(rf"(?:toi da|khong qua|up to|maximum of|at most|max)\s*{_NUM}\s*{_MEMBER}", f)
            m2 = re.search(rf"(?:toi thieu|it nhat|at least|minimum of)\s*{_NUM}\s*{_MEMBER}", f)
            m3 = re.search(rf"(?:doi|nhom|team)\s*(?:thi\s*)?(?:gom|co|bao gom|of|\()\s*{_NUM}\s*{_MEMBER}", f)
            if m1 and ("doi" in f or "nhom" in f or "team" in f):
                hi = _num(m1.group(1))
            if m2 and ("doi" in f or "nhom" in f or "team" in f):
                lo = _num(m2.group(1))
            if m3 and lo is None and hi is None:
                lo = hi = _num(m3.group(1))
                conf = 0.7
        if lo is None and hi is None:
            continue
        if lo is not None and hi is not None and lo > hi:
            lo, hi = hi, lo
        either = re.search(r"\bca nhan\b[^.;]{0,20}\b(hoac|hay|va|or)\b[^.;]{0,20}\b(nhom|doi)\b", f)
        if (hi or 0) > 20 and not either:
            continue  # usually a head count of the event; "cá nhân hoặc nhóm, tối đa 30 thành viên" is the entry
        value = {"min": lo, "max": hi}
        refused = re.search(r"\b(khong|not|no)\b[^.;]{0,30}\b(ca nhan|individual)", ctx)
        if ("ca nhan" in ctx or "individual" in ctx) and ("hoac" in ctx or " or " in ctx) and not refused:
            # "Cá nhân hoặc nhóm 2–5" allows every size from 1 to 5, so 1–5 says it all. "Cá nhân hoặc nhóm 3–5" does
            # not allow 2: the team range stays as stated and individual entry is a separate fact.
            conf -= 0.05
            value = {"min": lo, "max": hi, "solo": True} if lo is not None and lo >= 3 else {"min": 1, "max": hi}
        ex.set("team_size", value, sent, conf, TEAM_SIZE_METHOD)
        return
    for _, sent in sentences(doc.text):
        # "Hình thức tham dự: Cá nhân hoặc nhóm": both are allowed, the size of a group is not stated.
        if re.search(
            r"hinh thuc[^:]{0,20}:\s*ca nhan (?:hoac|hay|va) (?:nhom|doi|tap the)\b(?!.*\d)", fold_punct(sent)
        ):
            ex.set("team_size", {"min": 1, "max": None}, sent, 0.65, TEAM_SIZE_METHOD)
            return
        if re.search(r"^\W*hinh thuc (?:tham du|tham gia|du thi|thi)\s*:\s*ca nhan\W*$", fold_punct(sent)):
            ex.set("team_size", {"min": 1, "max": 1}, sent, 0.7, TEAM_SIZE_METHOD)
            return
    for _, sent in sentences(doc.text):
        f = fold_punct(sent)
        if _EITHER_ENTRY.search(f) and not re.search(r"\b(khong|not)\b", f):
            ex.set("team_size", {"min": 1, "max": None}, sent, 0.6, TEAM_SIZE_METHOD)
            return
    for _, sent in sentences(doc.text):
        if m := _ONE_PERSON_ENTRY.search(fold_punct(sent)):
            # "Each author" enters alone, but the page does not say a joint work is refused.
            most = None if m[0].startswith("each") else 1
            ex.set("team_size", {"min": 1, "max": most}, sent, 0.6, TEAM_SIZE_METHOD)
            return
    # "Theo dõi" (follow) is not "theo đội" (team entry).
    f = fold(re.sub(r"(?i)\btheo dõi\b", "", doc.text))
    if re.search(
        r"thi ca nhan|du thi ca nhan|hinh thuc ca nhan|hinh thuc tham gia ca nhan|individual competition", f
    ) and not re.search(r"doi thi|theo doi|theo nhom|ca nhan (?:hoac|hay|va) (?:nhom|doi)|team|ghep thanh", f):
        idx = f.find("ca nhan")
        ex.set("team_size", {"min": 1, "max": 1}, doc.text[max(0, idx - 60) : idx + 60], 0.55, TEAM_SIZE_METHOD)


_MONEY = re.compile(
    r"(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(tỷ|ty|triệu|trieu|tr\b|nghìn|ngàn|k\b|vnđ|vnd|đồng|dong|đ\b|usd|\$)",
    re.I,
)


def parse_vnd(amount: str, unit: str) -> int | None:
    unit = fold(unit)
    if unit in ("usd", ""):
        return None
    a = amount
    if unit in ("ty", "trieu", "tr", "nghin", "ngan", "k"):
        a = (
            a.replace(".", "").replace(",", ".")
            if a.count(",") == 1 and len(a.split(",")[1]) <= 2
            else a.replace(",", ".")
        )
        try:
            v = float(a) if a.count(".") <= 1 else float(a.replace(".", ""))
        except ValueError:
            return None
        mult = {"ty": 1_000_000_000, "trieu": 1_000_000, "tr": 1_000_000, "nghin": 1_000, "ngan": 1_000, "k": 1_000}[
            unit
        ]
        return int(round(v * mult))
    digits = re.sub(r"[^\d]", "", a)
    return int(digits) if digits else None


def extract_money(doc: ParsedDocument, ex: Extraction) -> None:
    for _, sent in sentences(doc.text):
        f = fold(sent)
        if any(
            c in f
            for c in (
                "tong giai thuong",
                "tong gia tri giai thuong",
                "tong co cau giai",
                "total prize",
                "prize pool",
                "giai thuong len den",
                "tong tri gia",
            )
        ):
            m = _MONEY.search(sent)
            if m:
                v = parse_vnd(m.group(1), m.group(2))
                if v and v >= 1_000_000:
                    ex.set("prize_total_vnd", v, sent, 0.8)
                ex.set("prize_text", squash_ws(sent)[:300], sent, 0.75)
                break
    # Preserve quantities, units and conditional/non-cash benefits verbatim; never sum tiers into a pool.
    tiers = [row["text"] for row in award_tiers(doc.text)]
    if tiers:
        # Keep an explicitly stated foreign-currency pool beside the tiers. An approximate conversion is not cash VND.
        foreign_pool = re.search(
            r"\b(?:total prize pool(?: is| of)?|tổng (?:giá trị )?giải thưởng(?: là)?)\s*:?\s*"
            r"(?:USD|EUR|HKD|\$|€)\s*\d+(?:\s*[,.\u00a0]\s*\d{3})*\b",
            doc.text,
            re.I,
        )
        lines = [foreign_pool[0], *tiers] if foreign_pool else tiers
        if len("\n".join(lines)) <= 2000:
            ex.set("prize_text", "\n".join(lines), tiers[0], 0.82)
    if "prize_text" not in ex.fields:
        for _, sent in sentences(doc.text):
            f = fold(sent)
            if re.search(r"giai (nhat|dac biet)|first prize|1st prize|grand prize", f) and _MONEY.search(sent):
                ex.set("prize_text", squash_ws(sent)[:300], sent, 0.6)
                break
    listed = stated.prize(doc.text, doc.title)
    if listed:
        ex.set("prize_text", listed[0], listed[1], listed[2], stated.PRIZE_METHOD)
    for _, sent in sentences(doc.text):
        f = fold(sent)
        if re.search(r"(mien phi|khong (thu|mat) (phi|le phi)|free of charge|khong ton phi)", f) and re.search(
            r"(tham gia|dang ky|du thi|le phi|phi|participat|registration|entry)", f
        ):
            ex.set("fee_vnd", 0, sent, 0.8)
            ex.set("fee_text", "Miễn phí", sent, 0.8)
            break
        if re.search(r"(le phi|phi tham gia|phi dang ky|registration fee|entry fee)", f):
            m = _MONEY.search(sent)
            if m:
                v = parse_vnd(m.group(1), m.group(2))
                if v is not None:
                    ex.set("fee_vnd", v, sent, 0.7)
                ex.set("fee_text", squash_ws(sent)[:200], sent, 0.65)
                break


# --------------------------------------------------------------------------------------------- places/mode
CITY_PATTERNS = [
    # "Đoàn TNCS Hồ Chí Minh" / "Cộng sản HCM" is the youth union, not the city.
    (
        "TP.HCM",
        r"tp\.? ?hcm|tp\.? ?ho chi minh|thanh pho ho chi minh|ho chi minh city|hcmc|sai gon"
        r"|(?<!cong san )(?<!tncs )\bhcm\b",
    ),
    ("Hà Nội", r"\bha noi\b|\bhanoi\b"),
    ("Đà Nẵng", r"\bda nang\b"),
    ("Cần Thơ", r"\bcan tho\b"),
    # "Châu Á – Thái Bình Dương" is Asia-Pacific.
    ("Bình Dương", r"(?<!thai )\bbinh duong\b"),
    ("Đồng Nai", r"\bdong nai\b"),
    ("Huế", r"\bthua thien hue\b|\bthanh pho hue\b"),
    ("Nha Trang", r"\bnha trang\b"),
]


def detect_cities(folded: str) -> list[str]:
    return [name for name, pat in CITY_PATTERNS if re.search(pat, folded)]


# A mode word only counts in a sentence about how the competition runs, not in a description of the organiser's
# platform ("nền tảng đọc truyện trực tuyến").
_MODE_CONTEXT = re.compile(
    r"(hinh thuc|to chuc|\bthi\b|vong|format|round|held|dien ra|tham gia|giai doan|chung ket|thuyet trinh|trinh bay"
    r"|hackathon|dao tao|training|bao ve|pitch|competition|contest|dia diem)"
)
_MODE_NOISE = re.compile(
    r"(dang ky|dang ki|nop ho so|nop bai|register|registration|form|xac nhan|lien he)\s+(online|truc tuyen|truc tiep)"
    r"|(online|truc tuyen)\s+(qua|tai)\s+(link|form|website)"
    r"|truc tiep\s+(tren|qua|voi|cho|vao|den|tu|boi|ve)\b"
    r"|loai truc tiep\b"
    r"|tap trung\s+(vao|nghien cuu|phat trien|danh gia|khai thac|tim kiem|giai quyet)"
)


_VENUE_LINE = re.compile(
    r"^\s*(?:dia diem|venue|location)(?: to chuc| thi| dien ra)?\b.*"
    r"\b(hoi truong|phong|campus|toa nha|toa|duong|khu|tang|nha van hoa|truong dai hoc|hoc vien|university|hall|room"
    r"|auditorium|so \d+)\b"
)


def extract_mode_location(doc: ParsedDocument, ex: Extraction) -> None:
    online_hits, offline_hits, ev_online, ev_offline = 0, 0, None, None
    for _, sent in sentences(doc.text):
        f = fold(sent)
        if not _MODE_CONTEXT.search(f) or re.search(
            r"^(?:giai thuong|phan thuong|quyen loi|nguoi chien thang|prizes?|winners?)\b"
            r"|^trinh bay truc tiep tai hoi thao\b",
            f,
        ):
            continue
        f_clean = _MODE_NOISE.sub(" ", f)
        has_on = re.search(r"\b(online|truc tuyen|virtual|remote|qua zoom|google meet)\b", f_clean)
        has_off = re.search(r"\b(offline|truc tiep|in person|in-person|on-site|on site|onsite|tap trung)\b", f_clean)
        # A labelled venue that names a physical place ("Địa điểm tổ chức: Hội trường Rùa") means the round is
        # held in person. fold() drops punctuation, so the label is matched at the start of the sentence.
        if not has_off and not has_on:
            has_off = _VENUE_LINE.match(f_clean)
        if has_on:
            online_hits += 1
            ev_online = ev_online or sent
        if has_off:
            offline_hits += 1
            ev_offline = ev_offline or sent
    if online_hits and offline_hits:
        ex.set("participation_mode", "hybrid", f"{_clip(ev_online, 140)} … {_clip(ev_offline, 140)}", 0.65)
    elif online_hits:
        ex.set("participation_mode", "online", ev_online, 0.6 if online_hits == 1 else 0.7)
    elif offline_hits:
        ex.set("participation_mode", "offline", ev_offline, 0.6 if offline_hits == 1 else 0.7)
    for r in ex.rounds:
        if r["mode"] != "unknown":
            modes = {x["mode"] for x in ex.rounds if x["mode"] != "unknown"}
            if len(modes) == 2:
                ex.set("participation_mode", "hybrid", r["evidence"], 0.75)
            break

    # Venue: city mentioned with a venue cue.
    for _, sent in sentences(doc.text):
        f = fold(sent)
        if re.search(r"(dia diem|to chuc tai|dien ra tai|venue|location|hoi truong|tai truong|tai toa nha)", f):
            cities = detect_cities(f)
            if cities:
                ex.set("venue_city", cities[0], sent, 0.7)
                venue = re.search(
                    r"(?:địa điểm(?: tổ chức| thi| diễn ra)?|tổ chức tại|diễn ra tại|venue|location)"
                    r"\s*:?\s*([^.;\n]{4,160})",
                    sent,
                    re.I,
                )
                if venue:
                    ex.set("venue_detail", squash_ws(venue.group(1)), sent, 0.6)
                break

    f_all = fold(doc.text)
    if re.search(r"toan quoc|ca nuoc|nationwide|tren toan quoc|cap quoc gia|national", f_all):
        ex.set(
            "geographic_scope",
            "national",
            _find_sentence(doc.text, ("toàn quốc", "cả nước", "quốc gia", "national")),
            0.6,
        )
    if re.search(r"quoc te|international|global|toan cau|khu vuc chau a|asean", f_all):
        ex.set(
            "geographic_scope",
            "international",
            _find_sentence(doc.text, ("quốc tế", "international", "global", "toàn cầu", "ASEAN")),
            0.55,
        )
    m = re.search(r"tren dia ban (tp\.? ?hcm|thanh pho ho chi minh|tp\.? ho chi minh|ha noi)", f_all)
    if m and "geographic_scope" not in ex.fields:
        ex.set("geographic_scope", "city", _find_sentence(doc.text, ("trên địa bàn",)), 0.7)


def _find_sentence(text: str, needles: tuple[str, ...]) -> str | None:
    for _, s in sentences(text):
        fs = fold(s)
        if any(fold(n) in fs for n in needles):
            return s
    return None


# --------------------------------------------------------------------------------------------- eligibility
_ELIG_HEAD = re.compile(
    r"(đối tượng(?: tham gia| dự thi| tham dự)?|điều kiện tham gia|eligibility|who can (?:join|apply|participate))\s*:?",  # noqa: E501
    re.I,
)
_HEADING_LIKE = re.compile(r"^\s*([IVX]+\.|\d+\.|[A-ZĐ][A-ZÀ-Ỹ\s]{6,}:?$|#)", re.M)


def eligibility_section(text: str) -> str | None:
    m = _ELIG_HEAD.search(text)
    if not m:
        return None
    rest = text[m.end() : m.end() + 900]
    rest = re.split(
        r"(?:^|\n|\s[-•]\s)\s*(?:[-•*]\s*)?(?:thời gian (?:đăng k[ýí]|dự thi|tổ chức)|"
        r"hạn (?:chót|đăng ký)|lĩnh vực dự thi|cách thức (?:đăng ký|tham gia)|giải thưởng|"
        r"cơ cấu giải|lịch trình|chi phí|lệ phí|hình thức thi|registration (?:dates|deadline))\b",
        rest,
        maxsplit=1,
        flags=re.I,
    )[0]
    lines = rest.split("\n")
    out = []
    for i, line in enumerate(lines):
        if i > 0 and _HEADING_LIKE.match(line) and not line.strip().startswith(("-", "•", "+", "*")):
            break
        out.append(line)
        if sum(len(x) for x in out) > 600:
            break
    sec = squash_ws(" ".join(out))
    return sec or None


_YEAR_WORDS = {"nhat": 1, "1": 1, "hai": 2, "2": 2, "ba": 3, "3": 3, "tu": 4, "4": 4, "cuoi": 4, "5": 5, "nam": 5}


def extract_eligibility(doc: ParsedDocument, ex: Extraction, institutions: list[tuple[str, list[str]]]) -> None:
    sec = eligibility_section(doc.text)
    scope_text = sec or ""
    f = fold(scope_text)
    if sec:
        ex.set("target_participants", sec[:500], sec, 0.75)
    else:
        # Fall back to a sentence mentioning who may participate.
        for _, s in sentences(doc.text):
            fs = fold(s)
            if re.search(
                r"(danh cho|ap dung cho|open to|mo rong cho)\s+(tat ca\s+)?(cac\s+)?(ban\s+)?(sinh vien|hoc sinh|students)",  # noqa: E501
                fs,
            ):
                scope_text, f = s, fs
                ex.set("target_participants", s[:500], s, 0.55)
                break
    full = fold(doc.text)
    if re.search(
        r"(lien truong|khac truong|cac truong khac nhau|nhieu truong|from different (universities|schools)|cross-university)",  # noqa: E501
        full,
    ):
        ex.set(
            "cross_university",
            "allowed",
            _find_sentence(doc.text, ("liên trường", "khác trường", "các trường khác nhau", "different universities")),
            0.7,
        )
    elif re.search(r"(cung (mot )?truong|cung don vi|same (university|school|institution))", full):
        ex.set(
            "cross_university",
            "same_institution_only",
            _find_sentence(doc.text, ("cùng trường", "cùng một trường", "cùng đơn vị", "same university")),
            0.7,
        )
    if not f:
        return
    # All hard rules are conjunctive. Keep alternative applicant groups together for manual verification.
    if re.search(
        r"\b(cuu (?:sinh vien|hoc vien)|alumni|graduates of|ngoai tru|tru thanh vien|except|"
        r"nha thiet ke chuyen nghiep|nha van|doi tac than huu)\b",
        f,
    ) or (
        re.search(r"\b(hoac|or)\b", f)
        and re.search(r"\b(truong|institution|university|professionals?|nguoi di lam)\b", f)
    ):
        ex.eligibility.append({"kind": "other", "params": {}, "raw_text": scope_text[:500], "origin": "official"})
        return
    if re.search(r"sinh vien|students?\b|undergrad", f):
        levels = ["undergraduate"]
        if re.search(r"hoc vien cao hoc|nghien cuu sinh|graduate|thac si", f):
            levels.append("graduate")
        if re.search(r"hoc sinh thpt|hoc sinh trung hoc|high school", f):
            levels.append("high_school")
        ex.eligibility.append(
            {
                "kind": "student_status",
                "params": {"levels": levels},
                "raw_text": _clip(scope_text),
                "origin": "official",
            }
        )
    m = re.search(r"sinh vien(?: cac)? nam\s+((?:(?:nhat|hai|ba|tu|cuoi|\d)\s*(?:,|va|hoac|-|den|toi|\s)\s*)+)", f)
    if m:
        years = sorted({_YEAR_WORDS[t] for t in re.findall(r"nhat|hai|ba|tu|cuoi|\d", m.group(1)) if t in _YEAR_WORDS})
        if years:
            ex.eligibility.append(
                {
                    "kind": "study_year_range",
                    "params": {"min": years[0], "max": years[-1]},
                    "raw_text": _clip(scope_text),
                    "origin": "official",
                }
            )
    cities = detect_cities(f)
    if cities and re.search(r"(tren dia ban|tai cac truong|dang hoc tap tai|khu vuc|in\s+ho chi minh|tai tp)", f):
        ex.eligibility.append(
            {"kind": "city_in", "params": {"cities": cities}, "raw_text": _clip(scope_text), "origin": "official"}
        )
    named = []
    for name, aliases in institutions:
        for a in [name, *aliases]:
            fa = fold(a)
            if len(fa) >= 3 and re.search(rf"(?<!\w){re.escape(fa)}(?!\w)", f):
                named.append(name)
                break
    exclusive = re.search(r"(chi danh cho|danh rieng cho|only for|exclusively|sinh vien (cua )?truong)", f)
    if named and exclusive and not re.search(r"(cac truong|toan quoc|all universities|cac truong dai hoc)", f):
        ex.eligibility.append(
            {
                "kind": "institution_in",
                "params": {"institutions": sorted(set(named))},
                "raw_text": _clip(scope_text),
                "origin": "official",
            }
        )
    m = re.search(r"tu\s+(\d{2})\s*(?:-|den|toi)\s*(\d{2})\s*tuoi|(?:duoi|khong qua)\s+(\d{2})\s*tuoi", f)
    if m:
        lo = int(m.group(1)) if m.group(1) else None
        hi = int(m.group(2)) if m.group(2) else int(m.group(3))
        ex.eligibility.append(
            {"kind": "age_range", "params": {"min": lo, "max": hi}, "raw_text": _clip(scope_text), "origin": "official"}
        )


# --------------------------------------------------------------------------------------------- organizer/title
_ORG_PATTERNS = [
    re.compile(
        r"\b[Dd]o\s+([A-ZĐ](?:[^\n.;]|\.(?=\S)){4,120}?)\s+(?:(?:phối hợp|cùng)\s+[^\n.;]{0,80}?)?(?:tổ chức|phát động)",  # noqa: E501
        re.U,
    ),
    re.compile(
        r"(?:đơn vị tổ chức|ban tổ chức|cơ quan tổ chức|tổ chức bởi|được tổ chức bởi|organi[sz]ed by|organi[sz]er)\s*:\s*((?:[^\n.;]|\.(?=\S)){4,140})",  # noqa: E501
        re.I,
    ),
    re.compile(r"(?:được tổ chức bởi|tổ chức bởi|organi[sz]ed by)\s+((?:[^\n.;]|\.(?=\S)){4,140})", re.I),
]


def extract_organizer(doc: ParsedDocument, ex: Extraction) -> None:
    # A colon after "organized by ... organizations" introduces the named organizers.
    names = re.search(r"organi[sz]ed by [^.:\n]{3,65} organi[sz]ations?:\s*([^.;\n]{5,180})(?=[.;\n])", doc.text, re.I)
    if names:
        ex.set("organizer_name", squash_ws(names[1]), names[0], 0.84, stated.ORGANIZER_METHOD)
        return
    for pat in _ORG_PATTERNS:
        m = pat.search(doc.text)
        if m:
            org = squash_ws(m.group(1)).strip(" :-–")
            if (
                4 <= len(org) <= 140
                and org[0].isalpha()
                and not re.match(r"(sẽ|se|vào|vao|tại|tai|các|cac)\b", org, re.I)
            ):
                ex.set("organizer_name", org, m.group(0), 0.65, stated.ORGANIZER_METHOD)
                return
    if org := stated.organizer_in_headline(doc.title):
        ex.set("organizer_name", org, doc.title, 0.6, stated.ORGANIZER_METHOD)


_TITLE_SUFFIX = re.compile(r"\s+\|\s+[^|]{2,60}$")
_REGION_TAG = re.compile(r"^\s*\[([^\]]{1,40})\]\s*")
_QUOTES = "\"“”'‘’"
_QUOTED_NAME = re.compile(
    r"(cuộc thi|hội thi|giải thưởng|contest|competition|challenge|hackathon)((?:\s+[^\s"
    + _QUOTES
    + r"]+){0,4})\s*["
    + _QUOTES
    + r"]{1,2}([^"
    + _QUOTES
    + r"]{3,120})["
    + _QUOTES
    + r"]{1,2}",
    re.I,
)
_TRAILING_ORGANIZER = re.compile(
    r"\s+do\s+\S.{3,160}?(?:tổ chức|phát động|organi[sz]ed)(?:\s+(?:năm\s+)?20\d{2})?\s*$", re.I
)
_TRAILING_PAREN = re.compile(r"\s*\((?:miễn phí[^)]*|free[^)]*|[^)]*tham dự[^)]*)\)\s*$", re.I)
REGION_SCOPES = {
    "toan quoc": "national",
    "toan cau": "international",
    "quoc te": "international",
    "chau a thai binh duong": "international",
    "hcm": "city",
    "tp hcm": "city",
    "hn": "regional",
    "ha noi": "regional",
    "mien nam": "regional",
    "mien bac": "regional",
}
_TITLE_PREFIX = re.compile(r"^\s*\[(?:thông báo|tb|news|tin tức|hot|mới)\]\s*", re.I)
# Headline wording that announces a competition rather than naming it.
_ANNOUNCE_LEAD = re.compile(
    r"^\s*(?:(?:registration|register|apply) for(?: the)?|call for (?:entries|applications|participants)(?: for| to)?"
    r"(?: the)?|(?:chính thức )?mở (?:đơn|cổng)(?: đăng ký)?(?: tham gia| tham dự)?(?: vòng \d+)?(?: cho)?)\s+",
    re.I,
)
# "Cơ hội nhận 2.000.000 VNĐ tại cuộc thi ...", "Cơ hội giao lưu ... từ cuộc thi ..." when the name is not quoted.
_OPPORTUNITY_LEAD = re.compile(
    r"^\s*cơ hội\s.{0,160}?\s+(?:tại|từ|cùng|với)\s+(?=(?:cuộc thi|hội thi|giải thưởng|chương trình)\b)", re.I
)
# How schools headline their own calls: "Thông báo phát động Cuộc thi ...", "X 2027 chính thức khởi động - ...".
_NOTICE_LEAD = re.compile(
    r"^\s*(?:thông báo\s+(?:v/v\s+|về việc\s+)?)?(?:chính thức\s+)?(?:khởi động|phát động|tổ chức|tiếp nhận đăng ký)\s+"
    r"(?=(?:cuộc thi|hội thi|giải thưởng)\b)",
    re.I,
)
_LAUNCH_TAIL = re.compile(r"^(.{8,}?\b20\d\d)\s+chính thức (?:khởi động|phát động|bắt đầu|trở lại)\b.*$", re.I)
_INNER_PAREN = re.compile(r"\s*\((?:miễn phí[^)]*|free[^)]*)\)", re.I)
_WRAPPED = re.compile(r'^(["“‘\']{1,2})(.+?)(["”’\']{1,2})$')
_ABBREVIATION_END = re.compile(r"(?:^|\s)(?:[A-Z][a-z]{0,3}|[A-Z](?:\.[A-Z])+)\.$")


def tidy_title(t: str) -> str:
    """Display clean-up that keeps the name: announcement leads, doubled quotes, wrapping quotes, final full stop."""
    t = _LAUNCH_TAIL.sub(r"\1", t)
    for lead in (_OPPORTUNITY_LEAD, _ANNOUNCE_LEAD, _NOTICE_LEAD):
        rest = lead.sub("", t, count=1)
        if rest != t and len(rest) >= 8:
            t = rest[0].upper() + rest[1:]
    t = _INNER_PAREN.sub("", t)
    # Aggregators write quotes as two apostrophes: ''Sáng Tạo''.
    t = re.sub(r"''|‘‘|’’", '"', t)
    wrapped = _WRAPPED.match(t)
    if wrapped and not re.search(r'["“”]', wrapped.group(2)):
        t = wrapped.group(2).strip()
    if t.endswith(".") and not t.endswith("..") and not _ABBREVIATION_END.search(t):
        t = t[:-1].rstrip()
    return t


ACRONYMS = {
    "ai",
    "it",
    "iot",
    "ui",
    "ux",
    "uit",
    "ueh",
    "hcmus",
    "hcmut",
    "hcmute",
    "ftu",
    "rmit",
    "tdtu",
    "vnu",
    "vnuhcm",
    "dhqg",
    "tphcm",
    "tp.hcm",
    "hcm",
    "fpt",
    "ict",
    "stem",
    "gdsc",
    "acm",
    "icpc",
    "ieee",
    "ceo",
    "cntt",
    "ktx",
    "nckh",
    "sv",
    "olp",
    "uel",
    "hutech",
    "vlu",
    "iu",
    "hcmue",
    "ou",
    "bk",
    "kts",
    "esg",
    "ar",
    "vr",
    "bi",
    "ml",
    "nlp",
    "llm",
    "api",
    "erp",
    "pr",
    "mc",
    "ba",
    "kpi",
    "gen",
    "vn",
    "hackathon",
}


def title_tags(raw: str | None) -> list[str]:
    """Bracketed prefixes such as '[Toàn Quốc]' or '[HCM]' used by aggregators."""
    tags, t = [], squash_ws(raw or "")
    while (m := _REGION_TAG.match(t)) is not None:
        tags.append(m.group(1))
        t = t[m.end() :]
    return tags


def clean_title(raw: str | None, site_name: str | None = None) -> str | None:
    if not raw:
        return None
    t = squash_ws(raw)
    if site_name and t.endswith(site_name):
        t = t[: -len(site_name)].rstrip(" |-–—")
    t = _TITLE_SUFFIX.sub("", t) if len(t) > 40 else t
    t = _TITLE_PREFIX.sub("", t)
    while (m := _REGION_TAG.match(t)) is not None and len(t) > m.end() + 8:
        t = t[m.end() :]
    # Aggregator headlines ("Cơ hội nhận 2.000.000 VNĐ tại cuộc thi 'X'") name the competition in quotes.
    t = _TRAILING_PAREN.sub("", t)
    by = _TRAILING_ORGANIZER.search(t)
    if by and by.start() > 10:
        year = re.search(r"\b20\d{2}\b", by.group(0))
        t = t[: by.start()].rstrip(" –-,")
        if year and not re.search(r"\b20\d{2}\b", t):
            t = f"{t} {year.group(0)}"
    q = _QUOTED_NAME.search(t)
    if q and not t.lower().startswith(q.group(1).lower()):
        middle = q.group(2).strip()
        t = " ".join(x for x in (q.group(1), middle, q.group(3).strip()) if x)
        t = t[0].upper() + t[1:]
    letters = [c for c in t if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) / len(letters) > 0.75 and len(t) > 12:
        words = []
        for i, w in enumerate(t.split(" ")):
            core = re.sub(r"[^\w.]", "", w).lower()
            if (
                fold(core) in ACRONYMS
                or re.search(r"\d", w)
                or re.fullmatch(r"[IVXL]{2,}", re.sub(r"[^\w.]", "", w))
                or (len(core) <= 4 and fold(core) == core and core.isalpha() and fold(core) in ACRONYMS)
            ):
                words.append(w)
            else:
                lw = w.lower()
                words.append(
                    lw[:1].upper() + lw[1:] if i == 0 or (words and words[-1].endswith((":", "–", "-", '"'))) else lw
                )
        t = " ".join(words)
    return tidy_title(t)[:300]


# --------------------------------------------------------------------------------------------- categories
_CATEGORY_CUES = {
    "hackathon": ["hackathon", "datathon", "ideathon", "designathon", "game jam", "build challenge"],
    "programming": [
        "lập trình",
        "coding",
        "code war",
        "olympic tin học",
        "icpc",
        "thuật toán",
        "codecamp",
        "phần mềm",
        "software",
        "ứng dụng di động",
        "mobile app",
    ],
    "ai_data": [
        "trí tuệ nhân tạo",
        "artificial intelligence",
        "machine learning",
        "học máy",
        "dữ liệu",
        "data",
        "=AI",
        "khoa học dữ liệu",
        "big data",
        "chatbot",
        "=LLM",
        "AI tạo sinh",
    ],
    "case_study": [
        "giải case",
        "case study",
        "case competition",
        "giải quyết tình huống",
        "business case",
        "tình huống kinh doanh",
    ],
    "startup": [
        "khởi nghiệp",
        "startup",
        "đổi mới sáng tạo",
        "ý tưởng kinh doanh",
        "innovation",
        "dự án khởi nghiệp",
        "pitching",
        "gọi vốn",
    ],
    "business": ["kinh doanh", "quản trị", "business", "kinh tế", "logistics", "chuỗi cung ứng", "thương mại"],
    "marketing": ["marketing", "tiếp thị", "thương hiệu", "quảng cáo", "brand", "truyền thông marketing"],
    "finance": ["tài chính", "chứng khoán", "đầu tư", "ngân hàng", "finance", "fintech", "kế toán", "kiểm toán"],
    "design": [
        "thiết kế",
        "design",
        "poster",
        "logo",
        "ui ux",
        "đồ họa",
        "đồ hoạ",
        "mỹ thuật",
        "kiến trúc",
        "thời trang",
        "minh họa",
        "hội họa",
    ],
    "research": ["nghiên cứu khoa học", "nckh", "research", "bài báo khoa học", "paper", "công trình nghiên cứu"],
    "science": ["khoa học tự nhiên", "sinh học", "hóa học", "vật lý", "toán học", "olympic toán", "y sinh"],
    "engineering": [
        "robot",
        "robocon",
        "kỹ thuật",
        "cơ khí",
        "=IoT",
        "=STEM",
        "kỹ thuật điện tử",
        "mạch điện tử",
        "vi mạch",
        "bán dẫn",
        "ngành xây dựng",
        "công trình xây dựng",
        "kỹ sư xây dựng",
        "kết cấu",
        "hệ thống nhúng",
        "drone",
        "năng lượng tái tạo",
        "năng lượng sạch",
        "năng lượng xanh",
        "tự động hóa",
    ],
    "communication": [
        "truyền thông",
        "hùng biện",
        "tranh biện",
        "=MC",
        "nhiếp ảnh",
        "cuộc thi ảnh",
        "video",
        "phim ngắn",
        "cuộc thi viết",
        "báo chí",
        "content",
        "sáng tác",
        "viết truyện",
        "thơ",
        "tiếng anh",
    ],
    "social_impact": [
        "cộng đồng",
        "môi trường",
        "bền vững",
        "sustainability",
        "xã hội",
        "=ESG",
        "biến đổi khí hậu",
        "tình nguyện",
        "social impact",
        "đô thị xanh",
    ],
}
_CATEGORY_SETS = {cat: CueSet([(c, 1.0) for c in cues]) for cat, cues in _CATEGORY_CUES.items()}
CATEGORY_DISCIPLINES = {
    "hackathon": ["technology"],
    "programming": ["technology"],
    "ai_data": ["ai_data", "technology"],
    "case_study": ["business"],
    "startup": ["business"],
    "business": ["business"],
    "marketing": ["marketing"],
    "finance": ["finance"],
    "design": ["design"],
    "research": ["research"],
    "science": ["science"],
    "engineering": ["engineering"],
    "communication": ["communication"],
    "social_impact": ["other"],
}


def extract_categories(doc: ParsedDocument, ex: Extraction) -> None:
    title = stated.without_organisations(clean_title(doc.title) or "")
    body = stated.about_the_contest(stated.without_organisations(doc.text[:15000]))
    accented = is_accented(title + " " + body[:2000])
    kt, kb, ft, fb = keep_norm(title), keep_norm(body), fold(title), fold(body)
    scores = {}
    for cat, cues in _CATEGORY_SETS.items():
        s = 3.0 * sum(n for _, _, n in cues.hits(title, kt, ft, accented))
        s += 0.5 * sum(min(n, 4) for _, _, n in cues.hits(body, kb, fb, accented))
        if s:
            scores[cat] = s
    if not scores:
        return
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    top = ranked[0][1]
    cats = [c for c, s in ranked if s >= max(2.0, top * 0.45)][:3]
    if cats:
        ex.set("categories", cats, doc.title, 0.6, stated.CATEGORIES_METHOD)
        disc = []
        for c in cats:
            for d in CATEGORY_DISCIPLINES[c]:
                if d not in disc:
                    disc.append(d)
        ex.set("disciplines", disc, doc.title, 0.5)


def extract_jsonld(doc: ParsedDocument, ex: Extraction) -> None:
    for ev in doc.jsonld_events[:1]:
        name = ev.get("name")
        if isinstance(name, str):
            ex.set("title", squash_ws(name), f"JSON-LD Event.name: {name}", 0.9, "jsonld")
        for key, fname in (("startDate", "event_starts_on"), ("endDate", "event_ends_on")):
            v = ev.get(key)
            if isinstance(v, str) and re.match(r"\d{4}-\d{2}-\d{2}", v):
                ex.set(fname, v[:10], f"JSON-LD Event.{key}: {v}", 0.9, "jsonld")
        org = ev.get("organizer")
        if isinstance(org, dict) and isinstance(org.get("name"), str):
            ex.set("organizer_name", org["name"], f"JSON-LD Event.organizer: {org['name']}", 0.85, "jsonld")
        mode = ev.get("eventAttendanceMode", "")
        if isinstance(mode, str) and mode:
            m = {
                "OnlineEventAttendanceMode": "online",
                "OfflineEventAttendanceMode": "offline",
                "MixedEventAttendanceMode": "hybrid",
            }
            for k, v in m.items():
                if mode.endswith(k):
                    ex.set("participation_mode", v, f"JSON-LD Event.eventAttendanceMode: {mode}", 0.9, "jsonld")


def extract_links(doc: ParsedDocument, ex: Extraction) -> None:
    from urllib.parse import urlsplit

    if doc.kind == "pdf" and re.search(r"(?im)^\s*(?:thể lệ|rules and regulations|official rules)\s*$", doc.text[:900]):
        ex.set("rules_url", clean_link(doc.url), doc.title or "Thể lệ", 0.9)

    forms = {}
    for link in doc.links:
        url = clean_link(link.url)
        if not url or not link.context or not re.search(r"\b(dang ky|dang ki|register|apply)\b", fold(link.context)):
            continue
        parts = urlsplit(url)
        if parts.hostname in ("forms.gle", "forms.office.com") or (
            parts.hostname == "docs.google.com" and parts.path.startswith("/forms/")
        ):
            forms[url] = {"url": url, "label": link.context.strip(" -•")}
    if len(forms) > 1 and len(forms) <= 8:
        ex.set("entry_forms", list(forms.values()), next(iter(forms.values()))["label"], 0.85)
    elif not forms:
        # A single signup heading can govern two labelled links. Require both labels and distinct destinations.
        pair = re.search(
            r"(?im)^[ \t•-]*đăng ký dự thi[^\n]{0,75}\n"
            r"[ \t•-]*(thí sinh chưa có đội):[ \t]*(https://forms\.gle/[a-z0-9_-]+)[ \t]*\n"
            r"[ \t•-]*(thí sinh đã có đội):[ \t]*(https://forms\.gle/[a-z0-9_-]+)[ \t]*$",
            doc.text,
        )
        if pair and pair[2] != pair[4] and {pair[2], pair[4]} <= {link.url for link in doc.links}:
            ex.set("entry_forms", [{"label": pair[i], "url": pair[i + 1]} for i in (1, 3)], pair[0], 0.85)
    explicit_submission = [
        link
        for link in doc.links
        if re.search(r"\b(?:upload|submit) (?:your|an) (?:entry|application) (?:at|via|here)\b", fold(link.context))
    ]
    reg = [(url, link) for link in [*explicit_submission, *doc.registration_links] if (url := clean_link(link.url))]
    if "entry_forms" in ex.fields:
        ex.fields.pop("registration_url", None)
    elif reg:
        # Prefer an actual form over a landing page.
        url, best = min(reg, key=lambda x: 0 if any(h in x[0] for h in ("forms.gle", "docs.google.com/forms")) else 1)
        ex.set("registration_url", url, f"Liên kết “{best.text or url}”", 0.7, stated.REGISTRATION_METHOD)
    elif here := stated.registration_link(doc.links, clean_link):
        ex.set("registration_url", here[0], here[1], 0.7, stated.REGISTRATION_METHOD)
    rules = [(url, link) for link in doc.rules_links if (url := clean_link(link.url))]
    if rules:
        url, first = rules[0]
        ex.set("rules_url", url, first.context or f"Liên kết “{first.text or url}”", 0.6)
    for link in doc.links:
        if re.search(r"\b(?:the le cuoc thi|official rules|competition regulations)\b", fold(link.context)):
            dest = clean_link(link.url)
            if dest and dest.startswith("https://") and not re.search(r"\b(?:dang ky|register)\b", fold(link.context)):
                ex.set("rules_url", dest, link.context, 0.59)


_REDIRECTORS = {
    "l.facebook.com": "u",
    "lm.facebook.com": "u",
    "www.google.com": "q",
    "google.com": "q",
}
_TRACKING = re.compile(r"^(utm_[a-z]+|fbclid|gclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi)$", re.I)
MAX_URL_LENGTH = 600  # competitions.registration_url / rules_url


def clean_link(url: str | None) -> str | None:
    """Unwrap click-tracking redirectors (l.facebook.com/l.php?u=…), drop tracking parameters, and refuse URLs that
    are still too long to be a stable identifier."""
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    if not url:
        return None
    for _ in range(2):  # a redirector can wrap another one
        parts = urlsplit(url)
        param = _REDIRECTORS.get((parts.hostname or "").lower())
        if not param or (parts.hostname or "").endswith("google.com") and parts.path != "/url":
            break
        target = dict(parse_qsl(parts.query)).get(param)
        if not target or not target.startswith(("http://", "https://")):
            break
        url = target
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not _TRACKING.match(k)]
    url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    return url if len(url) <= MAX_URL_LENGTH else None


def extract_skills(doc: ParsedDocument, ex: Extraction) -> None:
    from conexus.skills.taxonomy import match_skills

    # Only explicit requirement wording makes a skill "official"; other mentions are context, not demands.
    req_ctx = re.compile(r"(yêu cầu|đòi hỏi|cần có|bắt buộc|requirements?|required|must have)", re.I)
    seen = {}
    for _, sent in sentences(doc.text[:20000]):
        mentions = match_skills(sent)
        if not mentions:
            continue
        official = bool(req_ctx.search(sent))
        for m in mentions:
            prev = seen.get(m.slug)
            if prev is None or (official and not prev["official"]):
                seen[m.slug] = {"slug": m.slug, "official": official, "evidence": _clip(sent, 200)}
    ex.skill_mentions = list(seen.values())[:25]


def extract_entry_requirements(doc: ParsedDocument, ex: Extraction) -> None:
    """Read short, explicitly labelled criteria and submission instructions."""
    for line in doc.text.splitlines():
        entry = line.strip(" \t-•")
        if (
            len(entry) <= 270
            and re.match(
                r"(?i)^(?:tất cả (?:các )?tác phẩm (?:đều )?phải |đề án dự thi định dạng |"
                r"(?:bài|sản phẩm|tác phẩm) dự thi (?:phải |là |bao gồm |được trình bày )|"
                r"thí sinh (?:phải |cần )?(?:gửi|nộp) (?:hình ảnh|video clip|bản thuyết minh))",
                entry,
            )
            and not re.search(r"(?i)\b(?:bản quyền|vi phạm|chưa từng|không được|sở hữu)\b", entry)
        ):
            ex.set("deliverables", entry, entry, 0.72)
        if item := re.search(r"(?i)\bthí sinh gửi (hình ảnh và video clip dự thi) qua:", entry):
            ex.set("deliverables", item[1], item[0], 0.74)
        if item := re.search(r"(?i)(?:^|: )(nộp trọn bộ hồ sơ dự thi gồm [^\n]{12,230})$", entry):
            ex.set("deliverables", item[1], entry, 0.79)
    for _, statement in sentences(doc.text):
        if len(statement) > 330:
            continue
        heading = re.match(
            r"(?i)^(?:[-•]\s*)?(?:judging criteria|evaluation criteria|tiêu chí (?:chấm điểm|đánh giá))\s*:\s*(.+)",
            statement,
        )
        if heading:
            ex.set("judging_criteria", heading[1], statement, 0.83)
        criteria = re.search(
            r"(?i)\b(?:entries|projects|submissions) (?:are|will be) judged (?:on|based on) (.+)", statement
        )
        if criteria and not re.match(r"(?i)^(?:a|the) (?:panel|jury|committee)\b", criteria[1]):
            ex.set("judging_criteria", criteria[1], statement, 0.8)
        if re.match(
            r"(?i)^(?:you (?:must|may|can) (?:submit|upload) (?:between \d|up to \d|a \d)|"
            r"for each (?:entry|project), you must (?:create|submit|upload))\b",
            statement,
        ):
            ex.set("deliverables", statement, statement, 0.79)
    criteria_block = re.search(
        r"(?im)^criteria for all (?:the )?categories:[ \t]*\n"
        r"((?:[^\n]+\n){2,8}?)(?=\s*(?:NB\b|note:|what we (?:are|do)|$))",
        doc.text,
    )
    if criteria_block and len(criteria_block[1]) <= 700:
        ex.set("judging_criteria", criteria_block[1].strip(), criteria_block[0], 0.84)


def extract_online_submission_window(doc: ParsedDocument, ex: Extraction) -> None:
    """An explicitly timed portal window, separate from postal delivery and event dates."""
    for window in re.finditer(r"(?im)^\s*submission period:[ \t]*([^\n]{15,180})", doc.text):
        if "online registration" not in fold(doc.text[window.end() : window.end() + 250]):
            continue
        dates = find_dates(window[1])
        zone = re.search(r"\((JST|GMT|UTC|ICT)\)", window[1])
        if len(dates) != 2 or not zone or dates[1].time is None:
            continue
        opening, closing = (mention.as_date() for mention in dates)
        if not opening or not closing or closing < opening:
            continue
        offsets = {"JST": 9, "GMT": 0, "UTC": 0, "ICT": 7}
        cutoff = datetime.combine(closing, dates[1].time, timezone(timedelta(hours=offsets[zone[1]])))
        local = cutoff.astimezone(timezone(timedelta(hours=7)))
        ex.set("registration_opens_on", opening.isoformat(), window[0], 0.97)
        ex.set(
            "registration_deadline",
            {"date": local.date().isoformat(), "time": local.time().isoformat()},
            window[0],
            0.97,
        )
        break


def extract_all(
    doc: ParsedDocument, *, reference: date, institutions: list[tuple[str, list[str]]], site_name: str | None = None
) -> Extraction:
    ex = Extraction()
    title = clean_title(doc.title, site_name or doc.site_name)
    if title:
        ex.set("title", title, doc.title, 0.75)
    label = re.search(
        r"(?im)^\s*[-•*]?\s*(?:tên cuộc thi|competition name|tên chương trình)\s*:\s*(.{4,200})$", doc.text
    )
    if label:
        named = clean_title(label.group(1))
        if named:
            ex.set("title", named, label.group(0), 0.85)
    for tag in title_tags(doc.title):
        scope = REGION_SCOPES.get(fold(tag))
        if scope:
            ex.set("geographic_scope", scope, doc.title, 0.6)
        cities = detect_cities(fold(tag))
        if cities:
            ex.set("venue_city", cities[0], doc.title, 0.45)
    if is_letterhead(doc.title):
        named = title_from_body(doc.text)
        if named:
            ex.set("title", named, named, 0.8)
    # Extract a stated purpose, bounded to the clause so attribution and neighbouring topics cannot bleed in.
    purpose = re.search(r"(?:^|\n)Nhằm ([^.;:\n]{25,210})[.;]", doc.text[:3000], re.I)
    if purpose and not re.search(r",\s*[A-ZĐ]", purpose[1]):
        objective = purpose[1].strip()
        ex.set("overview", "Mục tiêu của cuộc thi là " + objective[0].lower() + objective[1:] + ".", purpose[0], 0.8)
    for _, sent in sentences(doc.text[:3000]):
        if "chinh la cuoc thi danh cho ban" in fold(sent):
            continue
        if 35 <= len(sent) <= 280 and re.search(
            r"\b(?:là (?:cuộc thi|sân chơi)|nhằm (?:tìm kiếm|khuyến khích)|is a competition)\b", sent, re.I
        ):
            ex.set("overview", sent, sent, 0.76)
            break
    for line in doc.text.splitlines():
        m = re.match(
            r"^\s*[-•]?\s*(bài dự thi gồm|hồ sơ dự thi gồm|sản phẩm cần nộp|"
            r"tiêu chí (?:chấm điểm|đánh giá))\s*:\s*(.{5,280})$",
            line,
            re.I,
        )
        if m:
            key = "judging_criteria" if fold(m[1]).startswith("tieu chi") else "deliverables"
            ex.set(key, m[2], line, 0.78)
    proposal = re.search(
        r"(?im)^\s*[•*-]?\s*(concept proposal \(mandatory\):\s*maximum of [^\n]{5,150}?\bwords\))", doc.text
    )
    dossier = re.search(r"(?im)\bapplication dossier includes:[ \t]*\n((?:[ \t]*[•*-][ \t]+[^\n]+\n?)+)", doc.text)
    mandatory = _mandatory_application_items(dossier[1]) if dossier else None
    if mandatory:
        ex.set("deliverables", mandatory, mandatory, 0.83)
    elif proposal:
        ex.set("deliverables", proposal[1], proposal[0], 0.8)
    checklist = re.search(
        r"(?im)^[ \t]*(?:[-•][ \t]*)?hồ sơ cần nộp:[ \t]*\n"
        r"((?:[ \t]*\+[ \t]+[^\n]+\n?){2,})",
        doc.text,
    )
    if checklist:
        items = [item.strip().removeprefix("+").strip() for item in checklist[1].splitlines()]
        value = "\n".join(items)
        if len(items) <= 8 and len(value) <= 700:
            ex.set("deliverables", value, checklist[0], 0.82)
    extract_entry_requirements(doc, ex)
    extract_jsonld(doc, ex)
    extract_dates(doc, ex, reference)
    extract_online_submission_window(doc, ex)
    extract_team_size(doc, ex)
    extract_money(doc, ex)
    extract_mode_location(doc, ex)
    extract_eligibility(doc, ex, institutions)
    extract_organizer(doc, ex)
    extract_categories(doc, ex)
    extract_links(doc, ex)
    extract_skills(doc, ex)
    extract_topics(doc, ex)
    return ex


def extract_topics(doc: ParsedDocument, ex: Extraction) -> None:
    found = read_topics(doc.text)
    if found:
        ex.set("topics", found[0], found[1], 0.8, TOPICS_METHOD)


# --------------------------------------------------------------------------------------------- letterhead titles
# Official PDFs start with the issuing body ("BỘ GIÁO DỤC VÀ ĐÀO TẠO", "TRƯỜNG ĐẠI HỌC ..."); the competition is
# named after the document type ("THỂ LỆ Cuộc thi “...”", "THÔNG BÁO Về việc ... Cuộc thi ... Chủ đề: "..."").
_LETTERHEAD = re.compile(
    r"^\s*(?:\d+\s+)?(?:phụ lục\s*\d*\s+)?"
    r"(BỘ|TRƯỜNG|ĐẠI HỌC|HỌC VIỆN|CỘNG HÒA|ỦY BAN|UBND|THÀNH ĐOÀN|ĐOÀN|HỘI|KHOA|SỞ|VIỆN|TRUNG TÂM|BAN|CÔNG TY)\b",
    re.I,
)
_DOC_TYPE = re.compile(r"\b(THỂ LỆ|THÔNG BÁO|KẾ HOẠCH|QUYẾT ĐỊNH|ĐIỀU LỆ)\b")
_COMP_WORD = re.compile(r"\b(cuộc thi|hội thi|giải thưởng)\b", re.I)
_NAME_STOP = re.compile(r"\s(?:Chủ đề|Kính gửi|Căn cứ|Với tinh thần|Theo kế hoạch|I\.|1\.|II\.)(?=\s|:)")
_THEME = re.compile(r"^\s*Chủ đề\s*:\s*[“\"]([^”\"]{3,120})[”\"]")


def is_letterhead(title: str | None) -> bool:
    if not title:
        return True
    t = squash_ws(title)
    letters = [c for c in t if c.isalpha()]
    upper = bool(letters) and sum(c.isupper() for c in letters) / len(letters) > 0.75
    return bool(_LETTERHEAD.match(t)) and upper and not _COMP_WORD.search(t) and len(t.split()) <= 10


def title_from_body(text: str) -> str | None:
    head = squash_ws(text[:4000])
    m = _DOC_TYPE.search(head)
    if not m:
        return None
    rest = head[m.end() : m.end() + 500]
    c = _COMP_WORD.search(rest)
    if not c or c.start() > 160:
        return None
    seg = rest[c.start() :]
    word = seg[: c.end() - c.start()]
    after = seg[len(word) :]
    q = re.match(r"\s*[“\"]([^”\"]{3,180})[”\"]", after)
    if q:
        name = f"{word} {q.group(1).strip()}"
        tail = after[q.end() :]
    else:
        stop = _NAME_STOP.search(after)
        body = after[: stop.start()] if stop else after[:120]
        body = re.split(r"[.;]\s", body)[0].strip(" ,:-–")
        if len(body) < 4:
            return None
        name = f"{word} {body}"
        tail = after[len(body) + 1 :] if not stop else after[stop.start() :]
    theme = _THEME.match(tail)
    if theme and theme.group(1).lower() not in name.lower():
        name = f"{name} – {theme.group(1).strip()}"
    name = name[0].upper() + name[1:]
    return name[:300]
