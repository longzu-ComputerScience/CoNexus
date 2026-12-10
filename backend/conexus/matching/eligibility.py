"""Deterministic, explainable eligibility checks (individual and team level).

Result per rule: met / not_met / unknown, with the basis of a "met" (declared vs verified data).
Rules may form alternative groups (params.group): "students of any university OR alumni of school X" is two groups,
one rule each. Rules inside a group must all hold; one satisfied group is enough; rules without a group apply to
everyone. Overall: a failed common rule or every group failed -> ineligible; else anything still open -> unknown;
else eligible. Exclusions (params.exclusion) apply to every entrant: a structured one fails when the person matches
it; one stated only in words ("not members of the organising committee") stays open until the person confirms it
themselves, so it keeps the verdict at unknown. Team conditions (params.scope == "team") concern the team being
formed, not the person, and are shown with the competition. When the sources disagree about who may enter, no
verdict from either version is reliable: the result is unknown with the reason "source_conflict".
No rule at all is not evidence of eligibility: it means the sources did not state conditions, so the result is
unknown with the reason "rules_unstated". That gap belongs to the competition, not to the person, so the team
optimiser uses `person_status`, which does not count it against an individual candidate.
No model decides eligibility; free-text conditions ("other") are always reported as unknown with their text.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date

from conexus.text import fold


@dataclass
class PersonFacts:
    user_id: uuid.UUID
    institution_id: uuid.UUID | None
    institution_name: str | None
    institution_city: str | None
    city: str | None
    study_year: int | None
    disciplines: list[str]
    student_verified: bool
    date_of_birth: date | None = None


@dataclass
class RuleResult:
    kind: str
    status: str  # met | not_met | unknown
    message: str
    basis: str | None = None
    raw_text: str | None = None
    # What the rule asks for, in a few words ("Sinh viên năm 1–2"), so a UI can show it without quoting the source.
    requirement: str | None = None
    # Why an "unknown" is unknown: profile (the person can add the fact), source (conditions not stated),
    # organizer (a condition rules cannot evaluate; check it in the official rules).
    gap: str | None = None
    # Alternative group this rule belongs to, and how the organiser describes that group of entrants.
    group: str | None = None
    group_label: str | None = None
    # The rule excludes people (met = the person is not excluded).
    exclusion: bool = False


TEAM_LEVEL_KINDS = frozenset({"team_size", "cross_university"})
KNOWN_KINDS = frozenset(
    {"student_status", "institution_in", "city_in", "study_year_range", "discipline_in", "age_range"}
)
# Kinds a student can settle by completing the profile. Age is checked when a date of birth is known, but the profile
# does not ask for one (it is personal data CoNexus does not need to collect), so an open age rule is the student's own
# check, never a "complete your profile" prompt.
PROFILE_KINDS = KNOWN_KINDS - {"age_range"}
DISCIPLINE_VI = {
    "technology": "Công nghệ",
    "ai_data": "AI và dữ liệu",
    "engineering": "Kỹ thuật",
    "business": "Kinh doanh",
    "finance": "Tài chính",
    "marketing": "Marketing",
    "design": "Thiết kế",
    "research": "Nghiên cứu",
    "communication": "Truyền thông",
    "science": "Khoa học tự nhiên",
    "law": "Luật",
    "health": "Y dược",
    "education": "Sư phạm",
}


def _range(lo, hi, unit: str) -> str:
    if lo is not None and hi is not None:
        return f"{unit} {lo}–{hi}" if lo != hi else f"{unit} {lo}"
    if lo is not None:
        return f"{unit} từ {lo} trở lên"
    if hi is not None:
        return f"{unit} tối đa {hi}"
    return unit


def requirement(rule: dict) -> str | None:
    kind, p = rule["kind"], rule.get("params") or {}
    if kind == "student_status":
        levels = p.get("levels", ["undergraduate"])
        if levels == ["high_school"]:
            return "Học sinh trung học"
        if "high_school" in levels:
            return "Học sinh, sinh viên"
        if "graduate" in levels and "undergraduate" in levels:
            return "Sinh viên đại học và sau đại học"
        return "Sinh viên đại học, cao đẳng" if "undergraduate" in levels else "Học viên sau đại học"
    if kind == "institution_in":
        return "Sinh viên các trường: " + ", ".join(p.get("institutions", []))
    if kind == "city_in":
        return "Học tập tại " + ", ".join(c for c in p.get("cities", []) if c)
    if kind == "study_year_range":
        return "Sinh viên " + _range(p.get("min"), p.get("max"), "năm").replace("năm từ", "từ năm")
    if kind == "discipline_in":
        return "Ngành " + ", ".join(DISCIPLINE_VI.get(d, d) for d in p.get("disciplines", []))
    if kind == "age_range":
        return _range(p.get("min"), p.get("max"), "Độ tuổi")
    if kind == "other" and p.get("relation") == "alumni":
        return "Cựu sinh viên " + ", ".join(p.get("institutions", []))
    return rule.get("raw_text")


RULES_UNSTATED = RuleResult("rules_unstated", "unknown", "Nguồn chưa nêu điều kiện tham gia.", gap="source")


def source_conflict() -> RuleResult:
    return RuleResult("source_conflict", "unknown", "Các nguồn ghi khác nhau về đối tượng tham gia.", gap="conflict")


@dataclass
class EligibilityResult:
    status: str  # eligible | ineligible | unknown
    rules: list[RuleResult] = field(default_factory=list)
    rules_stated: bool = True

    @property
    def person_status(self) -> str:
        """Status for comparing people: 'unstated' when only the competition's conditions are missing."""
        return self.status if self.rules_stated else "unstated"

    @property
    def basis(self) -> str | None:
        """'verified' only when every met condition was checked against verified data; one declared fact is enough
        to make the whole verdict rest on what the person declared."""
        met = [r for r in self.rules if r.status == "met"]
        if not met:
            return None
        return "verified" if all(r.basis == "verified" for r in met) else "declared"

    def as_json(self) -> dict:
        return {
            "status": self.status,
            "rules_stated": self.rules_stated,
            "basis": self.basis,
            "rules": [r.__dict__ for r in self.rules],
        }


def _overall(results: list[RuleResult]) -> str:
    if any(r.status == "not_met" for r in results):
        return "ineligible"
    if any(r.status == "unknown" for r in results):
        return "unknown"
    return "eligible"


def _with_groups(results: list[RuleResult]) -> tuple[str, list[RuleResult]]:
    """Combine common rules (AND) with alternative groups (OR); return the verdict and the rules worth showing:
    when one group is satisfied, only that group's rules; otherwise every group, so the person sees each way in."""
    common = [r for r in results if r.group is None]
    groups: dict[str, list[RuleResult]] = {}
    for r in results:
        if r.group is not None:
            groups.setdefault(r.group, []).append(r)
    if not groups:
        return _overall(results), results
    verdicts = {g: _overall(rs) for g, rs in groups.items()}
    if any(v == "eligible" for v in verdicts.values()):
        chosen = next(g for g, v in verdicts.items() if v == "eligible")
        alt, shown = "eligible", groups[chosen]
    elif all(v == "ineligible" for v in verdicts.values()):
        alt, shown = "ineligible", [r for rs in groups.values() for r in rs]
    else:
        # Failed alternatives are not the person's problem while another one is still open.
        alt = "unknown"
        shown = [r for g, rs in groups.items() if verdicts[g] != "ineligible" for r in rs]
    status = _overall(
        [
            *common,
            RuleResult("group", "not_met" if alt == "ineligible" else "unknown" if alt == "unknown" else "met", ""),
        ]
    )
    return status, [*common, *shown]


def decided_per_person(rule: dict) -> bool:
    """Conditions on the person (including exclusions); team-level conditions are about the team being formed."""
    p = rule.get("params") or {}
    return rule["kind"] not in TEAM_LEVEL_KINDS and p.get("scope") != "team"


def _invert(res: RuleResult) -> RuleResult:
    """An exclusion holds for the person when the underlying condition does not."""
    if res.status == "met":
        return RuleResult(res.kind, "not_met", "Bạn thuộc trường hợp không được tham gia.", None, res.raw_text)
    if res.status == "not_met":
        return RuleResult(res.kind, "met", "Bạn không thuộc trường hợp bị loại trừ.", res.basis, res.raw_text)
    return res


def _norm_city(c: str | None) -> str | None:
    if not c:
        return None
    f = fold(c)
    if any(x in f for x in ("hcm", "ho chi minh", "sai gon")):
        return "TP.HCM"
    return c


def check_person(
    rules: list[dict], p: PersonFacts, *, today: date | None = None, disputed: bool = False
) -> EligibilityResult:
    """`disputed`: the sources disagree about who may enter (see `eligibility_disputed`)."""
    out: list[RuleResult] = []
    today = today or date.today()
    rules = [r for r in rules if decided_per_person(r)]
    if not rules:
        return EligibilityResult("unknown", [RULES_UNSTATED], rules_stated=False)
    for r in rules:
        if (r.get("params") or {}).get("exclusion") and r["kind"] not in KNOWN_KINDS:
            out.append(
                RuleResult(
                    r["kind"], "unknown", "Cần tự xác nhận bạn không thuộc trường hợp này.", None, r.get("raw_text")
                )
            )
            continue
        kind, params, raw = r["kind"], r.get("params") or {}, r.get("raw_text")
        if kind == "student_status":
            levels = params.get("levels", ["undergraduate"])
            if p.student_verified:
                out.append(RuleResult(kind, "met", "Đã xác minh tư cách sinh viên.", "verified", raw))
            elif p.institution_id or p.institution_name:
                out.append(RuleResult(kind, "met", "Bạn tự khai báo đang là sinh viên.", "declared", raw))
            else:
                out.append(RuleResult(kind, "unknown", "Chưa có thông tin trường đang theo học.", None, raw))
            if "undergraduate" not in levels and out[-1].status == "met":
                # Only for school pupils or postgraduates: a declared student is not "met" until the study year says
                # which; a missing fact keeps the verdict open, it never makes the person eligible.
                if p.study_year and p.study_year <= 6:
                    out[-1] = RuleResult(kind, "not_met", "Cuộc thi không dành cho sinh viên đại học.", None, raw)
                elif p.study_year is None:
                    out[-1] = RuleResult(
                        kind, "unknown", "Chưa khai báo năm học để biết bạn thuộc đối tượng nào.", None, raw
                    )
        elif kind == "institution_in":
            allowed = [fold(x) for x in params.get("institutions", [])]
            if not p.institution_name:
                out.append(RuleResult(kind, "unknown", "Chưa khai báo trường.", None, raw))
            elif fold(p.institution_name) in allowed:
                out.append(
                    RuleResult(
                        kind,
                        "met",
                        "Trường của bạn nằm trong danh sách được tham gia.",
                        "verified" if p.student_verified else "declared",
                        raw,
                    )
                )
            else:
                out.append(RuleResult(kind, "not_met", "Chỉ dành cho sinh viên một số trường cụ thể.", None, raw))
        elif kind == "city_in":
            cities = {_norm_city(c) for c in params.get("cities", [])}
            mine = _norm_city(p.institution_city) or _norm_city(p.city)
            if mine is None:
                out.append(RuleResult(kind, "unknown", "Chưa rõ bạn học tập ở tỉnh/thành nào.", None, raw))
            elif mine in cities:
                out.append(RuleResult(kind, "met", f"Bạn học tập tại {mine}.", "declared", raw))
            else:
                out.append(
                    RuleResult(
                        kind,
                        "not_met",
                        f"Chỉ dành cho sinh viên tại {', '.join(sorted(c for c in cities if c))}.",
                        None,
                        raw,
                    )
                )
        elif kind == "study_year_range":
            lo, hi = params.get("min"), params.get("max")
            if p.study_year is None:
                out.append(
                    RuleResult(
                        kind, "unknown", f"Yêu cầu sinh viên năm {lo}–{hi}; bạn chưa khai báo năm học.", None, raw
                    )
                )
            elif (lo is None or p.study_year >= lo) and (hi is None or p.study_year <= hi):
                out.append(RuleResult(kind, "met", f"Sinh viên năm {p.study_year}.", "declared", raw))
            else:
                out.append(RuleResult(kind, "not_met", f"Yêu cầu sinh viên năm {lo}–{hi}.", None, raw))
        elif kind == "discipline_in":
            allowed = set(params.get("disciplines", []))
            if not p.disciplines:
                out.append(RuleResult(kind, "unknown", "Chưa khai báo lĩnh vực học tập.", None, raw))
            elif allowed & set(p.disciplines):
                out.append(RuleResult(kind, "met", "Lĩnh vực học tập phù hợp.", "declared", raw))
            else:
                out.append(RuleResult(kind, "not_met", "Lĩnh vực học tập không thuộc nhóm được tham gia.", None, raw))
        elif kind == "age_range":
            lo, hi = params.get("min"), params.get("max")
            if p.date_of_birth is None:
                span = f"{lo}–{hi} tuổi" if lo and hi else f"từ {lo} tuổi" if lo else f"đến {hi} tuổi"
                out.append(RuleResult(kind, "unknown", f"Giới hạn độ tuổi {span}; cần tự đối chiếu.", None, raw))
            else:
                age = (
                    today.year
                    - p.date_of_birth.year
                    - ((today.month, today.day) < (p.date_of_birth.month, p.date_of_birth.day))
                )
                ok = (lo is None or age >= lo) and (hi is None or age <= hi)
                out.append(RuleResult(kind, "met" if ok else "not_met", f"Độ tuổi {age}.", "declared", raw))
        else:
            out.append(RuleResult(kind, "unknown", "Điều kiện cần tự kiểm tra trong thể lệ.", None, raw))
    for i, r in enumerate(rules):
        params = r.get("params") or {}
        if params.get("exclusion"):
            out[i] = _invert(out[i])
            out[i].exclusion = True
        res = out[i]
        res.requirement = requirement(r)
        # Exclusions apply to everyone, whichever group they enter through.
        res.group = None if res.exclusion else params.get("group")
        res.group_label = None if res.exclusion else params.get("group_label")
        if res.status == "unknown":
            res.gap = "profile" if r["kind"] in PROFILE_KINDS else "organizer"
    status, shown = _with_groups(out)
    if disputed and status != "unknown":
        return EligibilityResult("unknown", [source_conflict(), *shown])
    if disputed:
        shown = [source_conflict(), *shown]
    return EligibilityResult(status, shown)


def check_team(
    rules: list[dict],
    members: list[PersonFacts],
    *,
    team_min: int | None,
    team_max: int | None,
    cross_university: str,
    solo_allowed: bool = False,
    planned_size: int | None = None,
    disputed: bool = False,
) -> EligibilityResult:
    """Team-level constraints plus each member's individual result. When the sources disagree about who may enter,
    that is said once instead of judging each member on conditions that may be wrong."""
    out: list[RuleResult] = []
    size = planned_size if planned_size is not None else len(members)
    limits = (
        f"{team_min}–{team_max} người"
        if team_min is not None and team_max is not None and team_min != team_max
        else f"{team_min} người"
        if team_min is not None and team_min == team_max
        else f"tối đa {team_max} người"
        if team_max is not None
        else f"tối thiểu {team_min} người"
        if team_min is not None
        else None
    )
    # Team conditions written only in words ("Lập đội 3 người"): not evaluated, but they mean the source did say
    # something about the team, so "not stated" would be wrong.
    worded = [r.get("raw_text") for r in rules if (r.get("params") or {}).get("scope") == "team" and r.get("raw_text")]
    if solo_allowed and limits:
        limits = f"cá nhân hoặc đội {limits}"
    if team_max is not None and size > team_max:
        out.append(
            RuleResult("team_size", "not_met", f"Đội có {size} người, vượt giới hạn {team_max}.", requirement=limits)
        )
    elif solo_allowed and size == 1 and team_min is not None and team_min > 1:
        out.append(
            RuleResult(
                "team_size",
                "met",
                f"Thể lệ cho phép thi cá nhân; nếu thi theo đội cần thêm {team_min - 1} người.",
                requirement=limits,
            )
        )
    elif team_min is not None and size < team_min:
        # Not a failure: a forming team can still recruit. Said as what is missing, not as missing information.
        out.append(
            RuleResult(
                "team_size",
                "unknown",
                f"Cần thêm {team_min - size} người (đội có {size}, thể lệ: {limits}).",
                requirement=limits,
                gap="team",
            )
        )
    elif team_min is None and team_max is None:
        if worded:
            out.append(
                RuleResult(
                    "team_size",
                    "unknown",
                    f"Thể lệ ghi: “{worded[0]}”. Hãy tự đối chiếu với quy mô đội.",
                    raw_text=worded[0],
                    gap="organizer",
                )
            )
        else:
            out.append(RuleResult("team_size", "unknown", "Thể lệ chưa nêu rõ quy mô đội.", gap="source"))
    else:
        out.append(RuleResult("team_size", "met", f"Đội có {size} người, trong giới hạn {limits}.", requirement=limits))
    if cross_university == "same_institution_only":
        insts = {m.institution_id for m in members}
        if None in insts:
            out.append(RuleResult("cross_university", "unknown", "Có thành viên chưa khai báo trường."))
        elif len(insts) > 1:
            out.append(RuleResult("cross_university", "not_met", "Thể lệ yêu cầu thành viên cùng một trường."))
        else:
            out.append(RuleResult("cross_university", "met", "Các thành viên cùng trường."))
    elif cross_university == "unknown" and len({m.institution_id for m in members if m.institution_id}) > 1:
        out.append(RuleResult("cross_university", "unknown", "Đội liên trường; thể lệ chưa nêu rõ có cho phép."))
    stated = any(decided_per_person(r) for r in rules)
    if not stated:
        out.append(RULES_UNSTATED)
    elif disputed:
        out.append(source_conflict())
    # Each member's own result, counted rather than listed one line per person: who it is stays with that person
    # (their own page shows it to them), and identical lines would only repeat.
    verdicts = [check_person(rules, m).status for m in members] if stated and not disputed else []
    failed, open_ = verdicts.count("ineligible"), verdicts.count("unknown")
    if failed:
        out.append(RuleResult("member", "not_met", f"{failed} thành viên không đáp ứng điều kiện tham gia."))
    if open_:
        out.append(RuleResult("member", "unknown", f"{open_} thành viên chưa đủ thông tin để kết luận."))
    if verdicts and not failed and not open_:
        out.append(RuleResult("member", "met", "Mọi thành viên đáp ứng điều kiện tham gia."))
    return EligibilityResult(_overall(out), out, rules_stated=stated)
