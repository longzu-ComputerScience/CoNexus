"""Entity resolution: decide whether a document describes an existing competition, a new edition of a known
series, or a new competition. Uncertain matches are routed to human review instead of being merged."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import date

from rapidfuzz import fuzz
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from conexus.models import Competition, SourceDocument
from conexus.text import fold

AUTO_MERGE = 0.78
REVIEW = 0.55

_GENERIC = {
    "cuoc",
    "thi",
    "hoi",
    "contest",
    "competition",
    "challenge",
    "chung",
    "ket",
    "vong",
    "mua",
    "season",
    "lan",
    "thu",
    "nam",
    "edition",
    "the",
    "of",
    "va",
    "and",
    "danh",
    "cho",
    "sinh",
    "vien",
    "giai",
    "thuong",
    "chinh",
    "thuc",
    "phat",
    "dong",
    "mo",
    "don",
    "dang",
    "ky",
    "thong",
    "bao",
}
# Roman numerals only count as edition markers after an edition word or at the very end ("vì" folds to "vi").
_ROMAN_TAIL = re.compile(r"\s(i{1,3}|iv|v|vi{1,3}|ix|x{1,3})\s*$")
_EDITION = re.compile(
    r"\b(?:lan thu|lan|mua|season|edition|ky|phien ban)\s*(\d{1,3}|[ivx]{1,5})\b|\b(\d{1,3})(?:st|nd|rd|th)\b"
)
_ORG_GENERIC = {
    "truong",
    "dai",
    "hoc",
    "dh",
    "khoa",
    "vien",
    "university",
    "faculty",
    "school",
    "of",
    "the",
    "and",
    "va",
    "cong",
    "ty",
    "tnhh",
    "co",
    "phan",
    "to",
    "chuc",
    "phoi",
    "hop",
    "cung",
    "cac",
    "don",
    "vi",
    "khac",
    "ban",
    "doan",
    "thanh",
    "nien",
    "hoi",
    "sinh",
    "clb",
    "cau",
    "lac",
    "bo",
    "club",
    "tp",
    "hcm",
    "ho",
    "chi",
    "minh",
    "viet",
    "nam",
    "vietnam",
    "quoc",
    "gia",
}
_GENERIC_REG_URLS = ("forms.gle", "docs.google.com/forms", "bit.ly")


# Announcement wording around a name ("Registration for the ...", "Phát động cuộc thi ...", "... với tổng giải
# thưởng 24.000 USD") is not part of the competition's identity.
_ANNOUNCE_PREFIX = re.compile(
    r"^\s*(registration for|register for|call for (entries|applications|participants)( for)?|launch of|announcing"
    r"|phat dong|khoi dong|chinh thuc mo (don|cong) dang ky( tham gia| tham du)?|mo (don|cong) dang ky( tham gia)?"
    r"|thong bao( ve viec)?( to chuc)?)\s+"
)
_PROMO_SUFFIX = re.compile(r"\s(voi|with)\s+(tong\s+)?(giai thuong|gia tri|prize|prizes|total|co hoi)\b.*$")


def series_key(title: str) -> str:
    f = fold(title)
    f = _ANNOUNCE_PREFIX.sub("", f)
    f = _PROMO_SUFFIX.sub("", f)
    f = re.sub(r"\b(19|20)\d{2}\b", " ", f)
    f = _EDITION.sub(" ", f)
    f = _ROMAN_TAIL.sub(" ", f)
    tokens = [t for t in f.split() if t not in _GENERIC and not t.isdigit()]
    return " ".join(tokens)[:200]


_ROMAN_VALUES = {"i": 1, "v": 5, "x": 10}


def _roman(s: str) -> int:
    total, prev = 0, 0
    for ch in reversed(s):
        v = _ROMAN_VALUES[ch]
        total = total - v if v < prev else total + v
        prev = max(prev, v)
    return total


def edition_number(title: str | None) -> int | None:
    """ "lần 3", "lần thứ VIII", "mùa 11", "season 3", "14th" -> the ordinal of the edition."""
    m = _EDITION.search(fold(title or ""))
    if not m:
        return None
    tok = m.group(1) or m.group(2)
    return int(tok) if tok.isdigit() else _roman(tok)


def org_key(name: str | None) -> str:
    """Distinctive words of an organiser name: "Trường Đại học Kinh tế - Luật" -> "kinh te luat"."""
    return " ".join(t for t in fold(name or "").split() if t not in _ORG_GENERIC)


def title_year(title: str | None) -> int | None:
    m = re.search(r"\b(20\d{2})\b", title or "")
    return int(m.group(1)) if m else None


def edition_year(title: str, *dates: date | None) -> int | None:
    m = re.search(r"\b(20\d{2})\b", title or "")
    if m:
        return int(m.group(1))
    for d in dates:
        if d:
            return d.year
    return None


@dataclass
class Candidate:
    competition_id: uuid.UUID
    title: str
    score: float
    features: dict = field(default_factory=dict)
    same_series_other_edition: bool = False


@dataclass
class Resolution:
    decision: str  # "existing" | "new" | "new_edition" | "review"
    competition_id: uuid.UUID | None
    score: float
    method: str
    candidates: list[Candidate]


def _significant_reg_url(url: str | None) -> str | None:
    if not url:
        return None
    u = url.lower().rstrip("/")
    # A bare form host is not identifying, but a specific form URL is.
    if any(u.endswith(h) for h in _GENERIC_REG_URLS):
        return None
    return u


def score_pair(
    *,
    title: str,
    year: int | None = None,
    organizer: str | None,
    deadline: date | None,
    reg_url: str | None,
    other: Competition,
) -> Candidate:
    sk_a, sk_b = series_key(title), series_key(other.title)
    ta, tb = set(sk_a.split()), set(sk_b.split())
    osim = None
    if organizer and other.organizer_name:
        oa, ob = set(org_key(organizer).split()), set(org_key(other.organizer_name).split())
        if oa and ob:
            # Overlap coefficient: "Tôn Đức Thắng" vs "Khoa QTKD – Tôn Đức Thắng" agree, "Kinh tế - Luật" does not.
            osim = len(oa & ob) / min(len(oa), len(ob))
    # token_set treats a subset as a perfect match, which is right for "X" vs "X – Organiser" but wrong when the
    # shorter name is generic after stop words ("khởi nghiệp" is a subset of every startup competition), unless the
    # organisers agree.
    if min(len(ta), len(tb)) >= 3 or (osim is not None and osim >= 0.8):
        title_sim = fuzz.token_set_ratio(sk_a, sk_b) / 100 if sk_a and sk_b else 0.0
    else:
        title_sim = fuzz.token_sort_ratio(sk_a, sk_b) / 100 if sk_a and sk_b else 0.0
    full_sim = fuzz.token_sort_ratio(fold(title), fold(other.title)) / 100
    feats: dict = {"series_similarity": round(title_sim, 3), "title_similarity": round(full_sim, 3)}
    score = 0.6 * title_sim + 0.15 * full_sim
    # A repost often adds words (subset), but two titles that EACH carry their own distinctive words
    # ("... UEH" vs "... UIT") usually name different competitions.
    if ta - tb and tb - ta:
        score -= 0.25
        feats["distinct_tokens"] = sorted((ta - tb) | (tb - ta))[:6]
    ra, rb = _significant_reg_url(reg_url), _significant_reg_url(other.registration_url)
    if ra and rb and ra == rb:
        score += 0.35
        feats["registration_url"] = "equal"
    if osim is not None:
        feats["organizer_similarity"] = round(osim, 3)
        score += 0.1 * osim
        if osim < 0.5:
            # Two named, clearly different organisers. For a generic name this decides it; for a long specific
            # name it is weak evidence (organiser extraction is noisy and may be in another language).
            score -= 0.3 if min(len(ta), len(tb)) < 3 else 0.1
            feats["organizer_conflict"] = True
    other_edition = False
    # Only years written in titles separate editions; years inferred from dates do not (deadlines can straddle
    # New Year within a single edition).
    na, nb = edition_number(title), edition_number(other.title)
    if na and nb and na != nb:
        other_edition = True
        feats["edition_number"] = f"{nb}≠{na}"
    ya, yb = title_year(title), title_year(other.title)
    if ya and yb:
        if ya == yb:
            score += 0.1
            feats["edition_year"] = "equal"
        else:
            other_edition = True
            feats["edition_year"] = f"{yb}≠{ya}"
    if deadline and other.registration_deadline_on:
        gap = abs((deadline - other.registration_deadline_on).days)
        feats["deadline_gap_days"] = gap
        if gap <= 45:
            score += 0.05
        elif gap > 150:
            score -= 0.25
    return Candidate(other.id, other.title, round(min(score, 1.0), 3), feats, other_edition)


def check_edition(
    other: Competition,
    *,
    title: str,
    organizer: str | None,
    deadline: date | None,
    event_end: date | None,
    reg_url: str | None,
    is_update: bool,
) -> Resolution:
    """Check an already linked page. An edition label needs independent corroboration to create a new record."""
    candidate = score_pair(title=title, organizer=organizer, deadline=deadline, reg_url=reg_url, other=other)
    evidence = candidate.features
    previous_year = title_year(other.title) or other.edition_year
    year = title_year(title)
    year_change = bool(previous_year and year and previous_year != year)
    previous_number, number = edition_number(other.title), edition_number(title)
    ordinal_change = bool(number and previous_number and number != previous_number)
    last = other.event_ends_on or other.registration_deadline_on
    next_date = deadline or event_end
    # Compare like dates when available. A January extension of a December call is usually the same edition.
    previous_date = (other.registration_deadline_on if deadline else other.event_ends_on) or last
    shift = (next_date - previous_date).days if next_date and previous_date else None
    form = _significant_reg_url(reg_url)
    previous_form = _significant_reg_url(other.registration_url)
    form_change = bool(form and previous_form and form != previous_form)
    series_match = evidence["series_similarity"] >= 0.8 and "distinct_tokens" not in evidence
    uncertain_name = not title or (evidence["series_similarity"] < 0.5 and fold(title) != fold(other.title))
    event_shift = (event_end - other.event_ends_on).days if event_end and other.event_ends_on else None
    calendar_change = (
        (shift is not None and (abs(shift) > 150 or (abs(shift) > 45 and form_change)))
        or (event_shift is not None and abs(event_shift) > 150)
        or (not last and previous_year and next_date and abs(next_date.year - previous_year) > 1)
    )
    if not (year_change or ordinal_change or calendar_change or uncertain_name or evidence.get("organizer_conflict")):
        return Resolution("existing", other.id, 1.0, "same_document", [])

    evidence.update(date_shift_days=shift, event_shift_days=event_shift, registration_form_changed=form_change)
    # A single typo, a postponed round, or a recycled form must not move a published record to a new season.
    later = shift is not None and shift > 45 and (not last or next_date > last)
    separate = (
        series_match
        and not is_update
        and not evidence.get("organizer_conflict")
        and (not year_change or year > previous_year)
        and (not previous_number or not number or number > previous_number)
        and (not year or not next_date or abs(year - next_date.year) <= 1)
        and (year_change or ordinal_change)
        and (later or (year_change and ordinal_change and shift is None))
    )
    decision = "new_edition" if separate else "review"
    return Resolution(decision, None, candidate.score, "reused_url", [candidate])


def resolve(
    db: Session,
    *,
    doc: SourceDocument,
    title: str,
    organizer: str | None,
    deadline: date | None,
    event_end: date | None,
    reg_url: str | None,
    is_update: bool,
) -> Resolution:
    rollover = None
    if doc.competition_id:
        rollover = check_edition(
            db.get(Competition, doc.competition_id),
            title=title,
            organizer=organizer,
            deadline=deadline,
            event_end=event_end,
            reg_url=reg_url,
            is_update=is_update,
        )
        if rollover.decision != "new_edition":
            return rollover
    year = edition_year(title, deadline, event_end)
    sk = series_key(title)
    conds = [func.similarity(Competition.series_key, sk) > 0.35] if sk else []
    reg = _significant_reg_url(reg_url)
    if reg:
        conds.append(func.lower(Competition.registration_url) == reg)
    conds.append(Competition.official_url == doc.url)
    rows = db.scalars(select(Competition).where(or_(*conds)).limit(25)).all()
    cands = sorted(
        (
            score_pair(title=title, year=year, organizer=organizer, deadline=deadline, reg_url=reg_url, other=r)
            for r in rows
        ),
        key=lambda c: -c.score,
    )
    same_edition = [c for c in cands if not c.same_series_other_edition and c.competition_id != doc.competition_id]
    best = same_edition[0] if same_edition else None
    if best and best.score >= AUTO_MERGE:
        return Resolution("existing", best.competition_id, best.score, "rules-v1", cands[:5])
    if best and best.score >= REVIEW:
        return Resolution("review", None, best.score, "rules-v1", cands[:5])
    if rollover:
        return rollover
    if is_update:
        # Updates (results, extensions) must attach to something; never mint a competition from them.
        return Resolution("review", None, best.score if best else 0.0, "rules-v1", cands[:5])
    if any(c.same_series_other_edition and c.score >= REVIEW for c in cands):
        return Resolution("new_edition", None, 0.0, "rules-v1", cands[:5])
    return Resolution("new", None, best.score if best else 0.0, "rules-v1", cands[:5])
