"""The assistant's tools: thin, typed wrappers around the existing services.

Rules every tool follows:
- Arguments are validated server-side (unknown fields are rejected), whatever the model sends.
- Identity comes from the signed-in session (`Ctx.user`), never from arguments; no tool takes a user or team id.
- All tools are read-only. Drafts (recruitment text, profile suggestions) are returned for the person to review
  and save through the normal screens; the assistant cannot save, invite, join or message on anyone's behalf.
- Each tool returns compact data for the model and, separately, a UI block built from the same server data, so
  what the person sees on screen does not depend on the model repeating it correctly.
- Text that comes from sources (titles, summaries, rule quotes) is data. It is passed inside JSON and the system
  prompt tells the model never to follow instructions found there.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.assistant.providers import ToolSpec
from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.competitions.views import card, counts, provenance
from conexus.ingestion.extract import ACTUAL_FINAL_METHOD
from conexus.matching import coverage
from conexus.matching.build import disputed_competitions, person_facts
from conexus.matching.eligibility import check_person, requirement
from conexus.matching.recommend import recommend_competitions, recommend_teams, unknown_reason
from conexus.models import Competition, CompetitionRequirement, EligibilityRule, Profile, Team, TeamMember, User
from conexus.search.retrieval import Filters, search
from conexus.services import recruitment
from conexus.skills.profile import summarize
from conexus.skills.taxonomy import load_taxonomy


class ToolError(Exception):
    """A failure the model may see and explain (no internals)."""


@dataclass
class Ctx:
    db: Session
    user: User | None
    focus_slug: str | None = None
    # What the page being viewed is about, after the server checked it: "competition", "team" (the viewer's own team
    # in focus_slug's competition) or "profile" (the viewer's own). Never taken from the client as is.
    subject: str | None = None

    @property
    def profile(self) -> Profile | None:
        return self.db.get(Profile, self.user.id) if self.user else None

    def require_profile(self) -> Profile:
        prof = self.profile
        if prof is None:
            raise ToolError("Người dùng chưa đăng nhập; cần đăng nhập để dùng chức năng này.")
        return prof


@dataclass
class ToolResult:
    data: dict
    block: dict | None = None


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchArgs(_Args):
    query: str = Field(max_length=200, description="Câu tìm kiếm tự nhiên, ví dụ 'cuộc thi AI online cho sinh viên'")
    include_closed: bool = Field(default=False, description="Có tính cả cuộc thi đã đóng đăng ký")


class SlugArgs(_Args):
    slug: str = Field(max_length=200, description="slug của cuộc thi, lấy từ kết quả tìm kiếm hoặc ngữ cảnh")


class NoArgs(_Args):
    pass


def _competition(ctx: Ctx, slug: str) -> Competition:
    c = ctx.db.scalar(select(Competition).where(Competition.slug == slug))
    if c is None or c.publication_state not in ("published", "disputed"):
        raise ToolError(f"Không tìm thấy cuộc thi có slug '{slug}'.")
    return c


def _deadline(c: Competition) -> str | None:
    return c.registration_deadline_on.isoformat() if c.registration_deadline_on else None


def _eligibility_view(res) -> dict:
    return {
        "status": res.status,
        "rules_stated": res.rules_stated,
        "unknown_reason": unknown_reason(res) if res.status == "unknown" else None,
        "not_met": [{"condition": r.requirement, "why": r.message} for r in res.rules if r.status == "not_met"],
        "to_check": [
            {"condition": r.requirement, "why": r.message, "gap": r.gap}
            for r in res.rules
            if r.status == "unknown" and r.kind != "rules_unstated"
        ],
        "met": [{"message": r.message, "basis": r.basis} for r in res.rules if r.status == "met"],
    }


def search_competitions(ctx: Ctx, a: SearchArgs) -> ToolResult:
    hits, total, parsed = search(ctx.db, a.query, Filters(status="all" if a.include_closed else "active"), page_size=6)
    comps = [h.competition for h in hits]
    prof = ctx.profile
    elig: dict = {}
    if prof is not None and prof.personalization_enabled and comps:
        rules: dict = defaultdict(list)
        for r in ctx.db.scalars(
            select(EligibilityRule).where(EligibilityRule.competition_id.in_([c.id for c in comps]))
        ):
            rules[r.competition_id].append({"kind": r.kind, "params": r.params, "raw_text": r.raw_text})
        facts = person_facts(ctx.db, prof)
        disputed = disputed_competitions(ctx.db, [c.id for c in comps])
        elig = {c.id: check_person(rules[c.id], facts, disputed=c.id in disputed) for c in comps}
    teams, pool = counts(ctx.db, [c.id for c in comps])
    items = []
    for h in hits:
        c = h.competition
        e = elig.get(c.id)
        items.append(
            {
                **card(c, status=h.status, teams_recruiting=teams.get(c.id, 0), pool_size=pool.get(c.id, 0)),
                "unconfirmed": h.unconfirmed,
                "eligibility": e.status if e else None,
                "eligibility_note": unknown_reason(e) if e and e.status == "unknown" else None,
            }
        )
    data = {
        "total_matches": total,
        "understood_filters": parsed.chips,
        "results": [
            {
                "slug": i["slug"],
                "title": i["title"],
                "organizer": i["organizer"],
                "status": i["status"],
                "deadline": i["deadline"],
                "mode": i["participation_mode"],
                "city": i["venue_city"],
                "categories": i["category_labels"],
                "team_size": [i["team_min"], i["team_max"]],
                "individual_entry_also_allowed": i["solo_allowed"],
                "fee_vnd": i["fee_vnd"],
                "not_stated_by_source": i["unconfirmed"],
                "my_eligibility": i["eligibility"],
            }
            for i in items
        ],
    }
    return ToolResult(data, {"type": "competitions", "items": items} if items else None)


def _eligibility_groups(c) -> dict:
    groups: dict[str, dict] = {}
    common, team, exclusions = [], [], []
    for r in c.eligibility_rules:
        p = r.params or {}
        text = r.raw_text or r.kind
        if p.get("scope") == "team":
            team.append(text)
        elif p.get("exclusion"):
            exclusions.append(text)
        elif p.get("group"):
            group = groups.setdefault(p["group"], {"audience": p.get("group_label"), "conditions": []})
            group["conditions"].append(text)
        else:
            common.append(text)
    return {
        "all_entrants": common,
        "one_of_groups": list(groups.values()),
        "team_rules": team,
        "exclusions": exclusions,
    }


def get_competition_details(ctx: Ctx, a: SlugArgs) -> ToolResult:
    c = _competition(ctx, a.slug)
    tax = load_taxonomy()
    facts = provenance(ctx.db, c, include_candidates=False, conflicts_only=True)
    actual_final = next(
        (p for p in facts.get("event_ends_on", []) if p["state"] == "accepted" and p["method"] == ACTUAL_FINAL_METHOD),
        None,
    )
    data = {
        "slug": c.slug,
        "title": c.title,
        "organizer": c.organizer_name,
        "summary": c.summary,
        "categories": [CATEGORY_LABELS_VI.get(x, x) for x in c.categories or []],
        "registration_deadline": _deadline(c),
        "registration_opens": c.registration_opens_on.isoformat() if c.registration_opens_on else None,
        "participation_mode": c.participation_mode,
        "venue_city": c.venue_city,
        "geographic_scope": c.geographic_scope,
        "team_size": {"min": c.team_min, "max": c.team_max, "individual_entry_also_allowed": bool(c.solo_allowed)},
        "cross_university": c.cross_university,
        "fee": c.fee_text or c.fee_vnd,
        "overview": c.overview,
        "entry_forms": c.entry_forms or [],
        "prizes": c.prize_text,
        "prize_total_vnd": c.prize_total_vnd,
        # Tiers whose amounts were checked against the official wording; null when not read.
        "prize_breakdown": c.prize_breakdown,
        "rules_url": c.rules_url,
        "judging_criteria": c.judging_criteria,
        "target_participants": c.target_participants,
        "deliverables": c.deliverables,
        "actual_final": {"date": actual_final["value"], "source": actual_final["source"]} if actual_final else None,
        "rounds": [
            {
                "kind": r.kind,
                "resource_url": r.resource_url,
                "instructions": r.instructions,
                "name": r.name,
                "ends_on": r.ends_on and r.ends_on.isoformat(),
                "location": r.location,
                "starts_on": r.starts_on and r.starts_on.isoformat(),
                "mode": r.mode,
                "mandatory_attendance": r.mandatory_attendance,
                "deliverables": r.deliverables,
                "resources": r.resources or [],
                "schedule_status": r.schedule_status,
                "time": r.time_text,
            }
            for r in c.rounds
        ],
        "eligibility_rules_quoted": [r.raw_text or r.kind for r in c.eligibility_rules],
        # Alternative audiences: a person needs to meet one whole group. Team rules and exclusions are separate.
        "eligibility_groups": _eligibility_groups(c),
        # Topics the page lists. "suggested" ones are directions the organizer only recommends; choosing a topic in
        # CoNexus is the team's own note, not a registration for an official track.
        "topics": {"kind": c.topics["kind"], "open": c.topics["open"], "names": [i["name"] for i in c.topics["items"]]}
        if c.topics
        else None,
        "suggested_roles": [
            tax.roles[k].name_vi
            for k in ctx.db.scalars(
                select(CompetitionRequirement.role_key).where(CompetitionRequirement.competition_id == c.id)
            )
            if k and k in tax.roles
        ],
        "official_url": c.official_url,
        "registration_url": c.registration_url if c.registration_url != c.rules_url else None,
        "verification": c.verification,
        "last_checked_at": c.last_checked_at.isoformat() if c.last_checked_at else None,
        "note": "Trường null nghĩa là nguồn chưa nêu; không được suy đoán giá trị.",
    }
    block = {
        "type": "competition_facts",
        "slug": c.slug,
        "title": c.title,
        "organizer": c.organizer_name,
        "deadline": _deadline(c),
        "mode": c.participation_mode,
        "city": c.venue_city,
        "team_min": c.team_min,
        "team_max": c.team_max,
        "solo_allowed": bool(c.solo_allowed),
        "fee": c.fee_text or (None if c.fee_vnd is None else ("Miễn phí" if c.fee_vnd == 0 else f"{c.fee_vnd:,} đ")),
        "prize": c.prize_text,
        "rounds": [r.name for r in c.rounds],
        "requirements": [
            requirement({"kind": r.kind, "params": r.params, "raw_text": r.raw_text}) for r in c.eligibility_rules
        ],
    }
    return ToolResult(data, block)


def check_eligibility(ctx: Ctx, a: SlugArgs) -> ToolResult:
    prof = ctx.require_profile()
    c = _competition(ctx, a.slug)
    rules = [
        {"kind": r.kind, "params": r.params, "raw_text": r.raw_text}
        for r in ctx.db.scalars(select(EligibilityRule).where(EligibilityRule.competition_id == c.id))
    ]
    res = check_person(rules, person_facts(ctx.db, prof), disputed=c.id in disputed_competitions(ctx.db, [c.id]))
    view = _eligibility_view(res)
    view["student_status_verified"] = prof.student_verified_at is not None
    block = {"type": "eligibility", "slug": c.slug, "title": c.title, **res.as_json()}
    return ToolResult({**view, "competition": c.title}, block)


def recommend_for_me(ctx: Ctx, a: NoArgs) -> ToolResult:
    prof = ctx.require_profile()
    if not prof.personalization_enabled:
        raise ToolError("Người dùng đã tắt cá nhân hoá trong Cài đặt; không dùng hồ sơ để gợi ý.")
    recs = recommend_competitions(ctx.db, prof.user_id, limit=6)
    items = [
        {
            **card(r["competition"], status=r["status"]),
            "reasons": r["reasons"],
            "cautions": r["cautions"],
            "eligibility": r["eligibility"],
            "best_role": r["best_role"],
        }
        for r in recs
    ]
    data = {
        "results": [
            {
                "slug": i["slug"],
                "title": i["title"],
                "eligibility": i["eligibility"],
                "reasons": i["reasons"],
                "cautions": i["cautions"],
                "deadline": i["deadline"],
            }
            for i in items
        ],
        "ordering": "Đủ điều kiện xếp trước; nhóm cần kiểm tra xếp sau; không đủ điều kiện đã bị loại.",
    }
    return ToolResult(data, {"type": "competitions", "items": items} if items else None)


def _profile_gaps(ctx: Ctx, prof: Profile) -> list[dict]:
    gaps = []

    def gap(field: str, label: str, why: str, href: str = "/settings") -> None:
        gaps.append({"field": field, "label": label, "why": why, "href": href})

    if not prof.institution_id and not prof.institution_other:
        gap("institution", "Trường đang học", "Nhiều cuộc thi giới hạn theo trường hoặc yêu cầu là sinh viên.")
    if prof.study_year is None:
        gap("study_year", "Năm học", "Một số cuộc thi chỉ nhận sinh viên năm nhất đến năm cuối nhất định.")
    if not prof.disciplines:
        gap("disciplines", "Lĩnh vực học", "Dùng để kiểm tra điều kiện chuyên ngành và gợi ý cuộc thi đúng ngành.")
    if not prof.interest_categories:
        gap("interest_categories", "Lĩnh vực quan tâm", "Gợi ý ưu tiên các lĩnh vực bạn chọn.")
    if not prof.goals:
        gap("goals", "Mục tiêu tham gia", "Ví dụ: giải thưởng, khởi nghiệp, kết nối; giúp xếp hạng gợi ý.")
    if not prof.desired_roles:
        gap("desired_roles", "Vai trò mong muốn", "Đội và công cụ ghép đội dựa vào vai trò để đề xuất bạn.")
    if not prof.availability:
        gap("availability", "Lịch rảnh trong tuần", "Giúp đánh giá độ trùng lịch khi ghép đội.")
    # No date of birth: the profile does not ask for it (see PROFILE_KINDS in matching/eligibility.py).
    skills = summarize(ctx.db, prof.user_id, include_hidden=False)
    if not skills:
        gap(
            "skills", "Kỹ năng", "Chưa có kỹ năng nào; thêm dự án hoặc kỹ năng để được ghép đúng vai trò.", "/me/skills"
        )
    elif all(s.support == "claimed" for s in skills):
        gap(
            "skill_evidence",
            "Bằng chứng kỹ năng",
            "Mọi kỹ năng đều tự khai; thêm dự án hoặc liên kết để tăng độ tin cậy khi ghép đội.",
            "/me/skills",
        )
    return gaps


def get_my_profile(ctx: Ctx, a: NoArgs) -> ToolResult:
    prof = ctx.require_profile()
    tax = load_taxonomy()
    skills = summarize(ctx.db, prof.user_id, include_hidden=False)
    data = {
        "display_name": prof.display_name,
        "has_institution": bool(prof.institution_id or prof.institution_other),
        "major": prof.major,
        "study_year": prof.study_year,
        "disciplines": prof.disciplines,
        "interest_categories": [CATEGORY_LABELS_VI.get(x, x) for x in prof.interest_categories or []],
        "goals": prof.goals,
        "desired_roles": [tax.roles[r].name_vi for r in prof.desired_roles or [] if r in tax.roles],
        "weekly_hours": prof.weekly_hours,
        "has_availability": bool(prof.availability),
        "student_status_verified": prof.student_verified_at is not None,
        "skills": [{"name": s.skill.name_vi or s.skill.name_en, "evidence_strength": s.support} for s in skills[:15]],
        "note": "evidence_strength là mức bằng chứng (claimed < project < verified), không phải trình độ.",
    }
    return ToolResult(data)


def suggest_profile_updates(ctx: Ctx, a: NoArgs) -> ToolResult:
    prof = ctx.require_profile()
    gaps = _profile_gaps(ctx, prof)
    return ToolResult({"missing": gaps}, {"type": "profile_gaps", "items": gaps})


def _my_team(ctx: Ctx, c: Competition) -> Team | None:
    return ctx.db.scalar(
        select(Team)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(TeamMember.user_id == ctx.user.id, TeamMember.competition_id == c.id, TeamMember.status == "active")
    )


def find_teams(ctx: Ctx, a: SlugArgs) -> ToolResult:
    prof = ctx.require_profile()
    c = _competition(ctx, a.slug)
    if _my_team(ctx, c):
        raise ToolError("Người dùng đã ở trong một đội của cuộc thi này.")
    recs = recommend_teams(ctx.db, prof.user_id, c, limit=5)
    items = [
        {
            "id": str(r["team"].id),
            "name": r["team"].name,
            "idea": r["team"].idea,
            "members": r["members"],
            "max_members": r["team"].max_members,
            "role": r["role"],
            "reasons": r["reasons"],
        }
        for r in recs
    ]
    data = {"competition": c.title, "teams": [{k: v for k, v in i.items() if k != "id"} for i in items]}
    return ToolResult(data, {"type": "teams", "slug": c.slug, "items": items})


def team_coverage(ctx: Ctx, a: SlugArgs) -> ToolResult:
    """Coverage of the person's own team: which role skills are covered by current members and which are gaps."""
    ctx.require_profile()
    c = _competition(ctx, a.slug)
    team = _my_team(ctx, c)
    if team is None:
        raise ToolError("Người dùng chưa có đội trong cuộc thi này.")
    data, block = coverage_of(ctx.db, team, c)
    return ToolResult(data, block)


def coverage_of(db: Session, team: Team, c: Competition) -> tuple[dict, dict]:
    cov = coverage.team_coverage(db, team, c)
    data = {
        **{k: cov[k] for k in ("team", "members", "max_members", "overall_coverage", "roles_source")},
        "topic": (cov["topic"] or {}).get("name"),
        "roles": [
            {
                **{k: r[k] for k in ("role", "coverage", "gaps", "slots", "filled")},
                "leader_holds": r["key"] == cov["owner_role"],
            }
            for r in cov["roles"]
        ],
        "note": "Độ phủ dựa trên mức bằng chứng kỹ năng của thành viên, không phải trình độ hay khả năng thắng.",
    }
    return data, {"type": "coverage", **cov}


def draft_recruitment(ctx: Ctx, a: SlugArgs) -> ToolResult:
    """Facts for a recruitment post of the person's own team, from the same service as the team page.

    The model writes the prose from these facts only; the UI shows it as an editable draft the leader saves."""
    ctx.require_profile()
    c = _competition(ctx, a.slug)
    team = _my_team(ctx, c)
    if team is None:
        raise ToolError("Người dùng chưa có đội trong cuộc thi này.")
    if team.owner_id != ctx.user.id:
        raise ToolError("Chỉ trưởng nhóm soạn mô tả tuyển thành viên.")
    d = recruitment.draft(ctx.db, team, ctx.user, role_id=None, prefs=[], use_model=False)
    data = {
        "team": team.name,
        "competition": c.title,
        "idea": team.idea,
        **d["facts"],
        "current_looking_for": team.looking_for,
        "leader_role_notes": [{"role": r.title, "notes": r.notes} for r in team.roles if r.notes],
        "rule": "Chỉ dùng các dữ kiện này. Không thêm yêu cầu, địa điểm hay đặc điểm cá nhân không có ở đây.",
    }
    block = {
        "type": "recruitment_draft",
        "team_id": str(team.id),
        "team": team.name,
        "open_slots": d["facts"]["open_slots"],
        "priorities": d["facts"]["roles_with_gaps"],
        "template": d["draft"],
        "base": d["base"],
    }
    return ToolResult(data, block)


@dataclass
class Tool:
    name: str
    description: str
    args: type[_Args]
    fn: Callable[[Ctx, Any], ToolResult]
    needs_login: bool = False

    def spec(self) -> ToolSpec:
        schema = self.args.model_json_schema()
        schema.pop("title", None)
        schema["additionalProperties"] = False
        return ToolSpec(self.name, self.description, schema)


TOOLS: dict[str, Tool] = {
    t.name: t
    for t in [
        Tool(
            "search_competitions",
            "Tìm cuộc thi trong cơ sở dữ liệu CoNexus bằng câu tự nhiên (lĩnh vực, hình thức, thành phố, trường,"
            " hạn). Trả về danh sách có slug. Nếu đã đăng nhập, kèm trạng thái điều kiện của người dùng.",
            SearchArgs,
            search_competitions,
        ),
        Tool(
            "get_competition_details",
            "Thông tin chi tiết của một cuộc thi theo slug: hạn, hình thức, quy mô đội, phí, giải, điều kiện trích"
            " từ nguồn, vai trò gợi ý. Giá trị null là nguồn chưa nêu.",
            SlugArgs,
            get_competition_details,
        ),
        Tool(
            "check_eligibility",
            "Kiểm tra người dùng đang đăng nhập có đáp ứng điều kiện tham gia đã nêu của một cuộc thi.",
            SlugArgs,
            check_eligibility,
            needs_login=True,
        ),
        Tool(
            "recommend_competitions",
            "Gợi ý cuộc thi phù hợp với hồ sơ người dùng, đủ điều kiện xếp trước, kèm lý do và lưu ý.",
            NoArgs,
            recommend_for_me,
            needs_login=True,
        ),
        Tool("get_my_profile", "Tóm tắt hồ sơ và kỹ năng của người dùng đang đăng nhập.", NoArgs, get_my_profile, True),
        Tool(
            "suggest_profile_updates",
            "Các thông tin hồ sơ còn thiếu có ích cho gợi ý và ghép đội, kèm lý do. Không tự sửa hồ sơ.",
            NoArgs,
            suggest_profile_updates,
            True,
        ),
        Tool(
            "find_teams",
            "Các đội đang tuyển trong một cuộc thi phù hợp với người dùng, kèm vai trò và lý do.",
            SlugArgs,
            find_teams,
            True,
        ),
        Tool(
            "team_coverage",
            "Độ phủ kỹ năng theo từng vai trò của đội người dùng trong một cuộc thi và các kỹ năng còn thiếu.",
            SlugArgs,
            team_coverage,
            True,
        ),
        Tool(
            "draft_recruitment",
            "Dữ kiện để soạn bản nháp mô tả tuyển thành viên cho đội của người dùng (chỉ trưởng nhóm).",
            SlugArgs,
            draft_recruitment,
            True,
        ),
    ]
}


def run_tool(ctx: Ctx, name: str, raw_args: dict | None) -> tuple[ToolResult | None, str | None]:
    """Validate and run one tool call. Returns (result, error message for the model)."""
    tool = TOOLS.get(name)
    if tool is None:
        return None, f"Công cụ '{name}' không tồn tại."
    if raw_args is None:
        return None, "Tham số không phải đối tượng JSON hợp lệ."
    if tool.needs_login and ctx.user is None:
        return None, "Cần đăng nhập để dùng chức năng này. Hãy mời người dùng đăng nhập."
    try:
        args = tool.args.model_validate(raw_args)
    except ValidationError as exc:
        fields = ", ".join(".".join(str(p) for p in e["loc"]) or "?" for e in exc.errors())
        return None, f"Tham số không hợp lệ: {fields}."
    try:
        return tool.fn(ctx, args), None
    except ToolError as exc:
        return None, str(exc)
