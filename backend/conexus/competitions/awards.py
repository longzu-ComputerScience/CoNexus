"""Read explicitly labelled prize tiers without inferring currency, totals or per-winner value."""

import re

_TIER = re.compile(
    r"^(?:[ivx]{1,5}\.\s+)?(?:(?P<count>\d{1,2})\s+)?(?P<name>giải (?:nhất|nhì|nhỉ|ba|tư|khuyến khích|đặc biệt|phụ|"
    r"bài viết được yêu thích nhất)|quán quân|á quân(?: \d+)?|(?:first|second|third|grand|consolation) prizes?|"
    r"hạng mục [^:\n]{2,60})\s*[:–-]\s*(?P<benefit>\S.{0,350})$",
    re.I,
)


def award_tiers(text: str | None) -> list[dict]:
    rows = []
    for line in (text or "").splitlines():
        line = line.strip(" \t–-•")
        match = _TIER.fullmatch(line)
        if match and not any(row["text"] == line for row in rows):
            count = match["count"]
            rows.append(
                {
                    "name": match["name"],
                    "count": int(count) if count else None,
                    "benefit": match["benefit"],
                    "text": line,
                }
            )
    return rows
