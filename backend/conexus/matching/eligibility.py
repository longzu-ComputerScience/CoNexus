"""Deterministic, explainable eligibility checks (individual and team level).

Result per rule: met / not_met / unknown, with the basis of a "met" (declared vs verified data).
Overall: any not_met -> ineligible; else any unknown -> unknown; else eligible.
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


@dataclass
class EligibilityResult:
    status: str  # eligible | ineligible | unknown
    rules: list[RuleResult] = field(default_factory=list)

    def as_json(self) -> dict:
        return {"status": self.status, "rules": [r.__dict__ for r in self.rules]}


def _overall(results: list[RuleResult]) -> str:
    if any(r.status == "not_met" for r in results):
        return "ineligible"
    if any(r.status == "unknown" for r in results):
        return "unknown"
    return "eligible"


def _norm_city(c: str | None) -> str | None:
    if not c:
        return None
    f = fold(c)
    if any(x in f for x in ("hcm", "ho chi minh", "sai gon")):
        return "TP.HCM"
    return c


def check_person(rules: list[dict], p: PersonFacts, *, today: date | None = None) -> EligibilityResult:
    out: list[RuleResult] = []
    today = today or date.today()
    for r in rules:
        kind, params, raw = r["kind"], r.get("params") or {}, r.get("raw_text")
        if kind == "student_status":
            levels = params.get("levels", ["undergraduate"])
            if p.student_verified:
                out.append(RuleResult(kind, "met", "Đã xác minh tư cách sinh viên.", "verified", raw))
            elif p.institution_id or p.institution_name:
                out.append(RuleResult(kind, "met", "Bạn tự khai báo đang là sinh viên.", "declared", raw))
            else:
                out.append(RuleResult(kind, "unknown", "Chưa có thông tin trường đang theo học.", None, raw))
            if "undergraduate" not in levels and p.study_year and p.study_year <= 6:
                out[-1] = RuleResult(kind, "not_met", "Cuộc thi không dành cho sinh viên đại học.", None, raw)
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
                out.append(
                    RuleResult(kind, "unknown", f"Giới hạn độ tuổi {lo or ''}–{hi or ''}; cần tự kiểm tra.", None, raw)
                )
            else:
                age = (
                    today.year
                    - p.date_of_birth.year
                    - ((today.month, today.day) < (p.date_of_birth.month, p.date_of_birth.day))
                )
                ok = (lo is None or age >= lo) and (hi is None or age <= hi)
                out.append(RuleResult(kind, "met" if ok else "not_met", f"Độ tuổi {age}.", "declared", raw))
        elif kind in ("team_size", "cross_university"):
            continue  # team-level
        else:
            out.append(RuleResult(kind, "unknown", "Điều kiện cần tự kiểm tra trong thể lệ.", None, raw))
    return EligibilityResult(_overall(out), out)


def check_team(
    rules: list[dict],
    members: list[PersonFacts],
    *,
    team_min: int | None,
    team_max: int | None,
    cross_university: str,
    planned_size: int | None = None,
) -> EligibilityResult:
    """Team-level constraints plus each member's individual result."""
    out: list[RuleResult] = []
    size = planned_size if planned_size is not None else len(members)
    if team_max is not None and size > team_max:
        out.append(RuleResult("team_size", "not_met", f"Đội có {size} người, vượt giới hạn {team_max}."))
    elif team_min is not None and size < team_min:
        out.append(RuleResult("team_size", "unknown", f"Cần tối thiểu {team_min} người; đội hiện có {size}."))
    elif team_min is None and team_max is None:
        out.append(RuleResult("team_size", "unknown", "Thể lệ chưa nêu rõ quy mô đội."))
    else:
        out.append(RuleResult("team_size", "met", f"Quy mô {size} người nằm trong giới hạn."))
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
    for m in members:
        res = check_person(rules, m)
        if res.status != "eligible":
            worst = "not_met" if res.status == "ineligible" else "unknown"
            out.append(
                RuleResult(
                    "member", worst, f"Một thành viên có điều kiện {'không đạt' if worst == 'not_met' else 'chưa rõ'}."
                )
            )
    return EligibilityResult(_overall(out), out)
