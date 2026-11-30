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
_ROMAN = re.compile(r"\b(i{1,3}|iv|v|vi{1,3}|ix|x{1,3})\b")
_GENERIC_REG_URLS = ("forms.gle", "docs.google.com/forms", "bit.ly")


def series_key(title: str) -> str:
    f = fold(title)
    f = re.sub(r"\b(19|20)\d{2}\b", " ", f)
    f = re.sub(r"\b(lan thu|mua|season|edition|ky)\s*\d+\b", " ", f)
    f = _ROMAN.sub(" ", f)
    tokens = [t for t in f.split() if t not in _GENERIC and not t.isdigit()]
    return " ".join(tokens)[:200]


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
    sk_a, sk_b = series_key(title), other.series_key or series_key(other.title)
    title_sim = fuzz.token_set_ratio(sk_a, sk_b) / 100 if sk_a and sk_b else 0.0
    full_sim = fuzz.token_sort_ratio(fold(title), fold(other.title)) / 100
    feats: dict = {"series_similarity": round(title_sim, 3), "title_similarity": round(full_sim, 3)}
    score = 0.6 * title_sim + 0.15 * full_sim
    # A repost often adds words (subset), but two titles that EACH carry their own distinctive words
    # ("... UEH" vs "... UIT") usually name different competitions.
    ta, tb = set(sk_a.split()), set(sk_b.split())
    if ta - tb and tb - ta:
        score -= 0.25
        feats["distinct_tokens"] = sorted((ta - tb) | (tb - ta))[:6]
    ra, rb = _significant_reg_url(reg_url), _significant_reg_url(other.registration_url)
    if ra and rb and ra == rb:
        score += 0.35
        feats["registration_url"] = "equal"
    if organizer and other.organizer_name:
        osim = fuzz.token_set_ratio(fold(organizer), fold(other.organizer_name)) / 100
        feats["organizer_similarity"] = round(osim, 3)
        score += 0.1 * osim
    other_edition = False
    # Only years written in titles separate editions; years inferred from dates do not (deadlines can straddle
    # New Year within a single edition).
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
    if doc.competition_id:
        return Resolution("existing", doc.competition_id, 1.0, "same_document", [])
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
    same_edition = [c for c in cands if not c.same_series_other_edition]
    best = same_edition[0] if same_edition else None
    if best and best.score >= AUTO_MERGE:
        return Resolution("existing", best.competition_id, best.score, "rules-v1", cands[:5])
    if best and best.score >= REVIEW:
        return Resolution("review", None, best.score, "rules-v1", cands[:5])
    if is_update:
        # Updates (results, extensions) must attach to something; never mint a competition from them.
        return Resolution("review", None, best.score if best else 0.0, "rules-v1", cands[:5])
    if any(c.same_series_other_edition and c.score >= REVIEW for c in cands):
        return Resolution("new_edition", None, 0.0, "rules-v1", cands[:5])
    return Resolution("new", None, best.score if best else 0.0, "rules-v1", cands[:5])
