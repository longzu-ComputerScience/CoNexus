"""Which roles CoNexus suggests for a competition, and why.

Three readings of the competition's own text, the specific before the general:
  craft       what entrants make, when the competition names it ("cuộc thi nhiếp ảnh", a "Bảng Game"): taxonomy.yaml
              `crafts`. A `whole` craft is all of the work, so the subject (finance, the environment) staffs nothing;
  categories  otherwise the usual roles of the kinds of competition it is;
  presenting  a presenter when the rules have teams present, whatever the kind.
A craft may have no roles: a quiz or a game tournament asks for none, and an empty list says so. These are suggestions
(origin "inferred"); skills and roles the organizer states are stored apart and never touched here.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import cache

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.models import Competition, CompetitionRequirement
from conexus.skills.taxonomy import Craft, load_taxonomy
from conexus.text import fold

MAX_SUGGESTED = 5

CATEGORY_ROLES = {
    "hackathon": ["backend_engineer", "frontend_engineer", "product_designer", "pitcher"],
    "programming": ["competitive_programmer"],
    "ai_data": ["ml_engineer", "data_analyst", "pitcher"],
    "case_study": ["strategist", "finance_lead", "marketer", "pitcher"],
    "startup": ["product_manager", "strategist", "finance_lead", "pitcher"],
    "business": ["business_analyst", "strategist", "pitcher"],
    "marketing": ["marketer", "content_creator", "graphic_designer"],
    "finance": ["finance_lead", "data_analyst", "strategist"],
    "design": ["graphic_designer"],
    "research": ["researcher", "data_analyst"],
    "science": ["scientist", "researcher"],
    "engineering": ["hardware_engineer", "engineer_mech"],
    "communication": ["content_creator"],
    "social_impact": ["project_lead", "strategist", "content_creator"],
}
# Categories that say little about the work: what an entry must contain may then name the craft.
BROAD = {"communication", "design", "other"}
PRESENTING = (
    "thuyet trinh", "pitching", "pitch", "demo day", "trinh bay truoc", "bao ve truoc", "presentation",
    "trinh bay san pham", "trinh bay du an", "trinh bay y tuong", "trinh bay voi ban giam khao",
)  # fmt: skip


def words(text: str) -> str:
    """Folded words of `text`, spaced so that " phrase " matches whole words only."""
    return " " + " ".join(re.sub(r"[^a-z0-9]+", " ", fold(text)).split()) + " "


@cache
def phrase(word: str) -> str:
    w = words(word.rstrip("*")).strip()
    return f" {w}" if word.endswith("*") else f" {w} "


def has(text: str, word: str) -> bool:
    """Whole-word phrase match in words(...); a trailing * matches any word ending ("sustainab*")."""
    return phrase(word) in text


@cache
def _as_contest(word: str) -> re.Pattern:
    """The word as what the contest is about: "cuộc thi (quốc tế) nhiếp ảnh", "photography competition"."""
    w = re.escape(words(word.rstrip("*")).strip()) + ("[a-z0-9]*" if word.endswith("*") else "")
    return re.compile(rf" cuoc thi (?:[a-z0-9]+ ){{0,3}}{w} | {w} (?:contest|competition|award|awards|prize) ")


@dataclass(frozen=True)
class Suggestion:
    role_key: str
    why: str


def _text(value) -> str:
    if isinstance(value, list):
        return " . ".join(_text(v) for v in value)
    if isinstance(value, dict):
        return " . ".join(_text(v) for v in value.values())
    return str(value or "")


def crafts(c: Competition) -> list[Craft]:
    """The crafts this competition names, the ones in its title first."""
    title, overview = words(c.title or ""), words(c.overview or "")
    items = (c.topics or {}).get("items") or []
    names = words(" . ".join(i["name"] for i in items))
    details = words(" . ".join(i.get("detail") or "" for i in items))
    entry = words(_text(c.deliverables))
    broad = set(c.categories or []) <= BROAD
    found, handed_in = [], []
    for k in load_taxonomy().crafts:
        t, o, n, d, e = title, overview, names, details, entry
        for u in k.unless:
            t, o, n, d, e = (x.replace(phrase(u), " ") for x in (t, o, n, d, e))
        in_title = any(has(t, w) for w in k.words)
        # A phrase that already says "cuộc thi ..." names the contest wherever the overview uses it.
        named = in_title or any(
            has(n, w) or _as_contest(w).search(o) or (w.startswith("cuoc thi ") and has(o, w)) for w in k.words
        )
        if not k.whole:
            # Software is the work itself wherever the rules ask for it.
            named = (named or any(has(e, w) or has(d, w) for w in k.words)) and bool(k.only & set(c.categories or []))
        if named:
            found.append((not in_title, k))
        elif k.whole and broad and any(has(e, w) for w in k.words):
            handed_in.append(k)
    # What to hand in names a whole craft only when nothing else says what the work is: a start-up also sends a video,
    # a painting contest also asks for a photo of the painting.
    return [k for _, k in sorted(found, key=lambda x: x[0])] or handed_in


def whole_craft(c: Competition) -> bool:
    """True when the entry is a piece of one craft (a photo, a story): a topic is then its subject, not expertise."""
    return any(k.whole for k in crafts(c))


def presents(c: Competition) -> bool:
    rounds = [[r.name, r.deliverables, r.instructions] for r in c.rounds]
    text = words(_text([c.deliverables, c.judging_criteria, rounds]))
    return any(has(text, w) for w in PRESENTING)


def suggest(c: Competition, category_label: dict[str, str]) -> list[Suggestion]:
    found = crafts(c)
    whole = [k for k in found if k.whole]
    out: dict[str, str] = {}
    if whole:
        for k in whole:
            for r in k.roles:
                out.setdefault(r, f"Bài dự thi là {k.name_vi}")
    else:
        for k in found:
            for r in k.roles:
                out.setdefault(r, f"Cuộc thi làm {k.name_vi}")
        instead = set().union(*(k.only for k in found)) if found else set()
        lists = [(x, CATEGORY_ROLES.get(x, [])) for x in c.categories or [] if x not in instead]
        presenter = next((f"Gợi ý từ thể loại {category_label.get(x, x)}" for x, rs in lists if "pitcher" in rs), None)
        if presents(c):
            presenter = "Thể lệ có phần thuyết trình"
        # The main kind gives two roles (three when its list is a whole team, as for a start-up), then each kind in
        # turn, so a second or third kind is not crowded out by the first.
        main = 3 if lists and len(lists[0][1]) > 3 else 2
        order = [
            (x, r, 0 if i == 0 and j < main else j + 1) for i, (x, rs) in enumerate(lists) for j, r in enumerate(rs)
        ]
        for x, r, _ in sorted(order, key=lambda t: t[2]):
            if r != "pitcher":
                out.setdefault(r, f"Gợi ý từ thể loại {category_label.get(x, x)}")
        if presenter:
            out = dict(list(out.items())[: MAX_SUGGESTED - 1]) | {"pitcher": presenter}
    picked = [Suggestion(r, why) for r, why in out.items()][:MAX_SUGGESTED]
    return picked[:1] if c.team_max == 1 else picked


def refresh(db: Session, c: Competition) -> bool:
    """Store the current suggestion; False when the stored rows already say the same."""
    from conexus.competitions.service import CATEGORY_LABELS_VI

    want = suggest(c, CATEGORY_LABELS_VI)
    rows = db.scalars(
        select(CompetitionRequirement).where(
            CompetitionRequirement.competition_id == c.id,
            CompetitionRequirement.origin == "inferred",
            CompetitionRequirement.role_key.is_not(None),
        )
    ).all()
    if {(r.role_key, r.rationale) for r in rows} == {(s.role_key, s.why) for s in want} and len(rows) == len(want):
        return False
    for r in rows:
        db.delete(r)
    db.flush()
    for s in want:
        db.add(
            CompetitionRequirement(
                competition_id=c.id, role_key=s.role_key, importance="important", origin="inferred", rationale=s.why
            )
        )
    db.flush()
    return True
