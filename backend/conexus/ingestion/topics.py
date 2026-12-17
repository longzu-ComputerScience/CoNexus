"""Topics a competition page lists: the fields, tracks, boards or categories an entry belongs to or picks from.

Read by rules from the page's lines, never guessed: a heading that names such a list ("Lĩnh vực dự thi", "Các bảng
thi", "Hạng mục", "Competition themes"), optionally one lead-in line ending with a colon, then the items, either as
list lines of one marker type (sub-bullets under lettered items are skipped as details) or written inline after the
colon. Divisions by audience, special prizes, leaderboards and the knowledge an exam covers are not topics.

The result says whether the organizer only suggests the directions (kind "suggested") and whether the list does not
limit entries (open: "nhưng không hạn chế", "Khác", "Open Track"). Evaluated in eval/topics.py.
"""

from __future__ import annotations

import re

from conexus.text import fold

METHOD = "rules-topics-v3"

_CUE = re.compile(
    r"\b(linh vuc|bang thi|cac bang|bang noi dung|hang muc|tuyen noi dung|nhom chu de|nhom thach thuc|chu de du thi"
    r"|huong sang tac|competition themes?|themes|tracks?|categories|challenge areas)\b"
)
# Lists that are not entry topics, recognised from the heading, the lead-in or the line before them.
_NOT_TOPICS = re.compile(
    r"\b(giai thuong|giai chuyen de|co cau giai|prizes?|awards?|xep hang|leaderboard|kien thuc|cong bo sau"
    r"|doi tuong|bang sinh vien|bang hoc sinh|criteria|tieu chi)\b"
)
_SUGGESTED = re.compile(r"\b(goi y|khuyen khich|suggested|encourag\w*)\b")
_OPEN = re.compile(r"\b(khong han che|khong gioi han|bat ky linh vuc|moi linh vuc|open track|any field)\b")

# Item markers by type. A list holds items of one type; dashes under letters are the letters' details.
_MARKERS = [
    ("check", re.compile(r"^[☐□■▢]\s*")),
    ("roman", re.compile(r"^(?:[IVX]{1,4})[.)]\s+")),
    ("letter", re.compile(r"^[A-H][.)]\s+")),
    ("number", re.compile(r"^\d{1,2}(?:\.\d{1,2})*[.)]?\s+(?=\D)")),
    ("dash", re.compile(r"^[-–•+*▪○●]\s*")),
]
# A label in front of an item's name: "Bảng 1:", "Theme 2:", "C3 –", "Track A:".
_LABEL = re.compile(
    r"^(?:(?:bảng|bang|theme|track|hạng mục|hang muc|nhóm|nhom)\s*\w{1,3}\s*[:.–-]|[A-Z]\d\s*[–-])\s*", re.I
)
# PDF text can split a syllable after its initial consonants ("Kh ởi nghiệp", "công ngh ệ"); no Vietnamese syllable
# is consonants alone, so such a fragment joins the next one when that starts with a Vietnamese vowel.
_SPLIT_SYLLABLE = re.compile(
    r"\b([bcdđghklmnpqrstvxBCDĐGHKLMNPQRSTVX][bcdđghklmnpqrstvx]{0,2}) "
    r"(?=[ăâêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ])"
)
_SENTENCE = re.compile(r"[.!?]\s+[A-ZĐ]")
_ABOUT_ENTRANTS = re.compile(
    r"^(thi sinh|khong la|khong phai|moi (thi sinh|doi|nguoi)|nguoi (tham gia|du thi)|sinh vien)\b"
)
_OTHER = re.compile(r"^(khac|khác|other)\b", re.I)
_MAX_WORDS = 24  # PDF text splits words ("ngh ệ"), so names are also capped by length
# Where an item's name ends and its description begins when there is no colon or bracket.
_DETAIL = re.compile(r"\s(?:bao gồm|gồm|including|such as)\s", re.I)


def topic_key(name: str) -> str:
    """Stable key of a topic name: the same wording gives the same key across re-reads."""
    return "-".join(re.sub(r"[^a-z0-9]+", " ", fold(name)).split())[:60] or "topic"


def _marker(line: str) -> tuple[str | None, str]:
    for kind, rx in _MARKERS:
        m = rx.match(line)
        if m:
            return kind, line[m.end() :].strip()
    return None, line


def _name(text: str) -> tuple[str, str | None]:
    """Item name and the detail after it ("Y tế và Sức khỏe: Phát triển AI Agent ..." -> name, detail)."""
    text = _SPLIT_SYLLABLE.sub(r"\1", _LABEL.sub("", text.strip()).strip())
    detail = None
    cuts = [i for i in (text.find("("), text.find(":")) if i >= 3]
    m = _DETAIL.search(text)
    if m and m.start() >= 3:
        cuts.append(m.start())
    if cuts:
        i = min(cuts)
        text, detail = text[:i], (text[i:].lstrip(" :").strip() or None)
    return text.strip(" .;,–-"), detail


def _plausible(name: str) -> bool:
    words = name.split()
    return 1 <= len(words) <= _MAX_WORDS and len(name) <= 140 and not name.endswith("?") and not _SENTENCE.search(name)


def _inline(text: str, commas: bool) -> list[str]:
    if text.count("☐") >= 2:
        parts = text.split("☐")
    elif ";" in text:
        parts = text.split(";")
    elif commas:
        parts = text.split(",")
    else:
        return []
    return [p.strip() for p in parts if p.strip()]


def _finish(heading: str, items: list[tuple[str, str | None]], after: str) -> dict | None:
    ctx = fold(heading)
    open_list = bool(_OPEN.search(ctx))
    kept = []
    for name, detail in items:
        if _OTHER.match(name):
            open_list = True
            continue
        if _OPEN.search(fold(name)):
            open_list = True
        if fold(name).startswith(("ngoai ra", "luu y")) or (detail and detail.endswith(":")):
            continue  # a lead-in ("Cuộc thi gồm 6 hạng mục ảnh đơn:") that shares the items' marker
        kept.append({"key": topic_key(name), "name": name, "detail": detail[:300] if detail else None})
    if "open track" in fold(after) and not any("open track" in fold(i["name"]) for i in kept):
        kept.append({"key": "open-track", "name": "Open Track", "detail": None})
        open_list = True
    names = [fold(i["name"]) for i in kept]
    if not 2 <= len(kept) <= 12 or len(set(names)) < len(names):
        return None
    if sum(n.startswith("giai ") for n in names) * 2 >= len(names):
        return None
    if any(_ABOUT_ENTRANTS.match(n) for n in names):
        return None  # conditions on who may enter, listed under "Đối tượng ... các lĩnh vực"
    return {"kind": "suggested" if _SUGGESTED.search(ctx) else "tracks", "open": open_list, "items": kept}


def read_topics(text: str) -> tuple[dict, str] | None:
    """The first topic list on the page and the passage it was read from, or None."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for i, line in enumerate(lines):
        f = fold(line)
        if not _CUE.search(f) or len(line) > 400:
            continue
        if _marker(line)[0] in ("dash", "check") and line.rstrip().endswith("."):
            continue  # a bulleted sentence that mentions categories ("- Người tham gia các hạng mục ... 18 tuổi.")
        before = fold(lines[i - 1]) if i else ""
        if _NOT_TOPICS.search(f) or _NOT_TOPICS.search(before):
            continue
        heading, j = line, i + 1
        # One lead-in line ending with a colon may follow the heading ("Cuộc thi tập trung vào ba lĩnh vực:").
        if j < len(lines) and _marker(lines[j])[0] is None and lines[j].rstrip().endswith(":") and len(lines[j]) < 300:
            if _NOT_TOPICS.search(fold(lines[j])):
                continue
            heading, j = f"{heading} {lines[j]}", j + 1
        # Inline: the items follow a colon on the heading or lead-in, or fill the next line as checkboxes.
        colon = heading.rfind(":")
        tail = heading[colon + 1 :] if colon >= 0 else ""
        # The cue names the list, so it comes before the colon ("Ban giám khảo: chuyên gia các lĩnh vực ..." is not).
        if len(tail.strip()) >= 15 and not _CUE.search(fold(heading[:colon])):
            continue
        inline_src = tail if len(tail.strip()) >= 15 else ""
        if not inline_src and j < len(lines) and lines[j].count("☐") >= 2:
            inline_src, k = "", j
            while k < len(lines) and lines[k].count("☐") >= 1:
                inline_src += " " + re.sub(r"^\d+\s+", "", lines[k])
                k += 1
            j = k
        if inline_src:
            # Commas in running prose join disciplines and clauses as often as topics, so a comma list counts only
            # directly under a short heading that names it ("IV. LĨNH VỰC DỰ THI").
            commas = bool(i) and len(lines[i - 1]) < 80 and bool(_CUE.search(before))
            parts = _inline(inline_src, commas)
            found = _finish(heading, [_name(p) for p in parts], lines[j] if j < len(lines) else "")
            if found and all(_plausible(x["name"]) for x in found["items"]):
                return found, heading[:280]
            continue
        kind, items, k = None, [], j
        while k < len(lines):
            mk, body = _marker(lines[k])
            if mk is None:
                break
            if kind is None:
                kind = mk
            elif mk != kind:
                if mk == "dash" and kind in ("letter", "roman", "number"):
                    k += 1  # a detail of the previous item
                    continue
                break
            if body.rstrip().endswith(":") and items:
                break  # the next heading ("- Giải thưởng cuộc thi:")
            name, detail = _name(body)
            if not _plausible(name):
                break
            items.append((name, detail))
            k += 1
        if not items:
            continue
        found = _finish(heading, items, lines[k] if k < len(lines) else "")
        if found:
            evidence = " ".join([heading, *(lines[x] for x in range(j, min(k, j + 3)))])
            return found, evidence[:280]
    return None
