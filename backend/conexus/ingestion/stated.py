"""Facts a listing states in its own layout: labelled lines, a heading with bullets under it, a "TẠI ĐÂY" link.

Read by rules from the page's lines, never guessed. They cover what the older sentence rules missed on the pages of
the open catalogue (docs/evaluation.md): prizes in other currencies, the sign-up link behind "here", and rounds whose
dates sit on a line under the round's name. Measured with eval/stated.py.
"""

from __future__ import annotations

import re
from urllib.parse import urlsplit

from conexus.text import fold, squash_ws

PRIZE_METHOD = "rules-prize-v2"
REGISTRATION_METHOD = "rules-registration-v2"
ROUNDS_METHOD = "rules-rounds-v3"
ORGANIZER_METHOD = "rules-organizer-v2"
CATEGORIES_METHOD = "rules-categories-v3"

# ------------------------------------------------------------------------------------------------- prizes
_CURRENCY = r"(?:eur|euro|usd|rmb|cny|hkd|gbp|jpy|aud|sgd|krw|nhân dân tệ|yên|won|vnđ|vnd|đồng|triệu|tỷ)"
PRIZE_MONEY = re.compile(
    rf"(?:[€$£¥]\s?\d[\d.,]*|\b{_CURRENCY}\s?\d[\d.,]*\d|\b\d[\d.,]*\s?(?:[€$£¥₫đ]\B|{_CURRENCY}\b))", re.I
)
# Something a winner receives, when no sum is given.
_REWARD = re.compile(
    r"\b(giay chung nhan|chung nhan|bang khen|cup|huy chuong|hien vat|qua tang|phan qua|tri gia|xuat ban|hoc bong"
    r"|voucher|certificates?|trophy|medals?|exhibition|trien lam|may tinh|may anh|ong kinh)\b"
)
_BULLET = re.compile(r"^\s*[-–•+*▪○●]\s*")
_NUMBERED = re.compile(r"^\s*(?:\d{1,2}|[IVX]{1,4}|[a-z])[.)]\s*", re.I)
_PRIZE_LABEL = re.compile(
    r"^(?:co cau |tong |tong gia tri |gia tri )*(?:giai thuong|prizes?|awards?|total prize(?: pool)?)"
    r"(?: cuoc thi| and awards| & awards| pool| va quyen loi| gom)?$"
)
_HEADLINE = re.compile(
    r"\bcơ hội (?:nhận|giành|rinh)\s+(.{3,80}?)\s+(?:tại|từ|cùng|với)\s+(?:cuộc thi|hội thi)\b", re.I
)
MAX_PRIZE_LINES = 12


def _heading(line: str) -> str:
    return fold(_NUMBERED.sub("", _BULLET.sub("", line)).strip(" :.")).strip()


def prize(text: str, title: str | None) -> tuple[str, str, float] | None:
    """(prize text, evidence, confidence): the list under a prize heading, else a labelled line, else the headline."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for i, line in enumerate(lines):
        if len(line) > 60 or not _PRIZE_LABEL.match(_heading(line)):
            continue
        items = []
        for nxt in lines[i + 1 :]:
            if not _BULLET.match(nxt) and not (items and items[-1].endswith(":")):
                break
            items.append(squash_ws(_BULLET.sub("", nxt)))
            if len(items) == MAX_PRIZE_LINES:
                break
        if items and any(PRIZE_MONEY.search(x) or _REWARD.search(fold(x)) for x in items):
            body = "\n".join(items)
            if len(body) > 1200:
                body = body[:1200].rsplit("\n", 1)[0]
            return body, f"{line} {items[0]}", 0.78
    for line in lines:
        label, colon, rest = _BULLET.sub("", line).partition(":")
        if not (colon and len(label) <= 60 and 4 <= len(rest.strip()) <= 500 and _PRIZE_LABEL.match(_heading(label))):
            continue
        if PRIZE_MONEY.search(rest) or _REWARD.search(fold(rest)):
            return squash_ws(rest), line, 0.74
    head = _HEADLINE.search(title or "")
    if head and (PRIZE_MONEY.search(head[1]) or _REWARD.search(fold(head[1]))):
        return f"Tiêu đề nguồn nêu: {squash_ws(head[1])}", title or "", 0.5
    return None


# ------------------------------------------------------------------------------------------------- registration
_HERE = re.compile(r"^(?:tai day|o day|here|link|click here|tham gia|dang ky.*|form.*|bieu mau.*|trang dang ky)$")
_SIGN_UP = re.compile(r"\b(dang ky|dang ki|register|registration|sign up|enter|entry form|nop bai|gui tac pham)\b")
_NOT_SIGN_UP = re.compile(r"\b(mua ve|ve tham du|tuyen|cong tac vien|ho tro ghep doi|nhan ban tin|newsletter)\b")
# A post describes the competition; it is not where one signs up, and a "here" to it would mislead.
_POST_HOSTS = (
    "facebook.com",
    "www.facebook.com",
    "m.facebook.com",
    "instagram.com",
    "www.instagram.com",
    "youtube.com",
)


def registration_link(links: list, clean) -> tuple[str, str] | None:
    """(url, evidence): the link whose own sentence tells entrants to sign up with it ("Đăng ký tham dự TẠI ĐÂY").

    A sentence only about signing up wins over "Thông tin chi tiết và đăng ký TẠI ĐÂY". `clean` unwraps redirectors.
    """
    best = None
    for link in links:
        ctx = fold(link.context or "")
        if not ctx or not _HERE.match(fold(link.text).strip(" .:")):
            continue
        if not _SIGN_UP.search(ctx) or _NOT_SIGN_UP.search(ctx):
            continue
        url = clean(link.url)
        at = urlsplit(url or "")
        if not url or (at.hostname or "") in _POST_HOSTS:
            continue
        if at.hostname == "drive.google.com" and at.path.startswith("/drive/"):
            continue  # a folder of documents
        rank = 1 if re.search(r"\b(chi tiet|thong tin|the le|details?)\b", ctx) else 0
        if best is None or rank < best[0]:
            best = (rank, url, link.context)
    return (best[1], best[2]) if best else None


# ------------------------------------------------------------------------------------------------- rounds
_ROUND_NAME = (
    r"(?:vòng|round|giai đoạn|phase)\s+(?:\d{1,2}|[IVX]{1,4}|một|hai|ba|sơ khảo|sơ loại|sơ kết|sơ tuyển|loại|bán kết"
    r"|chung kết|chung khảo|tuyển chọn|bình chọn(?: trực tuyến)?|thuyết trình|thực hành|one|two|three)"
)
_ROUND_HEAD = re.compile(
    rf"^\s*(?:[-–•+*▪]|\d{{1,2}}[.)]|[a-z][.)])?\s*({_ROUND_NAME}\b[^\n:–-]{{0,50}}?)\s*(?:[:–-]\s*(.*))?$", re.I
)
# "Vòng 1 (28/08 - 29/09): Prima": the dates in brackets belong to the round, not to its name.
_ROUND_DATED = re.compile(rf"^(\s*(?:[-–•+*▪]|\d{{1,2}}[.)])?\s*{_ROUND_NAME})\s*\(([^()\n]{{4,40}})\)", re.I)
_WHEN = re.compile(r"^(?:thoi gian|ngay thi|ngay dien ra|time|date|dates|lich)\b")
_HOW = re.compile(r"^(?:hinh thuc|format)\b")
_WHERE = re.compile(r"^(?:dia diem|venue|location)\b")
_ONLINE = re.compile(r"\b(online|truc tuyen)\b")
_OFFLINE = re.compile(r"\b(offline|truc tiep|in person|onsite)\b")


def _mode(text: str) -> str:
    f = fold(text)
    on, off = _ONLINE.search(f), _OFFLINE.search(f)
    return "hybrid" if on and off else "online" if on else "offline" if off else "unknown"


def rounds(text: str, dates_in) -> list[dict]:
    """Rounds written as a name with labelled lines below it ("Vòng 1: ..." then "- Thời gian: ...").

    `dates_in(line)` gives the days a line states. Without any dates, two or more rounds listed with what happens in
    them still tell an entrant what is ahead; they are returned undated, in the page's order.
    """
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    bracketed = {}
    for i, ln in enumerate(lines):
        if (b := _ROUND_DATED.match(ln)) and (days := dates_in(b[2])):
            bracketed[i] = days
            lines[i] = b[1] + ln[b.end() :]
    heads = [(i, m) for i, ln in enumerate(lines) if len(ln) <= 400 and (m := _ROUND_HEAD.match(ln))]
    found: dict[str, dict] = {}
    for n, (i, m) in enumerate(heads):
        stop = heads[n + 1][0] if n + 1 < len(heads) else len(lines)
        tail = squash_ws(m.group(2) or "")
        row = {
            "name": squash_ws(m.group(1)),
            "starts_on": min(bracketed[i]) if i in bracketed else None,
            "ends_on": max(bracketed[i]) if i in bracketed else None,
            "mode": _mode(m.group(0)),
            "instructions": None,
            "location": None,
            "evidence": lines[i][:280],
        }
        short_title = tail and len(tail) <= 60 and not dates_in(tail)
        if short_title and not tail.endswith("."):
            row["name"] = f"{row['name']}: {tail}"
        elif len(tail) >= 15:
            row["instructions"] = tail[:400]
        for line in lines[i + 1 : min(stop, i + 9)]:
            label, colon, rest = _BULLET.sub("", line).partition(":")
            if not _BULLET.match(line) and not (colon and len(label) <= 30):
                break  # the next heading or paragraph
            f = fold(label)
            if colon and _WHEN.match(f) and row["ends_on"] is None and (days := dates_in(rest)):
                row["starts_on"], row["ends_on"] = min(days), max(days)
                row["evidence"] = f"{lines[i]} {line}"[:280]
            elif colon and _HOW.match(f) and row["mode"] == "unknown":
                row["mode"] = _mode(rest)
            elif colon and _WHERE.match(f) and not row["location"]:
                row["location"] = squash_ws(rest)[:300] or None
        key = fold(m.group(1))
        if key not in found or (found[key]["ends_on"] is None and row["ends_on"]):
            found[key] = row
    rows = list(found.values())
    dated = [r for r in rows if r["ends_on"]]
    if dated:
        return rows if len(dated) == len(rows) else dated
    told = [r for r in rows if r["instructions"] or r["mode"] != "unknown"]
    if not rows:
        # A format line can name two rounds with different attendance modes and no dates.
        line = re.search(
            r"(?im)^[ \t•-]*hình thức:\s*(vòng sơ (?:khảo|loại|kết)) (trực tuyến|trực tiếp), "
            r"(vòng chung kết) (trực tuyến|trực tiếp)(?: tại [^\n]{1,70}?)?(?:\. |\.?$)",
            text,
        )
        if line:
            alternative = re.match(
                r"(?i)(thí sinh ở xa có thể lựa chọn (?:hình thức )?dự thi trực tuyến\.)", text[line.end() :]
            )
            return [
                {
                    "name": line[i].capitalize(),
                    "starts_on": None,
                    "ends_on": None,
                    "mode": _mode(line[i + 1]),
                    "instructions": alternative[1] if alternative and i == 3 else None,
                    "evidence": line[0] + (alternative[1] if alternative and i == 3 else ""),
                }
                for i in (1, 3)
            ]
    return told if len(told) >= 2 else []


# ------------------------------------------------------------------------------------------------- organizer
# Aggregator headlines end with "... Do <đơn vị> Tổ Chức 2026 (Miễn Phí Tham Dự)", in title case.
# A headline may announce a second event after the first; only the part up to the first "Tổ Chức" is about this one.
_HEADLINE_END = re.compile(r"\b(?:Tổ Chức|Phát Động)\b")
_HEADLINE_ORGANIZER = re.compile(r"^.*\bDo\s+(?=[A-ZĐÀ-Ỹ])(.{3,140}?)\s+(?:(?:Phối Hợp|Cùng)\s.{0,90}?)?(?:Đồng\s+)?$")


def organizer_in_headline(title: str | None) -> str | None:
    title = squash_ws(title or "")
    end = _HEADLINE_END.search(title)
    m = end and _HEADLINE_ORGANIZER.match(title[: end.start()])
    return m[1].strip(" :-–") if m else None


# ------------------------------------------------------------------------------------------------- categories
_ORGANISATION = re.compile(
    r"\b(?:Trường|Học viện|Đại học|Viện|Khoa|Câu lạc bộ|CLB|Công ty|Trung tâm|Báo|Tạp chí|Hiệp hội|Hội|Bảo tàng"
    r"|Tập đoàn|Ngân hàng|Nhà xuất bản|Sở|Bộ)(?:\s+(?:và|&|-|–|Cổ phần|TNHH)?\s*[A-ZĐÀ-Ỹ][\wÀ-ỹ.&]*)+"
)


def without_organisations(text: str) -> str:
    """The text without the names of institutions: a club of the Academy of Finance does not make a finance contest."""
    return _ORGANISATION.sub(" ", text)


# Words that name a field elsewhere but not here: "ảnh kỹ thuật số", "dữ liệu cá nhân", a rule against using AI.
_NOT_THE_FIELD = re.compile(
    r"kỹ thuật số|(?:yêu cầu|hồ sơ|bản vẽ|bằng|về|các|hướng dẫn|chú trọng|thông số) kỹ thuật|dữ liệu cá nhân"
    r"|^[^\n]*\bkhông\b[^\n.]{0,60}(?:\bAI\b|trí tuệ nhân tạo)[^\n]*$",
    re.I | re.M,
)


def about_the_contest(body: str) -> str:
    return _NOT_THE_FIELD.sub(" ", body)
