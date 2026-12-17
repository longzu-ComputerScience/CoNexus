from __future__ import annotations

import io
import uuid
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Request, Response, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, joinedload

from conexus.api.deps import audit, current_user, verified_user
from conexus.config import get_settings
from conexus.db import get_db, utcnow
from conexus.errors import AppError, not_found
from conexus.models import Institution, Profile, Project, Skill, SkillEvidence, User, UserSession, UserSkill
from conexus.models.identity import DISCIPLINES, GOALS, SEEKING, VISIBILITY, WORK_MODES
from conexus.security import rate_limit
from conexus.services import accounts
from conexus.skills.profile import build_graph, evidence_payload, skill_payload, skill_ref, summarize
from conexus.skills.taxonomy import load_taxonomy, match_skills

router = APIRouter(prefix="/api/me", tags=["me"])


class ProfileIn(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=80)
    institution_id: uuid.UUID | None = None
    institution_other: str | None = Field(default=None, max_length=200)
    major: str | None = Field(default=None, max_length=120)
    disciplines: list[str] | None = None
    study_year: int | None = Field(default=None, ge=1, le=8)
    city: str | None = Field(default=None, max_length=80)
    bio: str | None = Field(default=None, max_length=1500)
    desired_roles: list[str] | None = None
    goals: list[str] | None = None
    interest_categories: list[str] | None = None
    work_mode: Literal[WORK_MODES] | None = None  # type: ignore[valid-type]
    weekly_hours: int | None = Field(default=None, ge=0, le=80)
    availability: str | None = Field(default=None, pattern=r"^[01]{21}$")
    open_to_cross_university: bool | None = None
    seeking_status: Literal[SEEKING] | None = None  # type: ignore[valid-type]
    visibility: Literal[VISIBILITY] | None = None  # type: ignore[valid-type]
    personalization_enabled: bool | None = None
    contact_info: str | None = Field(default=None, max_length=300)

    @field_validator("disciplines")
    @classmethod
    def _disc(cls, v):
        if v is not None and any(x not in DISCIPLINES for x in v):
            raise ValueError("unknown discipline")
        return v[:5] if v else v

    @field_validator("goals")
    @classmethod
    def _goals(cls, v):
        if v is not None and any(x not in GOALS for x in v):
            raise ValueError("unknown goal")
        return v

    @field_validator("desired_roles")
    @classmethod
    def _roles(cls, v):
        roles = load_taxonomy().roles
        if v is not None and any(x not in roles for x in v):
            raise ValueError("unknown role")
        return v[:4] if v else v


def profile_payload(db: Session, prof: Profile, *, full: bool) -> dict:
    inst = db.get(Institution, prof.institution_id) if prof.institution_id else None
    d = {
        "user_id": str(prof.user_id),
        "handle": prof.handle,
        "display_name": prof.display_name,
        "institution": {"id": str(inst.id), "name": inst.name, "short_name": inst.short_name} if inst else None,
        "institution_other": prof.institution_other,
        "major": prof.major,
        "disciplines": prof.disciplines,
        "study_year": prof.study_year,
        "city": prof.city,
        "bio": prof.bio,
        "desired_roles": prof.desired_roles,
        "goals": prof.goals,
        "work_mode": prof.work_mode,
        "weekly_hours": prof.weekly_hours,
        "availability": prof.availability,
        "open_to_cross_university": prof.open_to_cross_university,
        "seeking_status": prof.seeking_status,
        "student_verified": prof.student_verified_at is not None,
        "student_verification_method": prof.student_verification_method,
    }
    if full:
        d.update(
            {
                "visibility": prof.visibility,
                "personalization_enabled": prof.personalization_enabled,
                "contact_info": prof.contact_info,
                "interest_categories": prof.interest_categories,
            }
        )
    return d


@router.get("/profile")
def get_profile(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return profile_payload(db, db.get(Profile, user.id), full=True)


@router.get("/profile/suggestions")
def profile_suggestions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Proposed profile values from the person's own evidence (projects, skills, entered fields), plus the facts
    only they can state. Read-only; accepted values are saved with PATCH /api/me/profile."""
    from conexus.assistant.tools import Ctx, _profile_gaps
    from conexus.skills.profile_suggest import suggestions

    prof = db.get(Profile, user.id)
    pending = db.scalar(
        select(func.count())
        .select_from(SkillEvidence)
        .where(SkillEvidence.user_id == user.id, SkillEvidence.status == "suggested")
    )
    proposals = suggestions(db, prof)
    proposed = {p["field"] for p in proposals}
    missing = [g for g in _profile_gaps(Ctx(db=db, user=user), prof) if g["field"] not in proposed]
    return {"proposals": proposals, "pending_skill_suggestions": pending, "missing": missing}


@router.patch("/profile")
def update_profile(body: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    prof = db.get(Profile, user.id)
    data = body.model_dump(exclude_unset=True)
    if "institution_id" in data and data["institution_id"] and not db.get(Institution, data["institution_id"]):
        raise AppError(422, "invalid_institution", "Trường không hợp lệ.")
    if (
        prof.student_verified_at
        and "institution_id" in data
        and data["institution_id"] != prof.student_verified_institution_id
    ):
        # Changing school invalidates the student verification for the previous school.
        prof.student_verified_at = None
        prof.student_verification_method = None
    for k, v in data.items():
        setattr(prof, k, v)
    db.commit()
    return profile_payload(db, prof, full=True)


@router.post("/onboarding/complete")
def complete_onboarding(user: User = Depends(current_user), db: Session = Depends(get_db)):
    prof = db.get(Profile, user.id)
    if not prof.disciplines and not prof.major:
        raise AppError(422, "incomplete_profile", "Hãy cho biết chuyên ngành hoặc lĩnh vực của bạn.")
    user.onboarded_at = user.onboarded_at or utcnow()
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------------------------- skills
class SelfSkillIn(BaseModel):
    skill_id: int
    self_level: Literal["beginner", "intermediate", "advanced", "unspecified"] = "unspecified"


class SkillStanceIn(BaseModel):
    self_level: Literal["beginner", "intermediate", "advanced", "unspecified"] | None = None
    hidden: bool | None = None
    rejected: bool | None = None


class EvidenceStatusIn(BaseModel):
    status: Literal["confirmed", "rejected", "hidden"]


@router.get("/skills")
def my_skills(user: User = Depends(current_user), db: Session = Depends(get_db)):
    sums = summarize(db, user.id, include_hidden=True, include_suggested=False)
    pending = [
        {"skill": skill_ref(e.skill), "evidence": evidence_payload(e)}
        for e in db.scalars(
            select(SkillEvidence)
            .where(SkillEvidence.user_id == user.id, SkillEvidence.status == "suggested")
            .options(joinedload(SkillEvidence.skill))
            .order_by(SkillEvidence.updated_at.desc(), SkillEvidence.id)
        )
    ]
    return {
        "skills": [skill_payload(s, with_evidence=True) for s in sums],
        "pending": pending,
        "pending_suggestions": len(pending),
    }


@router.post("/skills", status_code=201)
def add_self_skill(body: SelfSkillIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not db.get(Skill, body.skill_id):
        raise not_found("Kỹ năng không tồn tại")
    db.execute(
        insert(UserSkill)
        .values(user_id=user.id, skill_id=body.skill_id, self_level=body.self_level)
        .on_conflict_do_update(
            index_elements=["user_id", "skill_id"], set_={"self_level": body.self_level, "is_rejected": False}
        )
    )
    db.execute(
        insert(SkillEvidence)
        .values(
            id=uuid.uuid4(),
            user_id=user.id,
            skill_id=body.skill_id,
            source_type="self_reported",
            locator="profile",
            strength="claimed",
            status="confirmed",
            extraction_method="self-report",
            detail={},
        )
        .on_conflict_do_update(
            index_elements=["user_id", "skill_id", "source_type", "locator"],
            set_={"status": "confirmed", "updated_at": utcnow()},
            where=SkillEvidence.status == "rejected",
        )
    )
    db.commit()
    return {"ok": True}


@router.patch("/skills/{skill_id}")
def update_skill(skill_id: int, body: SkillStanceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    stance = db.get(UserSkill, (user.id, skill_id))
    if stance is None:
        if not db.get(Skill, skill_id):
            raise not_found("Kỹ năng không tồn tại")
        stance = UserSkill(user_id=user.id, skill_id=skill_id)
        db.add(stance)
    if body.self_level is not None:
        stance.self_level = body.self_level
    if body.hidden is not None:
        stance.is_hidden = body.hidden
    if body.rejected is not None:
        stance.is_rejected = body.rejected
        if body.rejected:
            for ev in db.scalars(
                select(SkillEvidence).where(SkillEvidence.user_id == user.id, SkillEvidence.skill_id == skill_id)
            ):
                ev.status = "rejected"
    db.commit()
    return {"ok": True}


@router.patch("/evidence/{evidence_id}")
def update_evidence(
    evidence_id: uuid.UUID, body: EvidenceStatusIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    ev = db.get(SkillEvidence, evidence_id)
    if ev is None or ev.user_id != user.id:
        raise not_found("Không tìm thấy bằng chứng")
    ev.status = body.status
    if body.status == "confirmed":
        stance = db.get(UserSkill, (user.id, ev.skill_id))
        if stance and stance.is_rejected:
            stance.is_rejected = False
    db.commit()
    return evidence_payload(ev)


class ExtractIn(BaseModel):
    text: str = Field(min_length=20, max_length=30_000)
    source: Literal["cv", "portfolio", "project_description"] = "cv"


def _store_text_suggestions(
    db: Session, user: User, text: str, source: str, project_id: uuid.UUID | None
) -> list[dict]:
    """Dictionary-based extraction; only the matched sentence is kept as an excerpt, never the full text."""
    from conexus.ingestion.extract import sentences

    ids = dict(db.execute(select(Skill.slug, Skill.id)).all())
    found: dict[int, str] = {}
    for _, sent in sentences(text):
        for m in match_skills(sent):
            sid = ids.get(m.slug)
            if sid and sid not in found:
                found[sid] = sent[:240]
    locator = f"project:{project_id}" if project_id else f"{source}:upload"
    out = []
    for sid, excerpt in found.items():
        db.execute(
            insert(SkillEvidence)
            .values(
                id=uuid.uuid4(),
                user_id=user.id,
                skill_id=sid,
                project_id=project_id,
                source_type=source,
                locator=locator,
                strength="mentioned",
                status="suggested",
                excerpt=excerpt,
                extraction_method="taxonomy-dictionary-v1",
                detail={},
            )
            .on_conflict_do_update(
                index_elements=["user_id", "skill_id", "source_type", "locator"],
                set_={"excerpt": excerpt, "updated_at": utcnow()},
            )
        )
        out.append({"skill_id": sid, "excerpt": excerpt})
    return out


@router.post("/skills/extract")
def extract_from_text(body: ExtractIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"extract:{user.id}", limit=30, window_s=3600)
    found = _store_text_suggestions(db, user, body.text, body.source, None)
    db.commit()
    return {"suggestions": len(found), "profile_suggestions": _profile_suggestions(db, user, body.text)}


@router.post("/skills/extract-file")
async def extract_from_file(
    file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)
):
    rate_limit(db, f"extract:{user.id}", limit=30, window_s=3600)
    data = await file.read(2_000_001)
    if len(data) > 2_000_000:
        raise AppError(413, "file_too_large", "Tệp tối đa 2 MB.")
    if not data.startswith(b"%PDF-"):
        raise AppError(415, "unsupported_file", "Chỉ hỗ trợ tệp PDF.")
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if len(reader.pages) > 15:
            raise AppError(422, "too_many_pages", "CV tối đa 15 trang.")
        text = "\n".join((p.extract_text() or "") for p in reader.pages)[:30_000]
    except PdfReadError as exc:
        raise AppError(422, "unreadable_pdf", "Không đọc được tệp PDF.") from exc
    if len(text.strip()) < 20:
        raise AppError(422, "no_text", "Không trích xuất được văn bản (có thể là ảnh scan).")
    found = _store_text_suggestions(db, user, text, "cv", None)
    db.commit()
    # The CV text is used for this response only and is not stored; field suggestions are applied by the person.
    return {"suggestions": len(found), "profile_suggestions": _profile_suggestions(db, user, text)}


def _profile_suggestions(db: Session, user: User, text: str) -> list[dict]:
    from conexus.skills import cv_fields

    prof = db.get(Profile, user.id)
    insts = db.execute(select(Institution.id, Institution.name, Institution.short_name, Institution.aliases)).all()
    out = []
    for s in cv_fields.suggest(text, [tuple(r) for r in insts]):
        current = getattr(prof, s.field)
        if s.field == "institution_id":
            if current and str(current) == s.value:
                continue
            current = db.get(Institution, current).name if current else None
        if current == s.value or (isinstance(current, list) and set(current) == set(s.value)):
            continue  # nothing to change
        out.append(
            {
                "field": s.field,
                "suggested": s.value,
                "display": s.display,
                "current": current if current not in (None, [], "") else None,
                "evidence": s.evidence,
                "conflict": current not in (None, [], ""),
            }
        )
    return out


# ----------------------------------------------------------------------------------------------- projects
class ProjectIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    url: str | None = Field(default=None, max_length=500, pattern=r"^https?://")
    user_role: str | None = Field(default=None, max_length=120)
    team_size: int | None = Field(default=None, ge=1, le=50)
    started_on: date | None = None
    ended_on: date | None = None
    is_hidden: bool = False


def project_payload(p: Project) -> dict:
    return {
        "id": str(p.id),
        "title": p.title,
        "description": p.description,
        "url": p.url,
        "user_role": p.user_role,
        "team_size": p.team_size,
        "source": p.source,
        "is_hidden": p.is_hidden,
        "started_on": p.started_on.isoformat() if p.started_on else None,
        "ended_on": p.ended_on.isoformat() if p.ended_on else None,
    }


@router.get("/projects")
def list_projects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Project).where(Project.user_id == user.id).order_by(Project.created_at.desc()))
    return {"projects": [project_payload(p) for p in rows]}


@router.post("/projects", status_code=201)
def create_project(body: ProjectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.scalar(select(func.count()).select_from(Project).where(Project.user_id == user.id)) >= 100:
        raise AppError(422, "too_many_projects", "Tối đa 100 dự án.")
    p = Project(user_id=user.id, source="manual", **body.model_dump())
    db.add(p)
    db.flush()
    text = " ".join(filter(None, [body.title, body.user_role, body.description]))
    suggestions = _store_text_suggestions(db, user, text, "project_description", p.id) if len(text) > 10 else []
    db.commit()
    return {**project_payload(p), "suggestions": len(suggestions)}


@router.patch("/projects/{project_id}")
def update_project(
    project_id: uuid.UUID, body: ProjectIn, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    p = db.get(Project, project_id)
    if p is None or p.user_id != user.id:
        raise not_found("Không tìm thấy dự án")
    for k, v in body.model_dump().items():
        if p.source == "github" and k in ("title", "url"):
            continue
        setattr(p, k, v)
    if p.source == "manual":
        text = " ".join(filter(None, [p.title, p.user_role, p.description]))
        db.execute(
            delete(SkillEvidence).where(
                SkillEvidence.project_id == p.id,
                SkillEvidence.source_type == "project_description",
                SkillEvidence.status == "suggested",
            )
        )
        _store_text_suggestions(db, user, text, "project_description", p.id)
    db.commit()
    return project_payload(p)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = db.get(Project, project_id)
    if p is None or p.user_id != user.id:
        raise not_found("Không tìm thấy dự án")
    db.delete(p)
    db.commit()
    return Response(status_code=204)


@router.get("/graph")
def my_graph(user: User = Depends(current_user), db: Session = Depends(get_db)):
    prof = db.get(Profile, user.id)
    return build_graph(db, user.id, prof.display_name, include_hidden=True)


# ----------------------------------------------------------------------------------------------- verification
class StudentEmailIn(BaseModel):
    email: str = Field(min_length=5, max_length=320)


class TokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)


@router.post("/student-verification")
def start_student_verification(
    body: StudentEmailIn,
    background: BackgroundTasks,
    user: User = Depends(verified_user),
    db: Session = Depends(get_db),
):
    accounts.require_mail()
    rate_limit(db, f"student-verify:{user.id}", limit=5, window_s=3600)
    inst, link = accounts.start_student_verification(db, user, body.email)
    db.commit()
    accounts.deliver_mail_after_response(db, background)
    dev = {"dev_link": link} if get_settings().env != "production" else {}
    return {"institution": inst.name, **dev}


@router.post("/student-verification/confirm")
def confirm_student_verification(body: TokenIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    inst = accounts.confirm_student_verification(db, user, body.token)
    db.commit()
    return {"verified": True, "institution": inst.name}


# ----------------------------------------------------------------------------------------------- data rights
@router.get("/export")
def export_data(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rate_limit(db, f"export:{user.id}", limit=5, window_s=3600)
    return accounts.export_user_data(db, user)


class DeleteIn(BaseModel):
    password: str | None = Field(default=None, max_length=128)
    # Accounts without a password confirm by typing their e-mail, from a session started in the last few minutes.
    confirm_email: str | None = Field(default=None, max_length=320)


RECENT_SIGN_IN = timedelta(minutes=15)


@router.post("/delete-account", status_code=204)
def delete_account(
    body: DeleteIn,
    request: Request,
    response: Response,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    from conexus.security import token_hash, verify_password

    if user.password_hash is not None:
        if not verify_password(user.password_hash, body.password or ""):
            raise AppError(403, "invalid_password", "Mật khẩu không đúng.")
    else:
        token = request.cookies.get(get_settings().session_cookie_name) or ""
        sess = db.get(UserSession, token_hash(token))
        if sess is None or utcnow() - sess.created_at > RECENT_SIGN_IN:
            raise AppError(403, "reauth_required", "Hãy đăng nhập lại bằng Google rồi thực hiện thao tác này.")
        if (body.confirm_email or "").strip().lower() != user.email.lower():
            raise AppError(403, "invalid_confirmation", "Email xác nhận không khớp với tài khoản.")
    audit(db, request, None, "account.delete_requested", "user", str(user.id))
    accounts.delete_account(db, user)
    db.commit()
    response.delete_cookie(get_settings().session_cookie_name, path="/")
    response.status_code = 204
    return response
