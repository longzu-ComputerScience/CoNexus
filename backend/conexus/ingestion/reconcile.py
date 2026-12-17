"""Field-level reconciliation with provenance.

Rules, in order:
1. Every observed value is stored as a FieldValue (nothing is overwritten or lost).
2. Values set by an organizer or moderator are never replaced automatically.
3. A higher-authority source replaces a lower one; the same page changing its own content is an update.
4. Between equal-authority sources, a later value only wins when the document signals an update
   (extension wording, or it is an update notice published after the current value). Otherwise both values are
   marked as a conflict and sent to review. "Newest wins" is deliberately not the rule.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from conexus.competitions.service import CRITICAL_FIELDS, FIELD_NAMES, apply_field, current_value
from conexus.ingestion.extract import ACTUAL_FINAL_METHOD, Extraction
from conexus.models import Competition, CompetitionChange, FieldValue, ReviewItem, SourceDocument

AUTHORITY = {"moderator": 100, "organizer": 90, "official": 60, "semi_official": 50, "aggregator": 30, "community": 20}
SIGNIFICANT = CRITICAL_FIELDS | {"rules_url", "registration_opens_on", "event_ends_on"}


def authority(fv: FieldValue | None) -> int:
    if fv is None:
        return 0
    if fv.origin in ("moderator", "organizer"):
        return AUTHORITY[fv.origin]
    if (
        fv.field_name == "event_ends_on"
        and fv.source_reliability == "official"
        and fv.extraction_method == ACTUAL_FINAL_METHOD
    ):
        return AUTHORITY["official"] + 1
    return AUTHORITY.get(fv.source_reliability or "community", 20)


def _norm(v):
    if isinstance(v, str):
        return " ".join(v.split()).casefold()
    if isinstance(v, list):
        items = [_norm(x) for x in v]
        return items if any(isinstance(x, dict) for x in items) else sorted(items)
    if isinstance(v, dict):
        return {k: _norm(x) for k, x in v.items()}
    return v


def change_kind(name: str, old, new) -> str:
    if name == "registration_deadline" and old and new:
        return (
            "deadline_extended"
            if new["date"] > old["date"]
            else ("deadline_moved_earlier" if new["date"] < old["date"] else "field_updated")
        )
    return {
        "venue_city": "venue_changed",
        "venue_detail": "venue_changed",
        "participation_mode": "mode_changed",
        "team_size": "team_size_changed",
        "rules_url": "rules_changed",
    }.get(name, "field_updated")


@dataclass
class ReconcileResult:
    changes: list[CompetitionChange] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)
    accepted: list[str] = field(default_factory=list)


def _latest_accepted(db: Session, comp_id, name: str) -> FieldValue | None:
    rows = db.scalars(
        select(FieldValue)
        .where(FieldValue.competition_id == comp_id, FieldValue.field_name == name, FieldValue.state == "accepted")
        .order_by(FieldValue.retrieved_at.desc())
    )
    return max(rows, key=authority, default=None)


def _supersede_value(db: Session, comp_id, name: str, value, *, keep=None) -> int:
    """Mark every accepted row of a field that states `value` as superseded."""
    n = 0
    for fv in db.scalars(
        select(FieldValue).where(
            FieldValue.competition_id == comp_id, FieldValue.field_name == name, FieldValue.state == "accepted"
        )
    ):
        if fv.id != keep and _norm(fv.value) == _norm(value):
            fv.state = "superseded"
            n += 1
    return n


def stale_accepted(db: Session, comp: Competition) -> list[FieldValue]:
    """Accepted rows whose value is no longer the competition's current value (left by the bug fixed in
    _supersede_value). Used by `conexus.cli repair-field-states`."""
    rows = db.scalars(
        select(FieldValue).where(FieldValue.competition_id == comp.id, FieldValue.state == "accepted")
    ).all()
    return [
        fv
        for fv in rows
        if fv.field_name in FIELD_NAMES and _norm(fv.value) != _norm(current_value(comp, fv.field_name))
    ]


def _next_version(db: Session, comp_id, name: str) -> int:
    n = db.scalar(
        select(func.count())
        .select_from(FieldValue)
        .where(FieldValue.competition_id == comp_id, FieldValue.field_name == name)
    )
    return (n or 0) + 1


def record_human_value(
    db: Session, comp: Competition, name: str, value, *, origin: str, user_id
) -> CompetitionChange | None:
    """Organizer/moderator edit: becomes the accepted value with full provenance."""
    old = current_value(comp, name)
    for fv in db.scalars(
        select(FieldValue).where(
            FieldValue.competition_id == comp.id,
            FieldValue.field_name == name,
            FieldValue.state.in_(("accepted", "conflict")),
        )
    ):
        fv.state = "superseded"
    fv = FieldValue(
        competition_id=comp.id,
        field_name=name,
        value=value,
        origin=origin,
        state="accepted",
        extraction_method="manual",
        confidence=1.0,
        decided_by=user_id,
        version=_next_version(db, comp.id, name),
    )
    db.add(fv)
    db.flush()
    apply_field(comp, name, value)
    if _norm(old) != _norm(value) and old is not None:
        ch = CompetitionChange(
            competition_id=comp.id,
            field_name=name,
            kind=change_kind(name, old, value),
            old_value=old,
            new_value=value,
            field_value_id=fv.id,
            is_significant=name in SIGNIFICANT,
        )
        db.add(ch)
        return ch
    return None


def reconcile(
    db: Session,
    comp: Competition,
    doc: SourceDocument,
    ex: Extraction,
    *,
    reliability: str,
    is_update_doc: bool,
    fields: set[str] | None = None,
) -> ReconcileResult:
    out = ReconcileResult()
    extension = "deadline_extension_mentioned" in ex.notes
    for name, item in ex.fields.items():
        if name not in FIELD_NAMES or (fields is not None and name not in fields):
            continue
        new = FieldValue(
            competition_id=comp.id,
            field_name=name,
            value=item.value,
            origin="extracted",
            source_document_id=doc.id,
            source_reliability=reliability,
            evidence_text=item.evidence,
            published_at=doc.published_at,
            extraction_method=item.method,
            confidence=item.confidence,
            state="candidate",
            version=_next_version(db, comp.id, name),
        )
        db.add(new)
        db.flush()
        cur_value = current_value(comp, name)
        cur_fv = _latest_accepted(db, comp.id, name)

        if _norm(cur_value) == _norm(item.value):
            new.state = "accepted"  # corroborating source
            continue
        if cur_value in (None, [], "unknown") and not (
            cur_fv and cur_fv.origin in ("moderator", "organizer")
        ):  # nothing known yet: a first value is not a change
            new.state = "accepted"
            apply_field(comp, name, item.value)
            out.accepted.append(name)
            continue

        a_new, a_cur = authority(new), authority(cur_fv)
        same_page = cur_fv is not None and cur_fv.source_document_id == doc.id
        human = cur_fv is not None and cur_fv.origin in ("organizer", "moderator")
        later_notice = (
            is_update_doc
            and cur_fv is not None
            and doc.published_at is not None
            and cur_fv.published_at is not None
            and doc.published_at > cur_fv.published_at
        )
        extends = name == "registration_deadline" and extension and cur_value and item.value["date"] > cur_value["date"]

        if human:
            new.state = "candidate"
            if name in CRITICAL_FIELDS:
                _review_conflict(db, comp, name, cur_value, item.value, doc, note="differs_from_human_value")
            continue
        if same_page or a_new > a_cur or (a_new == a_cur and (extends or later_notice)):
            # Every row that backed the old value goes, not only the latest: re-reading a page adds a row each time,
            # and a stale "accepted" row would keep showing the replaced value as current evidence.
            _supersede_value(db, comp.id, name, cur_value, keep=new.id)
            new.state = "accepted"
            apply_field(comp, name, item.value)
            out.accepted.append(name)
            ch = CompetitionChange(
                competition_id=comp.id,
                field_name=name,
                kind=change_kind(name, cur_value, item.value),
                old_value=cur_value,
                new_value=item.value,
                field_value_id=new.id,
                is_significant=name in SIGNIFICANT,
            )
            db.add(ch)
            out.changes.append(ch)
            continue
        if a_new == a_cur:
            new.state = "conflict"
            if cur_fv is not None:
                cur_fv.state = "conflict"
            out.conflicts.append(name)
            _review_conflict(db, comp, name, cur_value, item.value, doc, note="equal_authority_disagreement")
            continue
        new.state = "candidate"  # lower-authority source disagrees; kept for the record
    _retract_unstated(db, comp, doc, ex, out, FIELD_NAMES if fields is None else fields)
    return out


# What "the source does not say" looks like for columns that are not nullable.
UNKNOWN_VALUE = {
    "participation_mode": "unknown",
    "geographic_scope": "unknown",
    "cross_university": "unknown",
    "categories": [],
    "disciplines": [],
}


def _retract_unstated(
    db: Session, comp: Competition, doc: SourceDocument, ex: Extraction, out: ReconcileResult, fields: set[str]
) -> None:
    """A value that only this document supported, and that this document no longer states, goes back to unknown.

    This happens when an extraction rule is corrected (the earlier value was a misreading, e.g. "Châu Á – Thái Bình
    Dương" read as the province Bình Dương) or when the page itself dropped the statement. A value corroborated by
    another document, or entered by an organizer or moderator, is kept.
    """
    for name in sorted(fields - set(ex.fields) - {"title"}):
        accepted = db.scalars(
            select(FieldValue).where(
                FieldValue.competition_id == comp.id, FieldValue.field_name == name, FieldValue.state == "accepted"
            )
        ).all()
        if not accepted or any(fv.origin != "extracted" or fv.source_document_id != doc.id for fv in accepted):
            continue
        old = current_value(comp, name)
        for fv in accepted:
            fv.state = "superseded"
        unknown = UNKNOWN_VALUE.get(name)
        apply_field(comp, name, unknown)
        if old not in (None, [], "unknown"):
            ch = CompetitionChange(
                competition_id=comp.id,
                field_name=name,
                kind="field_updated",
                old_value=old,
                new_value=None,
                field_value_id=accepted[0].id,
                # A correction of our own reading, not news from the organizer: no notification.
                is_significant=False,
            )
            db.add(ch)
            out.changes.append(ch)


def _review_conflict(db: Session, comp: Competition, name: str, old, new, doc: SourceDocument, note: str) -> None:
    key = f"conflict:{comp.id}:{name}"
    existing = db.scalar(select(ReviewItem).where(ReviewItem.dedupe_key == key))
    payload = {"field": name, "current": old, "proposed": new, "document_id": str(doc.id), "url": doc.url, "note": note}
    if existing:
        if existing.status != "open":
            existing.status = "open"
            existing.resolved_at = None
        existing.payload = payload
        return
    db.add(
        ReviewItem(
            kind="field_conflict",
            competition_id=comp.id,
            document_id=doc.id,
            dedupe_key=key,
            summary=f"Mâu thuẫn trường “{name}” · {comp.title[:120]}",
            payload=payload,
        )
    )
