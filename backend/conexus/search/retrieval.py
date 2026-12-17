"""Hybrid competition retrieval: hard filters in SQL, then lexical (FTS), fuzzy (trigram) and dense (pgvector)
rankings fused with Reciprocal Rank Fusion. Embedding similarity never overrides a hard constraint."""

from __future__ import annotations

import math
import uuid
from collections.abc import Collection
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Literal

from sqlalchemy import and_, case, exists, func, literal, not_, or_, select
from sqlalchemy.orm import Session

from conexus.competitions.status import ACTIVE_STATUSES, local_now, new_since, status_sql
from conexus.models import Competition, EligibilityRule, Institution, Team
from conexus.search import embeddings
from conexus.search.query import ParsedQuery, parse_query
from conexus.text import fold

RRF_K = 60
CANDIDATES = 100
STATUS_ORDER = {
    "closing_soon": 0,
    "open": 1,
    "upcoming": 2,
    "unknown": 3,
    "closed": 4,
    "ended": 5,
    "postponed": 6,
    "cancelled": 7,
}


@dataclass
class Filters:
    categories: list[str] = field(default_factory=list)
    modes: list[str] = field(default_factory=list)
    cities: list[str] = field(default_factory=list)
    status: str = "active"  # active | all | open | closing_soon | upcoming | ended
    deadline_before: date | None = None
    team_size: int | Literal["unknown"] | None = None
    cross_university: bool | None = None
    free: bool = False
    recruiting: bool = False
    institution: str | None = None
    disciplines: list[str] = field(default_factory=list)


@dataclass
class Hit:
    competition: Competition
    score: float
    status: str
    matched_by: list[str]
    unconfirmed: list[str]


def institutions_for_parsing(db: Session) -> list[tuple[str, str | None, list[str]]]:
    return [
        (n, s, a or []) for n, s, a in db.execute(select(Institution.name, Institution.short_name, Institution.aliases))
    ]


def _merge(parsed: ParsedQuery, f: Filters) -> Filters:
    f.modes = f.modes or parsed.modes
    f.cities = f.cities or parsed.cities
    f.free = f.free or parsed.free_only
    f.institution = f.institution or parsed.institution
    if parsed.status and f.status == "active":
        f.status = parsed.status
    if parsed.individual and f.team_size is None:
        f.team_size = 1
    return f


def _where(db: Session, f: Filters, today: date):
    st = status_sql(today)
    conds = [Competition.publication_state.in_(("published", "disputed"))]
    if f.status == "active":
        conds.append(st.in_(ACTIVE_STATUSES + ("unknown",)))
    elif f.status != "all":
        conds.append(st == f.status)
    if f.categories:
        conds.append(Competition.categories.overlap(f.categories))
    if f.disciplines:
        conds.append(Competition.disciplines.overlap(f.disciplines))
    if f.deadline_before:
        conds.append(Competition.registration_deadline_on <= f.deadline_before)
    unknown_size = and_(Competition.team_min.is_(None), Competition.team_max.is_(None))
    if f.team_size == "unknown":
        conds.append(unknown_size)
    elif f.team_size is not None:
        conds.append(not_(unknown_size))
        conds.append(or_(Competition.team_max.is_(None), Competition.team_max >= f.team_size))
        team_min_ok = or_(Competition.team_min.is_(None), Competition.team_min <= f.team_size)
        conds.append(or_(team_min_ok, Competition.solo_allowed.is_(True)) if f.team_size == 1 else team_min_ok)
    if f.cross_university:
        conds.append(Competition.cross_university != "same_institution_only")
    if f.free:
        conds.append(or_(Competition.fee_vnd == 0, Competition.fee_vnd.is_(None)))
    if f.recruiting:
        conds.append(
            exists().where(
                Team.competition_id == Competition.id,
                Team.recruitment_open.is_(True),
                Team.status == "forming",
                Team.visibility == "public",  # the same teams the competition's list shows
            )
        )
    if f.modes or f.cities:
        loc = []
        if f.modes:
            loc.append(Competition.participation_mode.in_(f.modes))
        if f.cities:
            loc.append(Competition.venue_city.in_(f.cities))
            if not f.modes:
                loc.append(Competition.participation_mode == "online")
        unknown = and_(Competition.participation_mode == "unknown", Competition.venue_city.is_(None))
        conds.append(or_(*loc, unknown))
    if f.institution:
        inst = db.scalar(select(Institution).where(Institution.name == f.institution))
        names = [f.institution]
        # Exclude competitions whose structured rules exclude this institution or its city.
        conds.append(
            not_(
                exists().where(
                    EligibilityRule.competition_id == Competition.id,
                    EligibilityRule.kind == "institution_in",
                    not_(EligibilityRule.params["institutions"].contains(names)),
                )
            )
        )
        if inst and inst.city:
            conds.append(
                not_(
                    exists().where(
                        EligibilityRule.competition_id == Competition.id,
                        EligibilityRule.kind == "city_in",
                        not_(EligibilityRule.params["cities"].contains([inst.city])),
                    )
                )
            )
    return conds, st


def _phrase(p: str) -> str | None:
    words = [w for w in fold(p).split() if w.isalnum()]
    if not words:
        return None
    return " <-> ".join(words[:-1] + [f"{words[-1]}:*"])


def _tsquery(groups: list[list[str]], conjunctive: bool = True) -> str:
    parts = []
    for g in groups[:12]:
        alts = [a for a in (_phrase(x) for x in g) if a]
        if alts:
            parts.append("(" + " | ".join(alts) + ")")
    return (" & " if conjunctive else " | ").join(parts)


SEMANTIC_MAX_DISTANCE = 0.55
# A competition found ONLY by one weak signal must clear a stricter bar (see eval/search.py).
SEMANTIC_ALONE_MAX = 0.5
FUZZY_ALONE_MIN = 0.5


def search(
    db: Session,
    q: str | None,
    filters: Filters | None = None,
    *,
    page: int = 1,
    page_size: int = 20,
    method: str = "hybrid",
    today: date | None = None,
    exclude: Collection[uuid.UUID] = (),
) -> tuple[list[Hit], int, ParsedQuery]:
    """`exclude`: competitions already shown elsewhere on the page (Discover's suggestions). They are removed before
    counting and paging, so pages stay full and the total describes the list that is shown."""
    today = today or local_now().date()
    # The institution list only matters for words to parse; browsing skips that query (a round trip per page).
    parsed = parse_query(q or "", institutions_for_parsing(db) if (q or "").strip() else [])
    f = _merge(parsed, filters or Filters())
    conds, st = _where(db, f, today)
    if exclude:
        conds.append(Competition.id.not_in(list(exclude)))
    if not parsed.terms and not parsed.categories:
        order = case({k: literal(v) for k, v in STATUS_ORDER.items()}, value=st, else_=literal(9))
        # Browsing: a deadline within the week stays on top (missing it costs most), then competitions that became
        # public in the last week and can still be entered, then everything else as before, each by deadline. The id
        # makes the order total, so pages never overlap.
        fresh = case(
            (st == "closing_soon", literal(0)),
            (and_(Competition.first_published_at >= new_since(), st.in_(ACTIVE_STATUSES)), literal(1)),
            else_=literal(2),
        )
        stmt = (
            select(Competition, st)
            .where(*conds)
            .order_by(
                fresh,
                order,
                Competition.registration_deadline_on.asc().nulls_last(),
                Competition.updated_at.desc(),
                Competition.id,
            )
        )
        total = db.scalar(select(func.count()).select_from(Competition).where(*conds))
        rows = db.execute(stmt.offset((page - 1) * page_size).limit(page_size)).all()
        return [Hit(c, 0.0, s, [], _unconfirmed(c, f)) for c, s in rows], total or 0, parsed

    ranked: dict[uuid.UUID, dict] = {}
    strength: dict[tuple[str, uuid.UUID], float] = {}

    def add(list_name: str, ids: list[uuid.UUID]) -> None:
        for rank, cid in enumerate(ids):
            r = ranked.setdefault(cid, {"score": 0.0, "by": []})
            r["score"] += 1.0 / (RRF_K + rank + 1)
            r["by"].append(list_name)

    if method in ("hybrid", "hybrid_nodense", "lexical") and parsed.groups:
        # Every concept must match. Only if nothing does is any single concept accepted ("lexical_partial").
        for conjunctive in (True, False):
            tsq = func.to_tsquery("simple", _tsquery(parsed.groups, conjunctive))
            rank = func.ts_rank_cd(Competition.search_document, tsq, 32)
            ids = db.scalars(
                select(Competition.id)
                .where(*conds, Competition.search_document.op("@@")(tsq))
                .order_by(rank.desc())
                .limit(CANDIDATES)
            ).all()
            if ids or len(parsed.groups) == 1:
                break
        if not conjunctive and len(parsed.groups) >= 3 and ids:
            # "học bổng du học Nhật Bản" must not fall back to every page containing "học": a partial match has
            # to cover at least half of the query's concepts.
            need = math.ceil(len(parsed.groups) / 2)
            counts: dict[uuid.UUID, int] = {}
            for g in parsed.groups[:12]:
                gq = func.to_tsquery("simple", _tsquery([g], True))
                for cid in db.scalars(
                    select(Competition.id).where(Competition.id.in_(ids), Competition.search_document.op("@@")(gq))
                ):
                    counts[cid] = counts.get(cid, 0) + 1
            ids = [cid for cid in ids if counts.get(cid, 0) >= need]
        add("lexical" if conjunctive else "lexical_partial", ids)
    if method in ("hybrid", "hybrid_nodense", "trigram") and parsed.terms:
        qtext = " ".join(parsed.terms)
        title = func.lower(func.unaccent(Competition.title))
        sim = func.word_similarity(qtext, title)
        rows = db.execute(
            select(Competition.id, sim).where(*conds, sim > 0.3).order_by(sim.desc()).limit(CANDIDATES)
        ).all()
        strength.update({("fuzzy", cid): v for cid, v in rows})
        add("fuzzy", [cid for cid, _ in rows])
    if method in ("hybrid", "dense"):
        vec = embeddings.embed_one(q or "")
        if vec is not None:
            dist = Competition.embedding.cosine_distance(vec)
            rows = db.execute(
                select(Competition.id, dist)
                .where(*conds, Competition.embedding.is_not(None), dist < SEMANTIC_MAX_DISTANCE)
                .order_by(dist)
                .limit(CANDIDATES // 2)
            ).all()
            strength.update({("semantic", cid): v for cid, v in rows})
            add("semantic", [cid for cid, _ in rows])
    if parsed.categories and method != "dense":
        ids = db.scalars(
            select(Competition.id).where(*conds, Competition.categories.overlap(parsed.categories)).limit(CANDIDATES)
        ).all()
        add("topic", ids)
    if method in ("hybrid", "hybrid_nodense"):
        # A hit found by a single weak signal is noise more often than not (measured in eval/search.py): keep
        # fuzzy-only and semantic-only hits only when that one signal is strong.
        for cid in list(ranked):
            by = ranked[cid]["by"]
            weak_fuzzy = by == ["fuzzy"] and strength[("fuzzy", cid)] < FUZZY_ALONE_MIN
            weak_semantic = by == ["semantic"] and strength[("semantic", cid)] >= SEMANTIC_ALONE_MAX
            if weak_fuzzy or weak_semantic:
                del ranked[cid]
    if not ranked:
        return [], 0, parsed
    comps = {c.id: (c, s) for c, s in db.execute(select(Competition, st).where(Competition.id.in_(list(ranked))))}
    hits = []
    for cid, r in ranked.items():
        c, s = comps[cid]
        # Within equal relevance, prefer competitions that are still open.
        bonus = 0.002 if s in ACTIVE_STATUSES else 0.0
        hits.append(Hit(c, r["score"] + bonus, s, r["by"], _unconfirmed(c, f)))
    hits.sort(key=lambda h: (-h.score, len(h.unconfirmed), h.competition.registration_deadline_on or date.max))
    total = len(hits)
    start = (page - 1) * page_size
    return hits[start : start + page_size], total, parsed


def category_counts(db: Session, filters: Filters, today: date | None = None) -> dict[str, int]:
    """How many competitions each category would show under the other active filters (for the category chips)."""
    f = replace(filters, categories=[])
    conds, _ = _where(db, f, today or local_now().date())
    cat = func.unnest(Competition.categories).label("cat")
    sub = select(cat).where(*conds).subquery()
    return {k: n for k, n in db.execute(select(sub.c.cat, func.count()).group_by(sub.c.cat)).all()}


def _unconfirmed(c: Competition, f: Filters) -> list[str]:
    out = []
    if (f.modes or f.cities) and c.participation_mode == "unknown" and not c.venue_city:
        out.append("location")
    if f.free and c.fee_vnd is None:
        out.append("fee")
    if c.registration_deadline_on is None:
        out.append("deadline")
    return out
