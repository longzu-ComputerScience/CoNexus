"""Profile suggestions from evidence the person already gave CoNexus: profile fields, projects and skill evidence
(including what GitHub and CV imports produced). Nothing is written here; the person applies what they accept.

Each suggestion says what it is:
- "fact": restated from something the person entered (e.g. study disciplines from the major they typed);
- "inferred": derived from evidence (e.g. a role whose key skills their projects show), so it needs confirmation.
Preferences that only the person can state (goals, availability, interests) are never inferred; they are listed as
missing with the reason they help.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.models import Profile, Project
from conexus.skills.cv_fields import disciplines_from_major
from conexus.skills.profile import summarize
from conexus.skills.taxonomy import load_taxonomy
from conexus.text import fold

# Evidence at least this strong counts as shown, not just claimed (see skills.profile.SUPPORT_WEIGHT).
SHOWN = {"present_in_project", "used_by_user", "demonstrated"}
IMPORTANCE = {"critical": 3.0, "important": 2.0, "nice": 1.0}
MIN_ROLE_SHARE = 0.5


def suggestions(db: Session, prof: Profile) -> list[dict]:
    out: list[dict] = []
    tax = load_taxonomy()

    if not prof.disciplines and prof.major:
        codes = disciplines_from_major(prof.major)
        if codes:
            out.append(
                {
                    "field": "disciplines",
                    "suggested": codes,
                    "kind": "fact",
                    "evidence": [f"Ngành học trong hồ sơ: {prof.major}"],
                }
            )

    skills = summarize(db, prof.user_id, include_hidden=False)
    shown = {s.skill.slug: s for s in skills if s.support in SHOWN}
    projects = db.scalars(select(Project).where(Project.user_id == prof.user_id, Project.is_hidden.is_(False))).all()
    current = set(prof.desired_roles or [])
    roles = []
    for key, role in tax.roles.items():
        if key in current:
            continue
        evidence: list[str] = []
        names = {fold(role.name_vi), fold(role.name_en)}
        for p in projects:
            if p.user_role and any(n and n in fold(p.user_role) for n in names):
                evidence.append(f"Vai trò trong dự án “{p.title}”: {p.user_role}")
        total = sum(IMPORTANCE[i] for i in role.skills.values()) or 1.0
        covered = [slug for slug in role.skills if slug in shown]
        share = sum(IMPORTANCE[role.skills[s]] for s in covered) / total
        critical = [s for s, i in role.skills.items() if i == "critical"]
        if covered and share >= MIN_ROLE_SHARE and all(s in shown for s in critical):
            names_vi = [shown[s].skill.name_vi or shown[s].skill.name_en for s in covered]
            evidence.append("Có bằng chứng từ dự án hoặc repository cho: " + ", ".join(names_vi))
        if evidence:
            roles.append((len(evidence), share, key, evidence))
    roles.sort(reverse=True)
    for _, _, key, evidence in roles[:2]:
        out.append(
            {
                "field": "desired_roles",
                "suggested": [*(prof.desired_roles or []), key],
                "display": tax.roles[key].name_vi,
                "kind": "inferred",
                "evidence": evidence,
            }
        )
    return out
