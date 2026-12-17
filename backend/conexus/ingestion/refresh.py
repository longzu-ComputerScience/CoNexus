"""Revisit up to thirty active competitions daily, even after they fall off their listing."""

from datetime import timedelta

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.competitions.status import ACTIVE_STATUSES, status_of, status_sql
from conexus.db import utcnow
from conexus.models import Competition, Source, SourceDocument, Watch


@jobs.handler("catalog.refresh")
def refresh(db: Session, payload: dict) -> dict:
    cutoff = utcnow() - timedelta(days=3)
    watched = select(Watch.user_id).where(Watch.competition_id == Competition.id).exists()
    rank = case((Source.reliability == "official", 0), (Source.reliability == "semi_official", 1), else_=2)
    rows = db.execute(
        select(Competition, SourceDocument)
        .join(SourceDocument, SourceDocument.competition_id == Competition.id)
        .join(Source, SourceDocument.source_id == Source.id)
        .where(
            Competition.publication_state == "published",
            status_sql().in_(ACTIVE_STATUSES),
            Source.status == "active",
            Source.permission.not_in(("prohibited", "manual_only", "unverified")),
            SourceDocument.superseded_at.is_(None),
            SourceDocument.state == "resolved",
            SourceDocument.url.like("http%"),
            SourceDocument.submitted_by.is_(None),
            SourceDocument.extraction["catalog_match"]["verified_excerpt"].astext.is_(None),
            SourceDocument.extraction["catalog_match"]["kind"].astext.is_distinct_from("details"),
        )
        .order_by(
            watched.desc(),
            Competition.registration_deadline_on.asc().nulls_last(),
            Competition.id,
            rank,
            (SourceDocument.url == Competition.official_url).desc().nulls_last(),
            SourceDocument.fetched_at.desc().nulls_last(),
            SourceDocument.id,
        )
    )
    seen = set()
    queued = 0
    for comp, doc in rows:
        if comp.id in seen or status_of(comp) not in ACTIVE_STATUSES:
            continue
        seen.add(comp.id)
        if doc.fetched_at and doc.fetched_at > cutoff:
            continue
        queued += jobs.enqueue(
            db,
            "document.process",
            {"document_id": str(doc.id), "fresh": True, "origin": "catalog.refresh"},
            dedupe_key=f"doc:{doc.id}",
            priority=48,
        )
        if queued == 30:
            break
    db.commit()
    return {"queued": queued}
