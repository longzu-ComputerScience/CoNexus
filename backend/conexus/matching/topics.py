"""The roles a team needs for a competition, shaped by the topic the team works on.

The base is the competition's own suggestion (category roles with the skills the rules require, from
build.roles_for_competition). A topic adds the expertise its domains call for (taxonomy.yaml `topic_domains`): a
domain with a carrying role adds its skills to that role, or adds the role when the plan has none; other domains share
one specialist seat. Deterministic and cheap, so it is computed per request; the topics themselves are read by the
ingestion worker (conexus/ingestion/topics.py).

Size: the leader is a member and holds a role too, so a plan for N people has at most N seats. Seats beyond the roles
stay open instead of being filled with invented roles; an individual entry gets one role carrying everything.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.errors import AppError
from conexus.ingestion.topics import topic_key
from conexus.matching.build import roles_for_competition, skill_maps, skill_names
from conexus.matching.engine import IMPORTANCE_WEIGHT, Role
from conexus.models import Competition, CompetitionRequirement
from conexus.skills.taxonomy import TopicDomain, load_taxonomy
from conexus.text import fold

MAX_ROLES = 5  # when the size is unknown


def _words(text: str) -> str:
    return " " + " ".join(re.sub(r"[^a-z0-9]+", " ", fold(text)).split()) + " "


def _has(text: str, word: str) -> bool:
    """Whole-word phrase match; a trailing * matches any word ending ("sustainab*")."""
    w = _words(word.rstrip("*")).strip()
    return f" {w}" in text if word.endswith("*") else f" {w} " in text


def topic_domains(name: str) -> list[str]:
    """Domain keys a topic's name names, in taxonomy order."""
    text = _words(name)
    return [
        d.key
        for d in load_taxonomy().topic_domains
        if not any(_has(text, u) for u in d.unless) and any(_has(text, w) for w in d.words)
    ]


@dataclass
class PlannedRole:
    role: Role
    why: list[str] = field(default_factory=list)
    from_topic: bool = False


@dataclass
class Plan:
    roles: list[PlannedRole]
    size: int | None
    domains: list[str]

    @property
    def open_seats(self) -> int | None:
        return None if self.size is None else max(0, self.size - sum(p.role.slots for p in self.roles))


def _merge(role: Role, dom: TopicDomain, ids: dict[str, int]) -> list[str]:
    added = []
    for slug, imp in dom.skills.items():
        sid = ids.get(slug)
        if sid is not None and role.skills.get(sid, 0.0) < IMPORTANCE_WEIGHT[imp]:
            role.skills[sid] = IMPORTANCE_WEIGHT[imp]
            added.append(slug)
    return added


def plan_roles(
    db: Session,
    comp: Competition,
    *,
    topic: str | None = None,
    size: int | None = None,
    reqs: list | None = None,
) -> Plan:
    """Roles for a team of `size` people (default: the rules' maximum) working on `topic` (a topic name, or None)."""
    tax = load_taxonomy()
    ids, _ = skill_maps()
    if reqs is None:
        reqs = db.scalars(select(CompetitionRequirement).where(CompetitionRequirement.competition_id == comp.id)).all()
    rationale = {r.role_key: r.rationale for r in reqs if r.role_key}
    official = any(r.skill_id and r.origin in ("official", "organizer") for r in reqs)
    planned = []
    for r in roles_for_competition(db, comp, reqs):
        why = [rationale.get(r.role_key) or "Kỹ năng thể lệ yêu cầu"]
        if official and r.role_key:
            why.append("Kèm kỹ năng thể lệ yêu cầu")
        planned.append(PlannedRole(r, [w for w in why if w]))
    n = size or comp.team_max
    if comp.team_max == 1:
        n = 1
    if n and len(planned) == 1 and planned[0].role.key == "member":
        planned[0].role.slots = n  # the rules name skills but no roles: every member, the leader included, needs them
    domains = topic_domains(topic) if topic else []
    by_key = {d.key: d for d in tax.topic_domains}
    label = f"Lĩnh vực đã chọn: {topic}" if topic else ""

    if n == 1:
        # An individual entry: the craft comes from the category; a topic there is a subject (a photo category
        # "Nature & Environment"), not expertise to staff, so it does not change the single role.
        return Plan(planned[:1], 1, domains)

    specialist: PlannedRole | None = None
    insert_at = 1 if planned else 0
    for k in domains:
        dom = by_key[k]
        if dom.role:
            hit = next((p for p in planned if p.role.role_key == dom.role), None)
            if hit is not None:
                if _merge(hit.role, dom, ids) and label not in hit.why:
                    hit.why.append(label)
                continue
            t = tax.roles[dom.role]
            role = Role(
                key=dom.role,
                title=t.name_vi,
                slots=1,
                role_key=dom.role,
                skills={ids[s]: IMPORTANCE_WEIGHT[i] for s, i in t.skills.items() if s in ids},
            )
            _merge(role, dom, ids)
            planned.insert(insert_at, PlannedRole(role, [label], from_topic=True))
            insert_at += 1
        elif specialist is None:
            role = Role(key=f"topic:{dom.key}", title=f"Chuyên môn {dom.name_vi.lower()}", slots=1, skills={})
            _merge(role, dom, ids)
            specialist = PlannedRole(role, [label], from_topic=True)
            planned.insert(insert_at, specialist)
            insert_at += 1
        else:
            # One specialist seat for every domain without a carrying role.
            _merge(specialist.role, dom, ids)
            specialist.role.title = f"{specialist.role.title} / {dom.name_vi.lower()}"[:80]
    cap = n if n else MAX_ROLES
    return Plan(planned[:cap], n, domains)


def plan_payload(plan: Plan, names: dict[int, str], importance_of: dict[float, str]) -> dict:
    return {
        "size": plan.size,
        "open_seats": plan.open_seats,
        "domains": plan.domains,
        "roles": [
            {
                "key": p.role.key,
                "role_key": p.role.role_key,
                "title": p.role.title,
                "slots": p.role.slots,
                "from_topic": p.from_topic,
                "why": p.why,
                "skills": [
                    {"skill_id": sid, "name": names.get(sid), "importance": importance_of.get(w, "important")}
                    for sid, w in sorted(p.role.skills.items(), key=lambda kv: -kv[1])
                ],
            }
            for p in plan.roles
        ],
    }


CUSTOM_MAX = 80


def resolve_topic(comp: Competition, key: str | None = None, custom: str | None = None) -> dict | None:
    """A team topic from the competition's listed topics (by key) or the user's own wording; None for no topic.

    Listed topics keep their kind: an organizer's track is "official", a direction it only suggests is "suggested".
    Choosing one records what the team works on; it does not mean the team registered for that track.
    """
    if key:
        listed = comp.topics or {}
        item = next((i for i in listed.get("items", []) if i.get("key") == key), None)
        if item is None:
            raise AppError(422, "unknown_topic", "Cuộc thi không có lĩnh vực này.")
        source = "suggested" if listed.get("kind") == "suggested" else "official"
        return {"key": key, "name": item["name"], "source": source}
    name = " ".join((custom or "").split())
    if not name:
        return None
    if len(name) > CUSTOM_MAX:
        raise AppError(422, "topic_too_long", f"Tên lĩnh vực tối đa {CUSTOM_MAX} ký tự.")
    return {"key": f"custom:{topic_key(name)}", "name": name, "source": "custom"}


IMPORTANCE_OF = {3.0: "critical", 2.0: "important", 1.0: "nice"}


def plan_json(db: Session, comp: Competition, topic: dict | None, size: int | None = None) -> dict:
    plan = plan_roles(db, comp, topic=topic["name"] if topic else None, size=size)
    names = skill_names(db, {s for p in plan.roles for s in p.role.skills})
    return {"topic": topic, **plan_payload(plan, names, IMPORTANCE_OF)}
