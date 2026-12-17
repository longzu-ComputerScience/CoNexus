"""What the worker did lately and what came of it, for the admin dashboard.

A source read (SourceSyncRun) only finds pages: each new or due page becomes a `document.process` job that runs
later. What a read led to is therefore followed through those jobs and never guessed from things that happened around
the same time:
  run_id   in the job's payload names the read that queued it;
  earlier  jobs carry no run_id, but a read inserts its jobs while it runs and one read of a source runs at a time, so
           those created within the read for a document of that source are its own. When their number differs from the
           number the read recorded (old jobs are pruned after a while), the outcome is reported as unknown (None).
Reads close together form one round, the way the scheduler starts them.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import String, cast, or_, select
from sqlalchemy.orm import Session

from conexus.models import AuditEvent, Competition, CompetitionChange, FieldValue, Job, Source, SourceDocument, User
from conexus.models.ops import SourceSyncRun

ROUND_GAP = timedelta(minutes=20)
ROUNDS = 6
STARTED_EARLY = timedelta(seconds=5)  # rows of one transaction carry its start, slightly before the recorded start
# What a processed page led to, in the order an operator asks.
OUTCOMES = ("published", "held", "updated", "unchanged", "not_competition", "check", "failed", "waiting")


def outcome(job: Job) -> str:
    """published/held: a new competition, shown to students or kept for a person. check: a page a person must judge."""
    if job.status in ("queued", "running"):
        return "waiting"
    if job.status != "succeeded":
        return "failed"
    r = job.result or {}
    if r.get("decision") == "new":
        return "published" if r.get("publication") in ("published", "disputed") else "held"
    if r.get("state") == "needs_review":
        return "check"
    if r.get("state") == "skipped":
        return "not_competition"
    return "updated" if r.get("changes") else "unchanged"


def _jobs_of(db: Session, runs: list[SourceSyncRun]) -> dict[uuid.UUID, list[Job] | None]:
    """The page jobs of each read, or None when they can no longer all be found."""
    if not runs:
        return {}
    rows = db.execute(
        select(Job, SourceDocument.source_id)
        .join(SourceDocument, cast(SourceDocument.id, String) == Job.payload["document_id"].astext)
        .where(
            Job.kind == "document.process",
            Job.payload["origin"].astext == "source.sync",
            Job.created_at >= min(r.started_at for r in runs) - STARTED_EARLY,
        )
    ).all()
    named, unnamed = defaultdict(list), defaultdict(list)
    for job, source_id in rows:
        if run_id := job.payload.get("run_id"):
            named[run_id].append(job)
        else:
            unnamed[source_id].append(job)
    out = {}
    for r in runs:
        found = named.get(str(r.id)) or [
            j for j in unnamed[r.source_id] if r.started_at - STARTED_EARLY <= j.created_at <= r.finished_at
        ]
        out[r.id] = found if len(found) == r.queued else None
    return out


def rounds(db: Session, limit: int = ROUNDS) -> list[dict]:
    runs = db.execute(
        select(SourceSyncRun, Source.key, Source.name)
        .join(Source, Source.id == SourceSyncRun.source_id)
        .where(SourceSyncRun.live)
        .order_by(SourceSyncRun.started_at.desc())
        .limit(limit * 30)
    ).all()
    groups: list[list] = []
    for row in runs:
        if groups and groups[-1][-1][0].started_at - row[0].started_at <= ROUND_GAP:
            groups[-1].append(row)
        elif len(groups) == limit:
            break
        else:
            groups.append([row])
    kept = [r for g in groups for r, *_ in g]
    jobs_of = _jobs_of(db, kept)
    doc_ids = {uuid.UUID(j.payload["document_id"]) for js in jobs_of.values() for j in js or []}
    docs = (
        {d.id: d for d in db.scalars(select(SourceDocument).where(SourceDocument.id.in_(doc_ids)))} if doc_ids else {}
    )
    comp_ids = {d.competition_id for d in docs.values() if d.competition_id}
    comps = {c.id: c for c in db.scalars(select(Competition).where(Competition.id.in_(comp_ids)))} if comp_ids else {}
    return [_round(g, jobs_of, docs, comps) for g in groups]


def _round(group: list, jobs_of: dict, docs: dict, comps: dict) -> dict:
    counts = dict.fromkeys(OUTCOMES, 0)
    items: dict[tuple, dict] = {}
    known, sources = True, []
    for run, key, name in sorted(group, key=lambda g: g[0].started_at):
        found = jobs_of.get(run.id)
        if found is None:
            known = False
        sources.append(
            {"key": key, "name": name, "new_urls": run.new_urls, "error": run.error, "traced": found is not None}
        )
        counts["not_competition"] += run.prefiltered
        for job in found or []:
            what = outcome(job)
            counts[what] += 1
            if what in ("unchanged", "not_competition", "waiting"):
                continue
            doc = docs.get(uuid.UUID(job.payload["document_id"]))
            comp = comps.get(doc.competition_id) if doc and what != "check" else None
            # Two pages about one competition are one line; a page without a competition is its own.
            items.setdefault(
                (what, comp.id if comp else job.id),
                {
                    "outcome": what,
                    "title": comp.title if comp else (doc.title or doc.url) if doc else "",
                    "competition_id": str(comp.id) if comp else None,
                    "state": comp.publication_state if comp else None,
                    "source": name,
                },
            )
    return {
        "type": "sync",
        "at": max(r.finished_at for r, *_ in group),
        "started_at": min(r.started_at for r, *_ in group),
        "sources": sources,
        "new_urls": sum(r.new_urls for r, *_ in group),
        "errors": sum(1 for r, *_ in group if r.error),
        "traced": known,
        "counts": counts if known else None,
        "items": sorted(items.values(), key=lambda i: OUTCOMES.index(i["outcome"])),
    }


def rereads(db: Session, since: datetime) -> list[dict]:
    """Passes over stored pages with corrected rules: how many pages, and which competitions gained or changed facts."""
    rows = db.execute(
        select(AuditEvent.created_at, AuditEvent.data, Competition.id, Competition.title, Competition.publication_state)
        .join(Competition, cast(Competition.id, String) == AuditEvent.target_id)
        .where(AuditEvent.action == "competition.reread", AuditEvent.created_at >= since)
        .order_by(AuditEvent.created_at.desc())
    ).all()
    out: list[dict] = []
    for at, data, cid, title, state in rows:
        if not out or out[-1]["started_at"] - at > ROUND_GAP:
            out.append({"type": "reread", "at": at, "started_at": at, "pages": 0, "items": {}})
        g = out[-1]
        g["started_at"] = at
        g["pages"] += 1
        if fields := sorted(data.get("changed") or {}):
            item = g["items"].setdefault(
                cid, {"competition_id": str(cid), "title": title, "state": state, "outcome": "updated", "fields": []}
            )
            item["fields"] = sorted({*item["fields"], *fields})
    for g in out:
        g["items"] = list(g["items"].values())
    return out


STAFF_ACTIONS = (
    "competition.state_changed", "competition.edited", "competition.pinned", "competition.unpinned",
    "competition.merged", "competition.split", "review.%", "job.retried", "source.%", "report.%", "claim.%",
)  # fmt: skip


def staff(db: Session, since: datetime, limit: int = 12) -> list[dict]:
    """Decisions people made, several on one competition in a row told once."""
    match = or_(*(AuditEvent.action.like(a) if "%" in a else AuditEvent.action == a for a in STAFF_ACTIONS))
    rows = db.execute(
        select(AuditEvent, User.email)
        .outerjoin(User, User.id == AuditEvent.actor_id)
        .where(match, AuditEvent.actor_id.is_not(None), AuditEvent.created_at >= since)
        .order_by(AuditEvent.created_at.desc())
        .limit(limit * 6)
    ).all()
    ids = {uuid.UUID(e.target_id) for e, _ in rows if e.target_type == "competition" and e.target_id}
    titles = (
        dict(db.execute(select(Competition.id, Competition.title).where(Competition.id.in_(ids))).all()) if ids else {}
    )
    out: list[dict] = []
    for e, email in rows:
        cid = uuid.UUID(e.target_id) if e.target_type == "competition" and e.target_id else None
        cid = cid if cid in titles else None
        prev = out[-1] if out else None
        near = prev and prev["started_at"] - e.created_at <= ROUND_GAP
        if near and (prev["competition_id"] == str(cid) if cid else not prev["competition_id"]):
            prev["actions"][e.action] = prev["actions"].get(e.action, 0) + 1
            prev["started_at"] = e.created_at
            continue
        if len(out) == limit:
            break
        out.append(
            {
                "type": "staff",
                "at": e.created_at,
                "started_at": e.created_at,
                "actions": {e.action: 1},
                "by": (email or "").partition("@")[0],
                "competition_id": str(cid) if cid else None,
                "title": titles.get(cid),
            }
        )
    return out


def changes(db: Session, since: datetime, limit: int = 8) -> list[dict]:
    """What organizers changed on their pages that a student should hear about (deadline, rules, team size); a change a
    moderator typed is told as their edit instead."""
    rows = db.execute(
        select(CompetitionChange, Competition.title)
        .join(Competition, Competition.id == CompetitionChange.competition_id)
        .join(FieldValue, FieldValue.id == CompetitionChange.field_value_id)
        .where(
            CompetitionChange.is_significant,
            FieldValue.origin == "extracted",
            CompetitionChange.detected_at >= since,
        )
        .order_by(CompetitionChange.detected_at.desc())
        .limit(limit * 4)
    ).all()
    out: dict[tuple, dict] = {}
    for c, title in rows:
        e = out.setdefault(
            (c.competition_id, c.detected_at.date()),
            {
                "type": "change",
                "at": c.detected_at,
                "kinds": [],
                "competition_id": str(c.competition_id),
                "title": title,
            },
        )
        if c.kind not in e["kinds"]:
            e["kinds"].append(c.kind)
    return list(out.values())[:limit]


def recent(db: Session, now: datetime, days: int = 14) -> list[dict]:
    """The activity feed, latest first. The last source rounds always show, however long ago they were."""
    since = now - timedelta(days=days)
    events = [*rounds(db), *rereads(db, since), *staff(db, since), *changes(db, since)]
    return sorted(events, key=lambda e: e["at"], reverse=True)
