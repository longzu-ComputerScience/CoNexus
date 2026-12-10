"""Applying accepted values to competitions, generated summaries, requirement profiles and search indexing."""

from __future__ import annotations

import logging
from datetime import date, time

from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from conexus.models import Competition, CompetitionRequirement, EligibilityRule, Skill
from conexus.search import embeddings
from conexus.skills.taxonomy import load_taxonomy
from conexus.text import fold

log = logging.getLogger(__name__)

# Fields that change eligibility or logistics: conflicts here block automatic publication.
CRITICAL_FIELDS = {
    "registration_deadline",
    "team_size",
    "participation_mode",
    "cross_university",
    "venue_city",
    "title",
}

SCALAR_COLUMNS = {
    "overview": "overview",
    "entry_forms": "entry_forms",
    "title": "title",
    "organizer_name": "organizer_name",
    "target_participants": "target_participants",
    "participation_mode": "participation_mode",
    "venue_city": "venue_city",
    "venue_detail": "venue_detail",
    "geographic_scope": "geographic_scope",
    "cross_university": "cross_university",
    "fee_vnd": "fee_vnd",
    "fee_text": "fee_text",
    "prize_total_vnd": "prize_total_vnd",
    "prize_text": "prize_text",
    "prize_breakdown": "prize_breakdown",
    "registration_url": "registration_url",
    "rules_url": "rules_url",
    "categories": "categories",
    "disciplines": "disciplines",
    "deliverables": "deliverables",
    "judging_criteria": "judging_criteria",
    "topics": "topics",
    "official_url": "official_url",
}
DATE_COLUMNS = {
    "registration_opens_on": "registration_opens_on",
    "event_starts_on": "event_starts_on",
    "event_ends_on": "event_ends_on",
}
FIELD_NAMES = set(SCALAR_COLUMNS) | set(DATE_COLUMNS) | {"registration_deadline", "team_size"}


def _date(v) -> date | None:
    return date.fromisoformat(v) if isinstance(v, str) and v else None


def apply_field(c: Competition, name: str, value) -> None:
    if name in SCALAR_COLUMNS:
        setattr(c, SCALAR_COLUMNS[name], value)
    elif name in DATE_COLUMNS:
        setattr(c, DATE_COLUMNS[name], _date(value))
    elif name == "registration_deadline":
        c.registration_deadline_on = _date(value.get("date")) if value else None
        t = value.get("time") if value else None
        c.registration_deadline_time = time.fromisoformat(t) if t else None
    elif name == "team_size":
        c.team_min = value.get("min") if value else None
        c.team_max = value.get("max") if value else None
        c.solo_allowed = bool(value.get("solo")) or None if value else None
    else:
        raise ValueError(f"unknown competition field {name}")


def current_value(c: Competition, name: str):
    if name in SCALAR_COLUMNS:
        return getattr(c, SCALAR_COLUMNS[name])
    if name in DATE_COLUMNS:
        v = getattr(c, DATE_COLUMNS[name])
        return v.isoformat() if v else None
    if name == "registration_deadline":
        if c.registration_deadline_on is None:
            return None
        return {
            "date": c.registration_deadline_on.isoformat(),
            "time": c.registration_deadline_time.isoformat() if c.registration_deadline_time else None,
        }
    if name == "team_size":
        if c.team_min is None and c.team_max is None:
            return None
        return {"min": c.team_min, "max": c.team_max, **({"solo": True} if c.solo_allowed else {})}
    raise ValueError(name)


def team_size_text(c: Competition) -> str | None:
    """The allowed sizes in words, or None when unknown. "Cá nhân hoặc đội 3–5 người" when one person may also enter
    alone although a team needs three."""
    lo, hi = c.team_min, c.team_max
    if lo is None and hi is None:
        return None
    if hi == 1:
        return "Thi cá nhân"
    if lo == 1:
        return f"Cá nhân hoặc đội tối đa {hi} người" if hi else "Cá nhân hoặc đội"
    if lo is not None and hi is not None:
        span = f"{lo}–{hi} người" if lo != hi else f"{lo} người"
    else:
        span = f"tối đa {hi} người" if hi is not None else f"tối thiểu {lo} người"
    return f"Cá nhân hoặc đội {span}" if c.solo_allowed else f"Đội {span}"


CATEGORY_LABELS_VI = {
    "hackathon": "hackathon",
    "programming": "lập trình",
    "ai_data": "AI & dữ liệu",
    "case_study": "giải case",
    "startup": "khởi nghiệp",
    "business": "kinh doanh",
    "marketing": "marketing",
    "finance": "tài chính",
    "design": "thiết kế",
    "research": "nghiên cứu",
    "science": "khoa học",
    "engineering": "kỹ thuật",
    "communication": "truyền thông",
    "social_impact": "tác động xã hội",
    "other": "khác",
}
MODE_VI = {"online": "trực tuyến", "offline": "trực tiếp", "hybrid": "kết hợp trực tuyến và trực tiếp"}


def build_summary(c: Competition) -> str:
    """A short summary written from structured fields only, so it can never state something not extracted."""
    if c.overview:
        return c.overview
    parts = []
    kind = ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in (c.categories or [])[:2])
    head = f"Cuộc thi {kind}" if kind else "Cuộc thi"
    if c.organizer_name:
        head += f" do {c.organizer_name} tổ chức"
    parts.append(head + ".")
    if size := team_size_text(c):
        parts.append(size + ".")
    if c.participation_mode in MODE_VI:
        mode = MODE_VI[c.participation_mode]
        parts.append(f"Hình thức {mode}" + (f", tại {c.venue_city}." if c.venue_city else "."))
    if c.prize_total_vnd:
        parts.append(f"Tổng giải thưởng khoảng {c.prize_total_vnd / 1_000_000:,.0f} triệu đồng.".replace(",", "."))
    if c.fee_vnd == 0:
        parts.append("Không thu phí tham gia.")
    return " ".join(parts)


CATEGORY_ROLES = {
    "hackathon": ["backend_engineer", "frontend_engineer", "product_designer", "pitcher"],
    "programming": ["competitive_programmer"],
    "ai_data": ["ml_engineer", "data_analyst", "pitcher"],
    "case_study": ["strategist", "finance_lead", "marketer", "pitcher"],
    "startup": ["product_manager", "strategist", "finance_lead", "pitcher"],
    "business": ["business_analyst", "strategist", "pitcher"],
    "marketing": ["marketer", "content_creator", "graphic_designer"],
    "finance": ["finance_lead", "data_analyst", "strategist"],
    "design": ["product_designer", "graphic_designer"],
    "research": ["researcher", "data_analyst"],
    "science": ["scientist", "researcher"],
    "engineering": ["hardware_engineer", "engineer_mech"],
    "communication": ["content_creator", "pitcher"],
    "social_impact": ["project_lead", "strategist", "content_creator"],
}


def rebuild_requirements(db: Session, c: Competition, skill_mentions: list[dict]) -> None:
    """Regenerate machine-derived requirements; organizer-authored rows are never touched."""
    db.execute(
        delete(CompetitionRequirement).where(
            CompetitionRequirement.competition_id == c.id, CompetitionRequirement.origin.in_(("inferred", "official"))
        )
    )
    tax = load_taxonomy()
    roles: list[str] = []
    for cat in c.categories or []:
        for r in CATEGORY_ROLES.get(cat, []):
            if r not in roles:
                roles.append(r)
    if c.team_max == 1:
        roles = roles[:1]
    for r in roles[:5]:
        cats = ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in c.categories or [])
        db.add(
            CompetitionRequirement(
                competition_id=c.id,
                role_key=r,
                importance="important",
                origin="inferred",
                rationale=f"Gợi ý từ thể loại cuộc thi ({cats})",
            )
        )
    slugs = [m["slug"] for m in skill_mentions if m["slug"] in tax.skills][:10]
    ids = dict(db.execute(select(Skill.slug, Skill.id).where(Skill.slug.in_(slugs))).all()) if slugs else {}
    for m in skill_mentions:
        sid = ids.get(m["slug"])
        if sid is None:
            continue
        db.add(
            CompetitionRequirement(
                competition_id=c.id,
                skill_id=sid,
                importance="critical" if m["official"] else "nice",
                origin="official" if m["official"] else "inferred",
                rationale=m.get("evidence"),
            )
        )


def replace_eligibility(db: Session, c: Competition, rules: list[dict]) -> None:
    db.execute(
        delete(EligibilityRule).where(EligibilityRule.competition_id == c.id, EligibilityRule.origin == "official")
    )
    seen = set()
    for r in rules:
        key = (r["kind"], str(sorted(r["params"].items())))
        if key in seen:
            continue
        seen.add(key)
        db.add(
            EligibilityRule(
                competition_id=c.id,
                kind=r["kind"],
                params=r["params"],
                raw_text=r.get("raw_text"),
                origin=r.get("origin", "official"),
            )
        )


def search_text(c: Competition) -> tuple[str, str, str]:
    a = " ".join([c.title, *(c.aliases or [])])
    cats = " ".join(f"{x} {CATEGORY_LABELS_VI.get(x, '')}" for x in c.categories or [])
    b = " ".join(filter(None, [c.organizer_name, cats, " ".join(c.disciplines or []), c.venue_city]))
    cc = " ".join(filter(None, [c.summary, c.target_participants, c.prize_text]))
    return fold(a), fold(b), fold(cc)


def embedding_text(c: Competition) -> str:
    cats = ", ".join(CATEGORY_LABELS_VI.get(x, x) for x in c.categories or [])
    return ". ".join(filter(None, [c.title, cats, c.organizer_name, c.summary, (c.target_participants or "")[:300]]))


def refresh_search(db: Session, c: Competition, *, with_embedding: bool = True) -> None:
    a, b, cc = search_text(c)
    db.execute(
        text(
            "UPDATE competitions SET search_document = setweight(to_tsvector('simple', :a), 'A') || "
            "setweight(to_tsvector('simple', :b), 'B') || setweight(to_tsvector('simple', :c), 'C') "
            "WHERE id = :id"
        ),
        {"a": a, "b": b, "c": cc, "id": c.id},
    )
    if with_embedding:
        vec = embeddings.embed_one(embedding_text(c))
        if vec is not None:
            c.embedding = vec
            c.embedding_model = embeddings.model_name()
