"""Development and end-to-end fixtures: fictional students (all on the reserved example.com domain (RFC 2606)).

These accounts exist only to exercise the product locally and in tests; they are never created in production and
must not be presented as real users. Competitions are NOT fabricated here; fixtures attach to ingested ones.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.competitions.status import ACTIVE_STATUSES, status_sql
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import Competition, CompetitionInterest, Institution, Profile, Project, Skill, User, UserSkill
from conexus.models.skills import SkillEvidence
from conexus.services import accounts

DEV_PASSWORD = "conexus-dev-2026"  # noqa: S105 - fixture accounts only; load() refuses to run in production

STUDENTS = [
    {
        "key": "minhanh",
        "name": "Nguyễn Minh Anh",
        "inst": "UIT",
        "major": "Khoa học máy tính",
        "year": 3,
        "disciplines": ["technology", "ai_data"],
        "roles": ["ml_engineer"],
        "goals": ["awards", "portfolio"],
        "mode": "hybrid",
        "hours": 12,
        "avail": "001001001001001011011",
        "skills": [
            ("python", "advanced"),
            ("machine-learning", "intermediate"),
            ("pytorch", "intermediate"),
            ("fastapi", "beginner"),
        ],
        "project": (
            "Phân loại rác bằng thị giác máy tính",
            "Huấn luyện mô hình PyTorch nhận diện 6 loại rác từ ảnh, tiền xử lý bằng OpenCV và triển khai API bằng FastAPI.",  # noqa: E501
            "Phụ trách mô hình học máy",
        ),
    },
    {
        "key": "thaovy",
        "name": "Trần Thảo Vy",
        "inst": "UEH",
        "major": "Marketing",
        "year": 2,
        "disciplines": ["marketing", "business"],
        "roles": ["marketer", "content_creator"],
        "goals": ["networking", "awards"],
        "mode": "any",
        "hours": 10,
        "avail": "001001001001001111111",
        "skills": [
            ("market-research", "intermediate"),
            ("consumer-insight", "intermediate"),
            ("content-marketing", "advanced"),
            ("canva", "advanced"),
        ],
        "project": (
            "Chiến dịch truyền thông Ngày hội CLB",
            "Lên kế hoạch nội dung, khảo sát khách hàng 300 sinh viên để rút ra insight và quản lý fanpage của CLB.",
            "Trưởng ban truyền thông",
        ),
    },
    {
        "key": "quochuy",
        "name": "Lê Quốc Huy",
        "inst": "HCMUT",
        "major": "Kỹ thuật điện tử",
        "year": 4,
        "disciplines": ["engineering"],
        "roles": ["hardware_engineer"],
        "goals": ["learning", "awards"],
        "mode": "offline",
        "hours": 15,
        "avail": "011011011011011000000",
        "skills": [
            ("embedded-systems", "advanced"),
            ("arduino", "advanced"),
            ("cpp", "intermediate"),
            ("pcb-design", "intermediate"),
        ],
        "project": (
            "Trạm quan trắc không khí dùng ESP32",
            "Thiết kế mạch in, lập trình ESP32 bằng C++ đọc cảm biến bụi mịn và gửi dữ liệu IoT lên máy chủ.",
            "Thiết kế phần cứng",
        ),
    },
    {
        "key": "ngochan",
        "name": "Phạm Ngọc Hân",
        "inst": "UEL",
        "major": "Tài chính – Ngân hàng",
        "year": 3,
        "disciplines": ["finance", "business"],
        "roles": ["finance_lead", "pitcher"],
        "goals": ["awards", "startup"],
        "mode": "hybrid",
        "hours": 8,
        "avail": "000001001001001011011",
        "skills": [
            ("financial-analysis", "advanced"),
            ("excel", "advanced"),
            ("pitching", "intermediate"),
            ("business-model", "intermediate"),
        ],
        "project": (
            "Mô hình tài chính cho dự án khởi nghiệp",
            "Xây dựng mô hình dòng tiền 3 năm bằng Excel, định giá và trình bày pitching trước hội đồng.",
            "Phụ trách tài chính",
        ),
    },
    {
        "key": "giabao",
        "name": "Võ Gia Bảo",
        "inst": "RMIT",
        "major": "Thiết kế truyền thông số",
        "year": 2,
        "disciplines": ["design"],
        "roles": ["product_designer"],
        "goals": ["portfolio"],
        "mode": "online",
        "hours": 10,
        "avail": "001001001001001011011",
        "skills": [
            ("ui-ux-design", "advanced"),
            ("figma", "advanced"),
            ("prototyping", "intermediate"),
            ("user-research", "beginner"),
        ],
        "project": (
            "Ứng dụng đặt lịch phòng học nhóm",
            "Phỏng vấn 12 sinh viên, vẽ wireframe và prototype trên Figma, kiểm thử khả năng sử dụng 2 vòng.",
            "UI/UX designer",
        ),
    },
    {
        "key": "phuonglinh",
        "name": "Đỗ Phương Linh",
        "inst": "HCMUS",
        "major": "Khoa học dữ liệu",
        "year": 3,
        "disciplines": ["ai_data", "science"],
        "roles": ["data_analyst"],
        "goals": ["research", "awards"],
        "mode": "hybrid",
        "hours": 12,
        "avail": "001001001001001001001",
        "skills": [
            ("data-analysis", "advanced"),
            ("sql", "intermediate"),
            ("statistics", "advanced"),
            ("power-bi", "intermediate"),
        ],
        "project": (
            "Phân tích hành vi mua sắm trực tuyến",
            "Làm sạch 1 triệu dòng dữ liệu bằng pandas, kiểm định thống kê và dựng dashboard Power BI.",
            "Phân tích dữ liệu",
        ),
    },
    {
        "key": "ductri",
        "name": "Hoàng Đức Trí",
        "inst": "FPTU",
        "major": "Kỹ thuật phần mềm",
        "year": 3,
        "disciplines": ["technology"],
        "roles": ["frontend_engineer", "backend_engineer"],
        "goals": ["portfolio", "startup"],
        "mode": "online",
        "hours": 15,
        "avail": "001001001001001011011",
        "skills": [
            ("react", "advanced"),
            ("typescript", "intermediate"),
            ("nodejs", "intermediate"),
            ("docker", "beginner"),
        ],
        "project": (
            "Nền tảng đặt món cho căng tin",
            "Xây dựng web bằng React và TypeScript, API Node.js/Express, đóng gói Docker và CI trên GitHub Actions.",
            "Full-stack developer",
        ),
    },
    {
        "key": "maikhanh",
        "name": "Bùi Mai Khanh",
        "inst": "USSH",
        "major": "Báo chí",
        "year": 2,
        "disciplines": ["communication"],
        "roles": ["content_creator", "pitcher"],
        "goals": ["networking", "learning"],
        "mode": "any",
        "hours": 8,
        "avail": "000000001001001111111",
        "skills": [("writing", "advanced"), ("public-speaking", "advanced"), ("motion-video", "intermediate")],
        "project": (
            "Phóng sự ngắn về sinh viên khởi nghiệp",
            "Viết kịch bản, phỏng vấn và dựng video 5 phút; dẫn chương trình talkshow của khoa.",
            "Biên tập và dẫn chương trình",
        ),
    },
]


def load(db: Session) -> dict:
    if get_settings().env == "production":
        raise SystemExit("refusing to create development fixtures in production")
    skills = dict(db.execute(select(Skill.slug, Skill.id)).all())
    insts = {i.short_name: i for i in db.scalars(select(Institution))}
    today = date.today()
    active = db.scalars(
        select(Competition)
        .where(Competition.publication_state == "published", status_sql(today).in_(ACTIVE_STATUSES))
        .order_by(Competition.registration_deadline_on.desc())
    ).all()
    created = []
    admin = db.scalar(select(User).where(User.email == "admin@example.com"))
    if admin is None:
        admin = accounts.create_user(
            db,
            email="admin@example.com",
            password=DEV_PASSWORD,
            display_name="Quản trị viên",
            role="admin",
            verified=True,
        )
        admin.onboarded_at = utcnow()
    for s in STUDENTS:
        email = f"{s['key']}@example.com"
        user = db.scalar(select(User).where(User.email == email))
        if user is None:
            user = accounts.create_user(db, email=email, password=DEV_PASSWORD, display_name=s["name"], verified=True)
            created.append(email)
        user.onboarded_at = user.onboarded_at or utcnow()
        prof = db.get(Profile, user.id)
        inst = insts.get(s["inst"])
        prof.institution_id = inst.id if inst else None
        prof.major, prof.study_year, prof.disciplines = s["major"], s["year"], s["disciplines"]
        prof.desired_roles, prof.goals, prof.work_mode = s["roles"], s["goals"], s["mode"]
        prof.weekly_hours, prof.availability = s["hours"], s["avail"]
        prof.visibility, prof.seeking_status = "members", "seeking"
        # Only the contact itself; the reserved example.com domain already marks the account as fictional.
        prof.contact_info = email
        for slug, level in s["skills"]:
            sid = skills[slug]
            if db.get(UserSkill, (user.id, sid)) is None:
                db.add(UserSkill(user_id=user.id, skill_id=sid, self_level=level))
                db.add(
                    SkillEvidence(
                        user_id=user.id,
                        skill_id=sid,
                        source_type="self_reported",
                        locator="profile",
                        strength="claimed",
                        status="confirmed",
                        extraction_method="self-report",
                        detail={},
                    )
                )
        title, desc, role = s["project"]
        if not db.scalar(select(Project.id).where(Project.user_id == user.id, Project.title == title)):
            p = Project(user_id=user.id, title=title, description=desc, user_role=role, source="manual")
            db.add(p)
            db.flush()
            _project_evidence(db, user.id, p, f"{title} {role} {desc}", skills)
        for comp in active[:6]:
            interest = db.get(CompetitionInterest, (user.id, comp.id))
            if interest is None:
                interest = CompetitionInterest(user_id=user.id, competition_id=comp.id)
                db.add(interest)
            # Idempotent reset so repeated test runs start from the same pool.
            interest.status, interest.visible_in_pool, interest.desired_roles = "seeking_team", True, s["roles"][:2]
    db.commit()
    return {
        "created": created,
        "password": DEV_PASSWORD,
        "admin": "admin@example.com",
        "competitions_with_pool": [c.slug for c in active[:6]],
    }


def _project_evidence(db: Session, user_id, project: Project, text: str, skills: dict) -> None:
    """Fixture projects go through the same dictionary extraction as real ones, then are user-confirmed."""
    from conexus.ingestion.extract import sentences
    from conexus.skills.taxonomy import match_skills

    seen = set()
    for _, sent in sentences(text):
        for m in match_skills(sent):
            if m.slug in seen or m.slug not in skills:
                continue
            seen.add(m.slug)
            db.add(
                SkillEvidence(
                    user_id=user_id,
                    skill_id=skills[m.slug],
                    project_id=project.id,
                    source_type="project_description",
                    locator=f"project:{project.id}",
                    strength="mentioned",
                    status="confirmed",
                    excerpt=sent[:240],
                    extraction_method="taxonomy-dictionary-v1",
                    detail={},
                )
            )
