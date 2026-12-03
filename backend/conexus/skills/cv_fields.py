"""Profile field suggestions from a CV the person uploaded. Rule-based, nothing is saved here.

Only fields that help matching are suggested: institution, major, study year and study disciplines. Each suggestion
carries the line of the CV it came from, so the person can judge it. Personal data a matching service does not need
(date of birth, gender, address, phone, ID numbers, photos) is never extracted, even when present.

The CV is untrusted input: it is only searched with fixed patterns, never interpreted as instructions.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass

from conexus.text import fold

# Major keywords -> study discipline codes (models.identity.DISCIPLINES). Folded (no accents), matched as words.
_DISCIPLINE_KEYWORDS: list[tuple[str, str]] = [
    (r"tri tue nhan tao|artificial intelligence|khoa hoc du lieu|data science|machine learning", "ai_data"),
    (
        r"cong nghe thong tin|khoa hoc may tinh|ky thuat phan mem|he thong thong tin|an toan thong tin"
        r"|computer science|software engineering|information technology|information systems",
        "technology",
    ),
    (r"ky thuat (dien|co khi|xay dung|hoa|dieu khien|o to)|engineering|co dien tu", "engineering"),
    (r"tai chinh|ngan hang|ke toan|kiem toan|finance|banking|accounting", "finance"),
    (r"marketing|thuong mai dien tu", "marketing"),
    (r"quan tri kinh doanh|kinh doanh quoc te|kinh te|business administration|economics|logistics", "business"),
    (r"thiet ke|my thuat|design", "design"),
    (r"bao chi|truyen thong|quan he cong chung|communication|journalism", "communication"),
    (r"\bluat\b|\blaw\b", "law"),
    (r"y khoa|duoc|dieu duong|medicine|pharmacy", "health"),
    (r"su pham|giao duc|education", "education"),
    (r"vat ly|hoa hoc|sinh hoc|toan hoc|physics|chemistry|biology|mathematics", "science"),
]

_MAJOR = re.compile(
    r"^\s*(?:chuyên ngành|ngành học|ngành|major|field of study)\s*[:\-–]\s*(.{3,120}?)\s*$", re.I | re.M
)
_YEAR_VI = re.compile(r"sinh viên năm (?:thứ )?(\d|nhất|hai|ba|tư|bốn|năm)\b", re.I)
_YEAR_EN = re.compile(
    r"\b(1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth)[- ]year (?:student|undergraduate)\b", re.I
)
_YEAR_WORDS = {
    "nhất": 1, "hai": 2, "ba": 3, "tư": 4, "bốn": 4, "năm": 5,
    "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, "5th": 5, "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5,
}  # fmt: skip


@dataclass
class FieldSuggestion:
    field: str
    value: object
    display: str
    evidence: str


def _line(text: str, start: int, end: int) -> str:
    a = text.rfind("\n", 0, start) + 1
    b = text.find("\n", end)
    return " ".join(text[a : b if b != -1 else len(text)].split())[:200]


def suggest(text: str, institutions: list[tuple[uuid.UUID, str, str | None, list[str]]]) -> list[FieldSuggestion]:
    out: list[FieldSuggestion] = []

    # Institution: the longest name, short name or alias found as a whole phrase on one line of the CV.
    labels = [
        (fold(label), inst_id, name)
        for inst_id, name, short, aliases in institutions
        for label in [name, *(aliases or []), *([short] if short and len(short) >= 3 else [])]
    ]
    best = None
    for line in text.splitlines():
        fl = fold(line)
        if not fl:
            continue
        for f, inst_id, name in labels:
            if (best is None or len(f) > best[0]) and re.search(rf"(?<![a-z0-9]){re.escape(f)}(?![a-z0-9])", fl):
                best = (len(f), inst_id, name, " ".join(line.split())[:200])
    if best:
        out.append(FieldSuggestion("institution_id", str(best[1]), best[2], best[3]))

    m = _MAJOR.search(text)
    major = m.group(1).strip(" .,;") if m else None
    if major:
        out.append(FieldSuggestion("major", major, major, _line(text, m.start(), m.end())))

    m = _YEAR_VI.search(text) or _YEAR_EN.search(text)
    if m:
        raw = m.group(1).lower()
        year = int(raw) if raw.isdigit() else _YEAR_WORDS.get(raw)
        if year and 1 <= year <= 8:
            out.append(FieldSuggestion("study_year", year, f"Năm {year}", _line(text, m.start(), m.end())))

    # Disciplines come from the stated major only, not from every word in the CV.
    codes = disciplines_from_major(major) if major else []
    if codes:
        out.append(FieldSuggestion("disciplines", codes, ", ".join(codes), f"Từ ngành học: {major}"))
    return out


def disciplines_from_major(major: str) -> list[str]:
    """Study discipline codes for a stated major (whole-word keyword match on the folded text, at most three)."""
    fm = fold(major)
    codes = [code for pat, code in _DISCIPLINE_KEYWORDS if re.search(rf"\b(?:{pat})\b", fm)]
    return list(dict.fromkeys(codes))[:3]
