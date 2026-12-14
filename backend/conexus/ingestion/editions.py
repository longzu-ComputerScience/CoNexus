"""Keep prior evidence intact until the fetched page has been identified."""

from __future__ import annotations

import hashlib
from datetime import date

from sqlalchemy.orm import Session

from conexus.db import utcnow
from conexus.ingestion.extract import Extraction
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import ParsedDocument
from conexus.models import SourceDocument


def identity(ex: Extraction) -> dict:
    fields = ex.fields
    deadline = fields.get("registration_deadline")
    return {
        "title": fields["title"].value if "title" in fields else "",
        "deadline": date.fromisoformat(deadline.value["date"]) if deadline else None,
        "event_end": date.fromisoformat(fields["event_ends_on"].value) if "event_ends_on" in fields else None,
        "reg_url": fields["registration_url"].value if "registration_url" in fields else None,
        "organizer": fields["organizer_name"].value if "organizer_name" in fields else None,
    }


def replace_document(db: Session, doc: SourceDocument, parsed: ParsedDocument) -> SourceDocument:
    """Retire the URL's current row without moving any fields, matches, or changes from it."""
    doc.superseded_at = utcnow()
    db.flush()  # release the partial unique index before inserting the new current row
    new = SourceDocument(
        url=doc.url,
        source_id=doc.source_id,
        title=(parsed.title or "")[:500] or None,
        published_at=parsed.published_at,
        match_method="reused_url:review",
    )
    db.add(new)
    db.flush()
    return new


def record_fetch(doc: SourceDocument, parsed: ParsedDocument, response: FetchResult | None) -> None:
    if response is None or response.from_cache:
        return
    digest = hashlib.sha256(response.body).digest()
    if doc.content_hash is not None and digest != doc.content_hash:
        doc.changed_at = utcnow()
    doc.fetched_at, doc.http_status, doc.content_type = utcnow(), response.status, response.content_type[:120]
    doc.content_hash, doc.final_url = digest, response.final_url
    if not doc.title and parsed.title:
        doc.title = parsed.title[:500]
    retain = bool(doc.source and doc.source.store_full_text)
    doc.text, doc.text_retained = (parsed.text if retain else None), retain
    doc.language, doc.error = parsed.language, None
