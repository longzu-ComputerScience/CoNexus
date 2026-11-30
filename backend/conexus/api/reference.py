"""Reference data: skills (search), roles, institutions, categories."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.db import get_db
from conexus.models import Institution, Skill, SkillAlias
from conexus.skills.taxonomy import load_taxonomy, normalize_term

router = APIRouter(prefix="/api", tags=["reference"])


@router.get("/skills")
def skills(
    db: Session = Depends(get_db),
    q: str | None = Query(default=None, max_length=80),
    domain: str | None = None,
    limit: int = Query(default=20, le=100),
):
    stmt = select(Skill)
    if domain:
        stmt = stmt.where(Skill.domain == domain)
    if q:
        norm = normalize_term(q)
        sim = func.max(func.similarity(SkillAlias.normalized, norm))
        ids = db.execute(
            select(SkillAlias.skill_id, sim.label("s"))
            .where(SkillAlias.normalized.op("%")(norm) | SkillAlias.normalized.startswith(norm))
            .group_by(SkillAlias.skill_id)
            .order_by(sim.desc())
            .limit(limit)
        ).all()
        order = {i: n for n, (i, _) in enumerate(ids)}
        rows = sorted(db.scalars(stmt.where(Skill.id.in_(order))).all(), key=lambda s: order[s.id])
    else:
        rows = db.scalars(stmt.order_by(Skill.domain, Skill.name_en).limit(limit)).all()
    tax = load_taxonomy()
    return {
        "items": [
            {
                "id": s.id,
                "slug": s.slug,
                "name": s.name_en,
                "name_vi": s.name_vi,
                "domain": s.domain,
                "kind": s.kind,
                "path": [tax.skills[a].name_en for a in reversed(tax.ancestors(s.slug))]
                if s.slug in tax.skills
                else [],
            }
            for s in rows
        ]
    }


@router.get("/roles")
def roles(db: Session = Depends(get_db)):
    tax = load_taxonomy()
    ids = dict(db.execute(select(Skill.slug, Skill.id)).all())
    return {
        "items": [
            {
                "key": r.key,
                "name": r.name_vi,
                "name_en": r.name_en,
                "skills": [
                    {
                        "skill_id": ids[s],
                        "slug": s,
                        "name": tax.skills[s].name_vi or tax.skills[s].name_en,
                        "importance": i,
                    }
                    for s, i in r.skills.items()
                    if s in ids
                ],
            }
            for r in tax.roles.values()
        ]
    }


@router.get("/institutions")
def institutions(db: Session = Depends(get_db)):
    rows = db.scalars(select(Institution).order_by(Institution.name)).all()
    return {
        "items": [
            {
                "id": str(i.id),
                "name": i.name,
                "short_name": i.short_name,
                "city": i.city,
                "supports_email_verification": bool(i.student_email_domains),
            }
            for i in rows
        ]
    }


@router.get("/categories")
def categories():
    return {"items": [{"key": k, "label": v} for k, v in CATEGORY_LABELS_VI.items()]}


@router.get("/sources")
def public_sources(db: Session = Depends(get_db)):
    """Transparency: which sources are used, how, and under what permission."""
    from conexus.models import Source, SourceDocument

    linked = dict(
        db.execute(
            select(SourceDocument.source_id, func.count(func.distinct(SourceDocument.competition_id)))
            .where(SourceDocument.competition_id.is_not(None))
            .group_by(SourceDocument.source_id)
        ).all()
    )
    rows = db.scalars(select(Source).order_by(Source.reliability, Source.name)).all()
    return {
        "items": [
            {
                "name": s.name,
                "homepage": s.homepage,
                "source_type": s.source_type,
                "access_method": s.access_method,
                "reliability": s.reliability,
                "permission": s.permission,
                "permission_note": s.permission_note,
                "status": s.status,
                "last_success_at": s.last_success_at.isoformat() if s.last_success_at else None,
                "competitions": linked.get(s.id, 0),
            }
            for s in rows
        ]
    }
