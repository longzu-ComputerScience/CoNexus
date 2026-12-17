"""What a public competition is still missing, as students would notice it.

One definition, used by the admin dashboard (how many of the competitions students can still act on have each fact)
and by the admin list that opens from it (which ones do not). "Missing" means CoNexus holds no value; it does not say
whether the organiser published one.
"""

from __future__ import annotations

from sqlalchemy import and_, func, or_, select

from conexus.competitions.status import status_sql
from conexus.models import Competition, CompetitionRound, EligibilityRule
from conexus.models.competitions import DISPLAYABLE_IMAGE_RIGHTS

C = Competition

# Key and label, in the order a student needs them.
LABELS: dict[str, str] = {
    "deadline": "Hạn đăng ký",
    "registration": "Link đăng ký",
    "eligibility": "Điều kiện tham gia",
    "team_size": "Quy mô đội",
    "mode": "Hình thức thi",
    "organizer": "Ban tổ chức",
    "fee": "Lệ phí",
    "prize": "Giải thưởng",
    "rounds": "Các vòng thi",
    "categories": "Lĩnh vực",
    "poster": "Poster",
}


def actionable():
    """Public competitions a student can still act on (open, opening soon, or with no known deadline)."""
    return and_(
        C.publication_state.in_(("published", "disputed")),
        status_sql().in_(("open", "closing_soon", "upcoming", "unknown")),
    )


def missing(key: str):
    """SQL condition: this competition has no value for `key` (a key of LABELS)."""
    blank = lambda col: or_(col.is_(None), func.btrim(col) == "")  # noqa: E731
    return {
        "deadline": lambda: C.registration_deadline_on.is_(None),
        "registration": lambda: and_(
            blank(C.registration_url), func.coalesce(func.jsonb_array_length(C.entry_forms), 0) == 0
        ),
        "eligibility": lambda: and_(
            blank(C.target_participants),
            ~select(EligibilityRule.id).where(EligibilityRule.competition_id == C.id).exists(),
        ),
        "team_size": lambda: and_(C.team_min.is_(None), C.team_max.is_(None), C.solo_allowed.is_(None)),
        "mode": lambda: C.participation_mode == "unknown",
        "organizer": lambda: and_(blank(C.organizer_name), C.organization_id.is_(None)),
        "fee": lambda: and_(C.fee_vnd.is_(None), blank(C.fee_text)),
        "prize": lambda: and_(blank(C.prize_text), C.prize_total_vnd.is_(None)),
        "rounds": lambda: ~select(CompetitionRound.id).where(CompetitionRound.competition_id == C.id).exists(),
        "categories": lambda: func.cardinality(C.categories) == 0,
        # What the page shows (views.image_payload): a right to display it, and for a preview, a checked copy.
        "poster": lambda: or_(
            C.image_url.is_(None),
            C.image_rights.is_(None),
            C.image_rights.not_in(DISPLAYABLE_IMAGE_RIGHTS),
            and_(C.image_rights == "source_preview", C.image_cached_at.is_(None)),
        ),
    }[key]()


def summary(db) -> dict:
    total, *gaps = db.execute(
        select(func.count(), *(func.count().filter(missing(k)) for k in LABELS)).select_from(C).where(actionable())
    ).one()
    return {
        "total": total,
        "fields": [
            {"key": k, "label": label, "missing": n} for (k, label), n in zip(LABELS.items(), gaps, strict=True)
        ],
    }
