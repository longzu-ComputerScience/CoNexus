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
from functools import cache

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


@cache
def _pattern(word: str) -> str:
    w = _words(word.rstrip("*")).strip()
    return f" {w}" if word.endswith("*") else f" {w} "


def _has(text: str, word: str) -> bool:
    """Whole-word phrase match; a trailing * matches any word ending ("sustainab*")."""
    return _pattern(word) in text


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


def _item_key(item: dict) -> str:
    return item.get("key") or topic_key(item["name"])  # lists read before "Open Track" got a key


CONEXUS = "conexus:"  # key prefix of a direction CoNexus reads from the competition (topic_options)


def resolve_topic(comp: Competition, key: str | None = None, custom: str | None = None) -> dict | None:
    """A team topic from the competition's listed topics (by key) or the user's own wording; None for no topic.

    Listed topics keep their kind: an organizer's track is "official", a direction it only suggests is "suggested".
    Choosing one records what the team works on; it does not mean the team registered for that track. A CoNexus
    direction ("conexus:<domain>", from topic_options) is named after its domain, so the plan reads the same domain.
    """
    if key and key.startswith(CONEXUS):
        dom = next((d for d in load_taxonomy().topic_domains if d.key == key[len(CONEXUS) :]), None)
        if dom is None:
            raise AppError(422, "unknown_topic", "Cuộc thi không có lĩnh vực này.")
        return {"key": key, "name": dom.name_vi, "source": "conexus"}
    if key:
        listed = comp.topics or {}
        item = next((i for i in listed.get("items", []) if _item_key(i) == key), None)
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


def plan_json(
    db: Session, comp: Competition, topic: dict | None, size: int | None = None, reqs: list | None = None
) -> dict:
    plan = plan_roles(db, comp, topic=topic["name"] if topic else None, size=size, reqs=reqs)
    names = skill_names(db, {s for p in plan.roles for s in p.role.skills})
    return {"topic": topic, **plan_payload(plan, names, IMPORTANCE_OF)}


# ------------------------------------------------------------------------------------------------ default topic
# A team page opens on one topic instead of a blank "general" choice. Which listed topic, from evidence only:
#   profile      the viewer's skill evidence or major fits one topic's domains better than any other;
#   open         else an open track, which commits to nothing;
#   order        else the organizer's first topic, not presented as a recommendation.
# The competition's own text does not rank listed topics: an organizer presents its tracks as equals, and on the
# catalog the only track it singled out came from "Bộ Giáo dục và Đào tạo", the ministry, not an education track.
# A competition without a topic list gets CoNexus directions: the domains its title names or its overview mentions
# three times or more (deliverables and judging describe formats, not subjects). They are CoNexus's reading, never
# official tracks, and none are offered when nothing qualifies; the plan then follows the rules alone.

MAX_DIRECTIONS = 4
_FIELDS = (("title", 3), ("overview", 1))  # the summary mostly repeats the overview: counting both doubles a sentence


def _count(text: str, word: str) -> int:
    w = _words(word.rstrip("*")).strip()
    return text.count(f" {w}") if word.endswith("*") else text.count(f" {w} ")


def _mentions(text: str, dom: TopicDomain) -> int:
    t = _words(text)
    for u in dom.unless:  # "cạnh tranh" is not a painting: drop the phrase, keep the rest of the text
        t = t.replace(f" {_words(u).strip()} ", " ")
    return sum(_count(t, w) for w in dom.words)


def _emphasis(comp: Competition) -> dict[str, tuple[int, int]]:
    """Per domain: (weighted mentions, title mentions) in the competition's own descriptive text."""
    out = {}
    for d in load_taxonomy().topic_domains:
        per = {f: _mentions(getattr(comp, f) or "", d) for f, _ in _FIELDS}
        score = sum(per[f] * w for f, w in _FIELDS)
        if score:
            out[d.key] = (score, per["title"])
    return out


def _profile_fit(db: Session, user_id) -> dict[str, float]:
    """Per domain: how well the viewer's skill evidence (weight 0.35-1) and stated major fit it. Empty when the viewer
    turned personalisation off."""
    from conexus.models import Profile
    from conexus.skills.profile import summarize

    prof = db.get(Profile, user_id)
    if prof is None or not prof.personalization_enabled:
        return {}
    tax = load_taxonomy()
    have = {s.skill.slug: s.weight for s in summarize(db, user_id, include_hidden=False)}
    major = _words(prof.major or "")
    fit = {}
    for d in tax.topic_domains:
        slugs = [s for s, i in d.skills.items() if i != "nice"]
        if not slugs and d.role in tax.roles:
            slugs = [s for s, i in tax.roles[d.role].skills.items() if i == "critical"]
        score = max((have.get(s, 0.0) for s in slugs), default=0.0)
        if major.strip() and not any(_has(major, u) for u in d.unless) and any(_has(major, w) for w in d.words):
            score += 0.6
        if score:
            fit[d.key] = score
    return fit


def _best(scores: list[float]) -> int | None:
    """Index of the single highest positive score, or None on a tie or when nothing scores."""
    top = max(scores, default=0)
    return scores.index(top) if top > 0 and scores.count(top) == 1 else None


def topic_options(db: Session, comp: Competition, viewer_id=None) -> dict:
    """The topics to offer for a team on `comp`, the default first, and why it is the default (see above)."""
    listed = comp.topics or {}
    items = listed.get("items") or []
    fit = _profile_fit(db, viewer_id) if viewer_id else {}
    if items:
        source = "suggested" if listed.get("kind") == "suggested" else "official"
        opts = [{"key": _item_key(i), "name": i["name"], "source": source} for i in items]
        doms = [topic_domains(o["name"]) for o in opts]
        default, basis = None, None
        for name, scores in (
            ("profile", [max((fit.get(d, 0.0) for d in ds), default=0.0) for ds in doms]),
            ("open", [1.0 if "open track" in fold(o["name"]) else 0.0 for o in opts]),
        ):
            default = _best(scores)
            if default is not None:
                basis = name
                break
        if default is None and opts:
            default, basis = 0, "order"
    else:
        if comp.team_max == 1:
            return {"options": [], "default": None, "basis": None}  # one person's craft; a topic adds no role
        by_key = {d.key: d for d in load_taxonomy().topic_domains}
        emph = _emphasis(comp)
        # Named in the title, or mentioned three times in the overview ("cộng đồng" twice in a photo contest is prose).
        found = [(score, k) for k, (score, title) in emph.items() if title or score >= 3]
        found.sort(key=lambda x: (-x[0], list(by_key).index(x[1])))
        found = found[:MAX_DIRECTIONS]
        opts = [{"key": f"{CONEXUS}{k}", "name": by_key[k].name_vi, "source": "conexus"} for _, k in found]
        default, basis = None, None
        if opts:
            default = _best([fit.get(k, 0.0) for _, k in found])
            if default is not None:
                basis = "profile"
            else:
                default = 0
                basis = "competition" if _best([s for s, _ in found]) == 0 else "order"
    if default is not None:
        opts.insert(0, opts.pop(default))
    return {"options": opts, "default": opts[0]["key"] if default is not None else None, "basis": basis}
