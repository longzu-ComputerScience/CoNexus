"""Aggregate a user's skills from self-reports and evidence; build the evidence graph."""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from conexus.models import Project, Skill, SkillEvidence, UserSkill
from conexus.models.skills import EVIDENCE_STRENGTHS
from conexus.skills.taxonomy import match_skills

STRENGTH_RANK = {s: i for i, s in enumerate(EVIDENCE_STRENGTHS)}
SUPPORT_LABEL = {
    "claimed": "self_reported",
    "mentioned": "mentioned",
    "present_in_project": "in_project",
    "used_by_user": "used",
    "demonstrated": "demonstrated",
}
# Internal matching weights for "how well-supported is this skill claim". They express evidence strength,
# not proficiency, and are never displayed as scores.
SUPPORT_WEIGHT = {
    "claimed": 0.35,
    "mentioned": 0.45,
    "present_in_project": 0.55,
    "used_by_user": 0.8,
    "demonstrated": 0.95,
}
SELF_LEVEL_BONUS = {"beginner": 0.0, "intermediate": 0.05, "advanced": 0.1, "unspecified": 0.0}


@dataclass
class SkillSummary:
    skill: Skill
    self_level: str | None
    strongest: str
    support: str
    evidence: list[SkillEvidence] = field(default_factory=list)
    confirmed: bool = False
    hidden: bool = False
    projects: set[uuid.UUID] = field(default_factory=set)

    @property
    def weight(self) -> float:
        w = SUPPORT_WEIGHT[self.strongest] + SELF_LEVEL_BONUS.get(self.self_level or "unspecified", 0)
        if self.confirmed and self.strongest != "claimed":
            w += 0.05
        return min(w, 1.0)


def summarize(
    db: Session, user_id: uuid.UUID, *, include_hidden: bool, include_suggested: bool = True
) -> list[SkillSummary]:
    us = {
        u.skill_id: u
        for u in db.scalars(select(UserSkill).where(UserSkill.user_id == user_id).options(joinedload(UserSkill.skill)))
    }
    statuses = ["confirmed"]
    if include_hidden:
        statuses.append("hidden")
    if include_suggested:
        statuses.append("suggested")
    evs = db.scalars(
        select(SkillEvidence)
        .where(SkillEvidence.user_id == user_id, SkillEvidence.status.in_(statuses))
        .options(joinedload(SkillEvidence.skill))
    )
    by_skill: dict[int, list[SkillEvidence]] = defaultdict(list)
    for e in evs:
        by_skill[e.skill_id].append(e)
    out = []
    for sid in set(by_skill) | set(us):
        stance = us.get(sid)
        items = by_skill.get(sid, [])
        if stance and stance.is_rejected:
            if include_suggested:
                continue
            # Confirming new evidence privately does not restore a removed self-report.
            stance = None
        if stance and stance.is_hidden and not include_hidden:
            continue
        if not items and (stance is None or (not include_suggested and stance.self_level == "unspecified")):
            continue
        skill = stance.skill if stance else items[0].skill
        strongest = max((e.strength for e in items), key=STRENGTH_RANK.get, default="claimed")
        out.append(
            SkillSummary(
                skill=skill,
                self_level=stance.self_level if stance else None,
                strongest=strongest,
                support=SUPPORT_LABEL[strongest],
                evidence=items,
                confirmed=stance is not None
                or any(e.status == "confirmed" or (not include_suggested and e.status == "hidden") for e in items),
                hidden=bool(stance and stance.is_hidden),
                projects={e.project_id for e in items if e.project_id},
            )
        )
    out.sort(key=lambda s: (-STRENGTH_RANK[s.strongest], -len(s.evidence), s.skill.name_en))
    return out


def skill_payload(s: SkillSummary, *, with_evidence: bool = False) -> dict:
    d = {
        "skill": skill_ref(s.skill),
        "self_level": s.self_level,
        "support": s.support,
        "strongest": s.strongest,
        "evidence_count": len(s.evidence),
        "confirmed": s.confirmed,
        "hidden": s.hidden,
        "sources": sorted({e.source_type for e in s.evidence}),
        "project_count": len(s.projects),
    }
    if with_evidence:
        d["evidence"] = [evidence_payload(e) for e in s.evidence]
    return d


def skill_ref(skill: Skill) -> dict:
    return {
        "id": skill.id,
        "slug": skill.slug,
        "name": skill.name_en,
        "name_vi": skill.name_vi,
        "domain": skill.domain,
        "kind": skill.kind,
    }


# Passages in which the skill was found by its name or one of its aliases (the rest are read from repositories).
_TEXT_SOURCES = {"project_description", "cv", "portfolio"}


def _matched(e: SkillEvidence) -> str | None:
    """The words in the passage that stood for the skill (an alias may share no word with its name), unaccented."""
    if e.source_type not in _TEXT_SOURCES or not e.excerpt:
        return None
    return next((m.alias for m in match_skills(e.excerpt) if m.slug == e.skill.slug), None)


def evidence_payload(e: SkillEvidence) -> dict:
    return {
        "id": str(e.id),
        "skill_id": e.skill_id,
        "project_id": str(e.project_id) if e.project_id else None,
        "source_type": e.source_type,
        "strength": e.strength,
        "status": e.status,
        "excerpt": e.excerpt,
        "matched": _matched(e),
        "detail": e.detail,
        "method": e.extraction_method,
        "updated_at": e.updated_at.isoformat(),
    }


def build_graph(db: Session, user_id: uuid.UUID, display_name: str, *, include_hidden: bool) -> dict:
    """Student -> Project -> Skill (with evidence), plus direct claims and the taxonomy parents that tie skills
    together. Only relationships backed by stored evidence or explicit user statements are emitted."""
    summaries = summarize(db, user_id, include_hidden=include_hidden, include_suggested=False)
    projects = {
        p.id: p
        for p in db.scalars(select(Project).where(Project.user_id == user_id))
        if include_hidden or not p.is_hidden
    }
    nodes, edges = [{"id": "me", "type": "student", "label": display_name}], []
    skill_ids = {s.skill.id for s in summaries}
    for p in projects.values():
        nodes.append(
            {
                "id": f"p:{p.id}",
                "type": "project",
                "label": p.title,
                "url": p.url,
                "source": p.source,
                "role": p.user_role,
            }
        )
        edges.append({"id": f"me-p:{p.id}", "source": "me", "target": f"p:{p.id}", "type": "contributed"})
    for s in summaries:
        nodes.append(
            {
                "id": f"s:{s.skill.id}",
                "type": "skill",
                "label": s.skill.name_en,
                "label_vi": s.skill.name_vi,
                "domain": s.skill.domain,
                "support": s.support,
                "evidence_count": len(s.evidence),
                "self_level": s.self_level,
            }
        )
        if any(e.source_type == "self_reported" for e in s.evidence) or (s.self_level and not s.projects):
            edges.append(
                {
                    "id": f"me-s:{s.skill.id}",
                    "source": "me",
                    "target": f"s:{s.skill.id}",
                    "type": "claims",
                    "support": "self_reported",
                }
            )
        by_project: dict[uuid.UUID, list[SkillEvidence]] = defaultdict(list)
        for e in s.evidence:
            if e.project_id and e.project_id in projects:
                by_project[e.project_id].append(e)
        for pid, evs in by_project.items():
            best = max((e.strength for e in evs), key=STRENGTH_RANK.get)
            edges.append(
                {
                    "id": f"p:{pid}-s:{s.skill.id}",
                    "source": f"p:{pid}",
                    "target": f"s:{s.skill.id}",
                    "type": "uses",
                    "support": SUPPORT_LABEL[best],
                    "evidence_count": len(evs),
                    "evidence_ids": [str(e.id) for e in evs[:20]],
                }
            )
        parent = s.skill.parent_id
        if parent and parent in skill_ids:
            edges.append(
                {
                    "id": f"s:{s.skill.id}-s:{parent}",
                    "source": f"s:{s.skill.id}",
                    "target": f"s:{parent}",
                    "type": "specializes",
                }
            )
    # Add the immediate taxonomy parent as a grouping node when two or more of the user's skills share it.
    child_count: dict[int, int] = defaultdict(int)
    for s in summaries:
        if s.skill.parent_id and s.skill.parent_id not in skill_ids:
            child_count[s.skill.parent_id] += 1
    shared = [pid for pid, n in child_count.items() if n >= 2]
    if shared:
        for sk in db.scalars(select(Skill).where(Skill.id.in_(shared))):
            nodes.append(
                {
                    "id": f"s:{sk.id}",
                    "type": "skill_group",
                    "label": sk.name_en,
                    "label_vi": sk.name_vi,
                    "domain": sk.domain,
                }
            )
        for s in summaries:
            if s.skill.parent_id in shared:
                edges.append(
                    {
                        "id": f"s:{s.skill.id}-s:{s.skill.parent_id}",
                        "source": f"s:{s.skill.id}",
                        "target": f"s:{s.skill.parent_id}",
                        "type": "specializes",
                    }
                )
    return {"nodes": nodes, "edges": edges, "skills": [skill_payload(s) for s in summaries]}
