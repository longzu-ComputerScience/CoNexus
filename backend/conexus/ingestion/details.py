"""Additional evidence from a single verified edition. No publication or registration decisions."""

from __future__ import annotations

import re
from collections import defaultdict

from conexus.ingestion import semantic
from conexus.ingestion.extract import Extraction, find_dates
from conexus.ingestion.parse import ParsedDocument
from conexus.ingestion.sections import _CONTACT
from conexus.text import fold

METHOD = "sections-v1"
_PHASES = (
    (
        "submission",
        r"tiep nhan bai|(?<!xac )nhan bai du thi|han nop|han gui bai|submission deadline|"
        r"entries close|submit (?:your )?(?:entries|work) by",
    ),
    ("results", r"cong bo ket qua|cong bo giai|results announced|results announcement|winners announced"),
    ("evaluation", r"binh chon|kiem tra va xac nhan bai|cham diem|cham thi|public vot(?:e|ing)|judging|jury review"),
    ("event", r"chung ket|grand final|finals"),
)
_PRODUCT = re.compile(
    r"\b(?:\d+ (?:mb|gb)|mp4|mov|pdf|pptx?|jpe?g|png|zip|[0-9]+ (?:words?|pages?|trang|tu)|"
    r"khai bao .{0,36}su dung ai|dam bao tinh nguyen ban|original work)\b"
)
_ACTION = re.compile(
    r"\b(?:thi sinh|ban gioi thieu|san pham|bai du thi|tac pham|dinh dang|dung luong|"
    r"video|tep tin|gui kem|upload|files?|entries|entry|submissions?|submit|format|pitch deck)\b"
)
_DIMENSION = re.compile(
    r"^(?:so luong|dinh dang|thoi luong|dung luong|ty le khung hinh|ngon ngu|"
    r"format|file format|size|file size|duration|length|language|resolution)$"
)


def _stage(line: str, cells: list[str]) -> dict | None:
    if len(line) > 240 or not re.search(r"\b20\d\d\b", line):
        return None
    f = fold(line)
    if re.search(
        r"\b(dang ky|register|registration|tentative|provisional|du kien|postponed|huy|cancelled|"
        r"previous|nam truoc|da qua|last year|rescheduled|thay doi)\b",
        f,
    ):
        return None
    kinds = [k for k, pattern in _PHASES if re.search(r"\b(?:" + pattern + r")\b", f)]
    if len(kinds) != 1:
        return None
    dates = find_dates(line)
    if not 1 <= len(dates) <= 2 or not all(d.as_date() for d in dates):
        return None
    first, last = dates[0], dates[-1]
    if last.as_date() < first.as_date() or (
        len(dates) == 2 and not re.fullmatch(r"\s*(?:–|—|-|đến|to)\s*", line[first.end : last.start], re.I)
    ):
        return None
    if len(cells) == 2:
        name = next((c for c in cells if not find_dates(c)), None)
    else:
        name = line[: first.start].strip(" -:·")
        name = re.sub(r"(?:\d{1,2}[:h]\d\d\s*)?(?:\bngày|\bon|\bby)?\s*$", "", name, flags=re.I).strip(" :👉")
    if not name or len(name) > 130 or not any(re.search(p, fold(name)) for _, p in _PHASES):
        return None
    clock = last.time.strftime("%H:%M") if last.time else None
    zone = re.search(r"giờ Việt Nam|UTC[+-]\d{1,2}|GMT[+-]\d{1,2}", line, re.I)
    return dict(
        kind=kinds[0],
        name=name,
        mode="unknown",
        starts_on=first.as_date() if len(dates) > 1 else None,
        ends_on=last.as_date(),
        time=clock,
        timezone=zone[0] if clock and zone else None,
        evidence=line,
    )


def _timeline(ex, stages):
    groups = defaultdict(list)
    for stage in stages:
        key = "submission" if stage["kind"] == "submission" else fold(stage["name"])
        groups[key].append(stage)
    for items in groups.values():
        if any(len({r[k] for r in items if r[k]}) > 1 for k in ("starts_on", "ends_on", "time", "timezone")):
            ex.notes.append("conflicting_stage:" + items[0]["kind"])
            continue
        best = next((s for s in items if s["starts_on"]), items[0])
        timed = next((s for s in items if s["time"]), None)
        if timed:
            best = {**best, "time": timed["time"], "timezone": timed["timezone"], "time_evidence": timed["evidence"]}
        ex.rounds.append(best)
    ex.rounds.sort(key=lambda r: r["starts_on"] or r["ends_on"])


def _table(cells):
    header = fold(" ".join(cells))
    if re.search(r"tieu chi|criteria|criterion", header) and re.search(r"diem|points|weight|score", header):
        return "criteria"
    if (
        len(cells) == 3
        and re.search(r"giai thuong|prize|award", fold(cells[0]))
        and re.search(r"so luong|count|quantity|number", fold(cells[1]))
        and re.search(r"gia tri|value|amount", fold(cells[2]))
    ):
        return "prizes"
    if len(cells) == 2 and re.search(
        r"hang muc yeu cau|item requirement|parameter requirement|specification value", header
    ):
        return "product"
    return None


def _prizes(ex, rows):
    tiers = []
    seen = set()
    for cells, _line in rows:
        if (
            len(rows) > 20
            or len(cells) != 3
            or len(cells[0]) > 80
            or len(cells[2]) > 200
            or not re.fullmatch(r"\d{1,3}", cells[1])
            or int(cells[1]) < 1
            or not re.search(r"\d", cells[2])
            or fold(cells[0]) in seen
        ):
            ex.notes.append("ambiguous_prizes")
            return
        seen.add(fold(cells[0]))
        tiers.append(dict(name=cells[0], count=int(cells[1]), value=cells[2], track=None, benefits=None))
    if tiers:
        ex.set("prize_breakdown", {"tiers": tiers, "total": None}, rows[0][1], 0.93, METHOD)


def read(page: ParsedDocument) -> Extraction:
    ex = Extraction()
    products, criteria, prizes, stages = [], [], [], []
    quotes = {}
    table = None
    score_unit = ""
    for index, raw in enumerate(page.text.splitlines()):
        line = raw.strip(" \t•-")
        cells = [x.strip() for x in line.strip("| ").split("|")] if line.startswith("|") else []
        if not cells:
            table = None
        if not line or len(line) > 500 or _CONTACT.search(line):
            continue
        if cells:
            if header := _table(cells):
                table = header
                if table == "criteria":
                    score_unit = " điểm" if "diem" in fold(line) else " points"
                continue
            if re.match(r"^(tong|total)\b", fold(cells[0])):
                table = None
                continue
            if table == "prizes":
                prizes.append((cells, line))
            elif table == "criteria" and len(cells) in (2, 3) and re.fullmatch(r"\d{1,3}\s*%?", cells[-1]):
                unit = "" if "%" in cells[-1] else score_unit
                quotes.setdefault("judging_criteria", line)
                criteria.append(f"{cells[0]} ({cells[-1]}{unit})" + (f" — {cells[1]}" if len(cells) == 3 else ""))
            elif table == "product" and len(cells) == 2 and _DIMENSION.match(fold(cells[0])):
                quotes.setdefault("deliverables", line)
                products.append(": ".join(cells))
        ambiguous = page.language == "en" and re.search(r"\b(?:0?[1-9]|1[0-2])/(?:0?[1-9]|1[0-2])/20\d\d\b", line)
        if not ambiguous and (stage := _stage(line, cells)):
            stages.append(stage)
        if cells:
            continue
        if (
            index < 45
            and "overview" not in ex.fields
            and len(line) <= 450
            and re.search(r"^(?:thong qua cuoc thi|cuoc thi .{2,80} nham|the .{2,80} (?:aims|invites))\b", fold(line))
            and not semantic.overview_problems(line, line, fold(line))
        ):
            ex.set("overview", line, line, 0.90, METHOD)
        for clause in re.split(r"(?<=[.!;])\s+(?=[A-ZÀ-Ỹ])", line):
            f = fold(clause)
            if (
                _ACTION.search(f)
                and _PRODUCT.search(f)
                and not re.search(r"the le|download|rules pdf|tai ve|huong dan|tuyen truyen|poster quang cao", f)
            ):
                products.append(clause)
            if (
                re.search(
                    r"tieu chi cham|judged on|judging criteria|evaluated on|cham dua tren|"
                    r"luot binh chon .{0,40}lua chon vao vong|"
                    r"ban giam khao .{0,35}danh gia .{0,10}\d+ bai",
                    f,
                )
                and len(f) > 24
            ):
                criteria.append(clause)
    _timeline(ex, stages)
    _prizes(ex, prizes)
    for field, items in (("deliverables", products), ("judging_criteria", criteria)):
        if items:
            unique = list(dict.fromkeys(items))
            if len(unique) > 30:
                ex.notes.append("ambiguous_" + field)
                continue
            values = defaultdict(set)
            for item in unique:
                label, sep, value = item.partition(": ")
                if sep and _DIMENSION.match(fold(label)):
                    values[fold(label)].add(fold(value))
            if any(len(v) > 1 for v in values.values()):
                ex.notes.append("conflicting_" + field)
                continue
            if any(s.startswith("Định dạng:") for s in unique):
                unique = [s for s in unique if not ("?" in s and "định dạng" in s.lower())]
            unique = [
                re.sub(r",?\s*bao gồm các nội dung:$", ".", s)
                for s in unique
                if not (len(s) < 90 and any(set(fold(s).split()) < set(fold(t).split()) for t in unique if t != s))
            ]
            if unique and sum(len(s) + 3 for s in unique) <= 3000:
                ex.set(field, "\n".join("- " + item for item in unique), quotes.get(field, items[0]), 0.9, METHOD)
    return ex


def add_reading(ex: Extraction, reading: semantic.Semantic) -> None:
    """Only validated descriptions. Never promote a model's dates, restrictions, links or money."""
    if reading.overview and len(reading.overview_points) >= 2 and not _CONTACT.search(reading.overview):
        ex.set("overview", reading.overview, reading.overview_points[0]["quote"], 0.80, semantic.METHOD)
    for name in ("deliverables", "judging_criteria"):
        if any(note.endswith("_" + name) for note in ex.notes):
            continue
        texts = []
        for item in getattr(reading, name):
            quote = item["quote"].strip(" -•")
            if len(quote) > 300 or _CONTACT.search(quote) or len(quote) < 15:
                continue
            # Use the source wording, not an unsupported paraphrase or a quantity inferred by the model.
            if name == "deliverables" and not re.search(
                r"\b(bai du thi|gui bai|san pham|nop|bai viet|video|submit|submission|entry|entries|upload)\b",
                fold(quote),
            ):
                continue
            texts.append(quote)
        if texts:
            ex.set(name, "\n".join("- " + s for s in dict.fromkeys(texts[:6])), texts[0], 0.8, semantic.METHOD)
