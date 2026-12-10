"""Serialisation of competitions for the API (cards, hub detail, provenance)."""

from __future__ import annotations

from sqlalchemy import func, literal, select, union_all
from sqlalchemy.orm import Session, joinedload, load_only

from conexus.competitions.awards import award_tiers
from conexus.competitions.service import CATEGORY_LABELS_VI
from conexus.competitions.status import is_new, status_of
from conexus.ingestion.extract import ACTUAL_FINAL_METHOD
from conexus.matching.topics import plan_json, resolve_topic, topic_options
from conexus.models import (
    Competition,
    CompetitionChange,
    CompetitionInterest,
    CompetitionRequirement,
    FieldValue,
    Skill,
    SourceDocument,
    Team,
)
from conexus.models.competitions import DISPLAYABLE_IMAGE_RIGHTS, PREVIEW_IMAGE_RIGHTS
from conexus.skills.taxonomy import load_taxonomy

KEY_FIELDS = [
    "registration_deadline",
    "team_size",
    "participation_mode",
    "venue_city",
    "target_participants",
    "cross_university",
    "fee_vnd",
    "prize_text",
    "registration_url",
    "organizer_name",
]


def deadline_json(c: Competition) -> dict | None:
    if c.registration_deadline_on is None:
        return None
    return {
        "date": c.registration_deadline_on.isoformat(),
        "time": c.registration_deadline_time.strftime("%H:%M") if c.registration_deadline_time else None,
    }


def card(
    c: Competition, *, status: str | None = None, teams_recruiting: int | None = None, pool_size: int | None = None
) -> dict:
    status = status or status_of(c)
    return {
        "id": str(c.id),
        "slug": c.slug,
        "title": c.title,
        "organizer": c.organizer_name,
        "summary": c.summary,
        "has_overview": bool(c.overview),
        "categories": c.categories or [],
        "category_labels": [CATEGORY_LABELS_VI.get(x, x) for x in c.categories or []],
        "participation_mode": c.participation_mode,
        "venue_city": c.venue_city,
        "deadline": deadline_json(c),
        "opens_on": c.registration_opens_on.isoformat() if c.registration_opens_on else None,
        "event_ends_on": c.event_ends_on.isoformat() if c.event_ends_on else None,
        "status": status,
        # First public in the last NEW_DAYS and still open or opening: the "Mới" tag.
        "is_new": is_new(c.first_published_at, status),
        "team_min": c.team_min,
        "team_max": c.team_max,
        "solo_allowed": bool(c.solo_allowed),
        "fee_vnd": c.fee_vnd,
        "prize_total_vnd": c.prize_total_vnd,
        "geographic_scope": c.geographic_scope,
        "verification": c.verification,
        "publication_state": c.publication_state,
        "data_origin": c.data_origin,
        "last_checked_at": c.last_checked_at.isoformat() if c.last_checked_at else None,
        "teams_recruiting": teams_recruiting,
        "pool_size": pool_size,
        "image": image_json(c),
    }


def poster_version(c: Competition) -> int | None:
    """Identifies the stored renditions: a new rendering gets a new value, so each versioned URL has fixed bytes."""
    return int(c.image_cached_at.timestamp()) if c.image_cached_at else None


def image_json(c: Competition) -> dict | None:
    """The cover image, only when there is a basis to show it. A source preview is shown only through our resized
    copy, so it appears once the worker has made one; `rights` and `source_url` let the page credit it as a preview
    from that page rather than as material the organiser gave us."""
    if not c.image_url or c.image_rights not in DISPLAYABLE_IMAGE_RIGHTS:
        return None
    v = poster_version(c)
    if c.image_rights in PREVIEW_IMAGE_RIGHTS and v is None:
        return None
    out = {
        "url": c.image_url,
        "alt": c.image_alt or c.title,
        "origin": c.image_origin,
        "rights": c.image_rights,
        "source_url": c.image_source_url,
        "thumb_url": None,
        "full_url": None,
        "thumb_size": None,
    }
    if v is not None:  # resized copies stored by competitions/posters.py
        out["thumb_url"] = f"/api/competitions/{c.slug}/poster/thumb?v={v}"
        out["full_url"] = f"/api/competitions/{c.slug}/poster/large?v={v}"
        if c.thumb_width and c.thumb_height:  # the poster's box before its bytes arrive (no layout shift)
            out["thumb_size"] = [c.thumb_width, c.thumb_height]
    return out


def counts(db: Session, ids: list) -> tuple[dict, dict]:
    """Teams recruiting and the teammate pool per competition, in one statement (one database round trip)."""
    if not ids:
        return {}, {}
    teams = (
        select(literal("team").label("kind"), Team.competition_id, func.count())
        # The teams a visitor will find in the competition's list: public, taking members, still forming.
        .where(
            Team.competition_id.in_(ids),
            Team.recruitment_open.is_(True),
            Team.status == "forming",
            Team.visibility == "public",
        )
        .group_by(Team.competition_id)
    )
    pool = (
        select(literal("pool").label("kind"), CompetitionInterest.competition_id, func.count())
        .where(
            CompetitionInterest.competition_id.in_(ids),
            CompetitionInterest.visible_in_pool.is_(True),
            CompetitionInterest.status.in_(("seeking_team", "open_to_invites")),
        )
        .group_by(CompetitionInterest.competition_id)
    )
    out: dict[str, dict] = {"team": {}, "pool": {}}
    for kind, cid, n in db.execute(union_all(teams, pool)):
        out[kind][cid] = n
    return out["team"], out["pool"]


def provenance(db: Session, c: Competition, *, include_candidates: bool, conflicts_only: bool = False) -> dict:
    query = (
        select(FieldValue, SourceDocument)
        .options(load_only(SourceDocument.id, SourceDocument.url, SourceDocument.final_url, SourceDocument.title))
        .outerjoin(SourceDocument, SourceDocument.id == FieldValue.source_document_id)
        .where(FieldValue.competition_id == c.id)
        .order_by(FieldValue.field_name, FieldValue.retrieved_at.desc())
    )
    if not include_candidates:
        query = query.where(FieldValue.state.in_(("accepted", "conflict")))
    if conflicts_only:
        disputed_fields = (
            select(FieldValue.field_name)
            .where(FieldValue.competition_id == c.id, FieldValue.state == "conflict")
            .correlate(None)
        )
        query = query.where(
            FieldValue.field_name.in_(disputed_fields)
            | (
                (FieldValue.field_name == "event_ends_on")
                & (FieldValue.state == "accepted")
                & (FieldValue.extraction_method == ACTUAL_FINAL_METHOD)
            )
        )
    out: dict[str, list] = {}
    seen = set()
    for fv, doc in db.execute(query):
        if conflicts_only:
            # Multiple crawls can corroborate the exact same claim from the same document.
            key = (fv.field_name, fv.source_document_id, fv.origin, fv.state, repr(fv.value), fv.evidence_text)
            if key in seen:
                continue
            seen.add(key)
        out.setdefault(fv.field_name, []).append(
            {
                "id": str(fv.id),
                "value": fv.value,
                "state": fv.state,
                "origin": fv.origin,
                "evidence": fv.evidence_text,
                "method": fv.extraction_method,
                "confidence": fv.confidence,
                "reliability": fv.source_reliability,
                "source": {"url": doc.final_url or doc.url, "title": doc.title}
                if doc and not doc.url.startswith("submission:")
                else ({"url": None, "title": "Nội dung do người dùng gửi"} if doc else None),
                "published_at": fv.published_at.isoformat() if fv.published_at else None,
                "retrieved_at": fv.retrieved_at.isoformat(),
                "version": fv.version,
            }
        )
    return out


def detail(db: Session, c: Competition, *, compact: bool = False, viewer_id=None) -> dict:
    """The competition page's payload. `viewer_id` lets the default team topic follow the viewer's own skills."""
    tax = load_taxonomy()
    reqs = db.scalars(select(CompetitionRequirement).where(CompetitionRequirement.competition_id == c.id)).all()
    options = topic_options(db, c, viewer_id)
    skill_ids = {r.skill_id for r in reqs if r.skill_id}
    skills = {s.id: s for s in db.scalars(select(Skill).where(Skill.id.in_(skill_ids)))} if skill_ids else {}
    roles = []
    for r in reqs:
        if r.role_key and r.role_key in tax.roles:
            t = tax.roles[r.role_key]
            roles.append(
                {
                    "role_key": r.role_key,
                    "name": t.name_vi,
                    "name_en": t.name_en,
                    "origin": r.origin,
                    "rationale": r.rationale,
                    "skills": [
                        {"slug": s, "importance": i, "name": tax.skills[s].name_vi or tax.skills[s].name_en}
                        for s, i in t.skills.items()
                    ],
                }
            )
    skill_reqs = [
        {
            "skill_id": r.skill_id,
            "name": skills[r.skill_id].name_vi or skills[r.skill_id].name_en,
            "importance": r.importance,
            "origin": r.origin,
            "evidence": r.rationale,
        }
        for r in reqs
        if r.skill_id in skills
    ]
    docs = db.scalars(
        select(SourceDocument)
        .options(
            load_only(
                SourceDocument.url,
                SourceDocument.final_url,
                SourceDocument.title,
                SourceDocument.published_at,
                SourceDocument.fetched_at,
            ),
            joinedload(SourceDocument.source),
        )
        .where(SourceDocument.competition_id == c.id)
        .order_by(SourceDocument.published_at.desc().nulls_last())
    ).all()
    sources = [
        {
            "url": d.final_url or d.url,
            "title": d.title,
            "reliability": d.source.reliability if d.source else "community",
            "source_name": d.source.name if d.source else "Đóng góp cộng đồng",
            "published_at": d.published_at.isoformat() if d.published_at else None,
            "fetched_at": d.fetched_at.isoformat() if d.fetched_at else None,
        }
        for d in docs
        if not d.url.startswith("submission:")
    ]
    changes = (
        []
        if compact
        else db.scalars(
            select(CompetitionChange)
            .where(CompetitionChange.competition_id == c.id, CompetitionChange.is_significant.is_(True))
            .order_by(CompetitionChange.detected_at.desc())
            .limit(10)
        ).all()
    )
    teams, pool = counts(db, [c.id])
    prov = provenance(db, c, include_candidates=False, conflicts_only=compact)
    final_report = next(
        (
            p["source"]
            for p in prov.get("event_ends_on", [])
            if p["state"] == "accepted" and p["method"] == ACTUAL_FINAL_METHOD
        ),
        None,
    )
    conflicts = sorted(k for k, v in prov.items() if any(x["state"] == "conflict" for x in v))
    unknown = [k for k in KEY_FIELDS if _is_unknown(c, k)]
    return {
        **card(c, teams_recruiting=teams.get(c.id, 0), pool_size=pool.get(c.id, 0)),
        "aliases": c.aliases,
        "overview": c.overview,
        "entry_forms": c.entry_forms or [],
        "target_participants": c.target_participants,
        "venue_detail": c.venue_detail,
        "cross_university": c.cross_university,
        "fee_text": c.fee_text,
        "prize_text": c.prize_text,
        "award_tiers": award_tiers(c.prize_text),
        "prize_breakdown": c.prize_breakdown,
        "deliverables": c.deliverables,
        "judging_criteria": c.judging_criteria,
        "official_url": c.official_url,
        "registration_url": c.registration_url,
        "rules_url": c.rules_url,
        "event_starts_on": c.event_starts_on.isoformat() if c.event_starts_on else None,
        "actual_final_source": final_report,
        "rounds": [
            {
                "kind": r.kind,
                "resource_url": r.resource_url,
                "instructions": r.instructions,
                "name": r.name,
                "starts_on": r.starts_on.isoformat() if r.starts_on else None,
                "ends_on": r.ends_on.isoformat() if r.ends_on else None,
                "mode": r.mode,
                "location": r.location,
                "mandatory_attendance": r.mandatory_attendance,
                "deliverables": r.deliverables,
                "resources": r.resources or [],
                "schedule_status": r.schedule_status,
                "time": r.time_text,
            }
            for r in c.rounds
        ],
        "eligibility_rules": [
            {"kind": r.kind, "params": r.params, "raw_text": r.raw_text, "origin": r.origin}
            for r in c.eligibility_rules
        ],
        "suggested_roles": roles,
        "topics": c.topics,
        "topic_options": options,
        # The plan for the default topic, so the page opens on the same topic its picker shows.
        "role_plan": plan_json(db, c, resolve_topic(c, options["default"]), reqs=reqs),
        "skill_requirements": skill_reqs,
        "sources": sources,
        "changes": [
            {
                "kind": ch.kind,
                "field": ch.field_name,
                "old": ch.old_value,
                "new": ch.new_value,
                "detected_at": ch.detected_at.isoformat(),
            }
            for ch in changes
        ],
        "provenance": prov,
        "conflicts": conflicts,
        "unknown_fields": unknown,
        "edition_year": c.edition_year,
        "series_key": c.series_key,
    }


def _is_unknown(c: Competition, key: str) -> bool:
    return {
        "registration_deadline": c.registration_deadline_on is None,
        "team_size": c.team_min is None and c.team_max is None,
        "participation_mode": c.participation_mode == "unknown",
        "venue_city": c.venue_city is None and c.participation_mode in ("offline", "hybrid", "unknown"),
        "target_participants": not c.target_participants,
        "cross_university": c.cross_university == "unknown",
        "fee_vnd": c.fee_vnd is None,
        "prize_text": not c.prize_text,
        "registration_url": not (c.registration_url or c.entry_forms),
        "organizer_name": not c.organizer_name,
    }[key]
