"""Operational commands: `python -m conexus.cli <command>`."""

from __future__ import annotations

import argparse
import getpass
import json
import logging
import socket
import sys

from sqlalchemy import select

import conexus.ingestion.pipeline  # noqa: F401
import conexus.tasks  # noqa: F401
from conexus import jobs
from conexus.config import get_settings
from conexus.db import session_factory
from conexus.models import Competition, Source
from conexus.seed import seed_all
from conexus.worker import run_one


def cmd_seed(_args) -> None:
    with session_factory()() as db:
        print(json.dumps(seed_all(db)))


def cmd_sync(args) -> None:
    with session_factory()() as db:
        q = select(Source).where(Source.status == "active", Source.access_method != "manual")
        if args.source:
            q = select(Source).where(Source.key.in_(args.source))
        n = 0
        for src in db.scalars(q):
            n += jobs.enqueue(
                db,
                "source.sync",
                {"source_id": str(src.id)},
                dedupe_key=f"sync:{src.id}",
                priority=jobs.SOURCE_SYNC_PRIORITY,
            )
        db.commit()
        print(f"queued {n} source syncs")


def cmd_run_jobs(args) -> None:
    """Drain the queue in the foreground (setup, CI, debugging). Respects crawl delays."""
    worker_id = f"cli:{socket.gethostname()}"
    done = 0
    with session_factory()() as db:
        jobs.recover_stale(db)
        while args.max is None or done < args.max:
            job = jobs.claim(db, worker_id, kinds=args.kind or None)
            if job is None:
                break
            run_one(db, job)
            done += 1
    print(f"ran {done} jobs")


def cmd_reindex(_args) -> None:
    from conexus.competitions.service import refresh_search

    with session_factory()() as db:
        comps = db.scalars(select(Competition)).all()
        for c in comps:
            refresh_search(db, c)
        db.commit()
        print(f"reindexed {len(comps)} competitions")


def cmd_reprocess(args) -> None:
    """Re-run extraction for fetched documents (e.g. after improving rules). --reset first removes everything that
    ingestion derived (competitions created by ingestion, field history, review items). Not allowed in production."""
    from sqlalchemy import delete, update

    from conexus.config import get_settings
    from conexus.ingestion.classify import classify
    from conexus.models import FieldValue, ReviewItem, SourceDocument

    if args.reset and get_settings().env == "production":
        raise SystemExit("refusing to reset ingestion data in production")
    with session_factory()() as db:
        if args.reset:
            db.execute(update(SourceDocument).values(competition_id=None, match_score=None, match_method=None))
            db.execute(
                delete(ReviewItem).where(
                    ReviewItem.kind.in_(
                        ("duplicate_candidate", "field_conflict", "low_confidence", "extraction_failed")
                    )
                )
            )
            db.execute(delete(FieldValue).where(FieldValue.origin == "extracted"))
            db.execute(delete(Competition).where(Competition.data_origin == "ingested"))
            db.commit()
        n = 0
        current = select(SourceDocument).where(
            SourceDocument.superseded_at.is_(None), SourceDocument.url.not_like("submission:%")
        )
        for doc in db.scalars(current):
            if doc.fetched_at is None:
                pre = classify(doc.title or "", "")
                if pre.label in ("scholarship", "recruitment", "event", "other") and pre.score >= 4.0:
                    doc.classification, doc.classification_score = pre.label, pre.score
                    continue
            n += jobs.enqueue(
                db,
                "document.process",
                {"document_id": str(doc.id), "reprocess": True},
                dedupe_key=f"doc:{doc.id}",
                priority=60,
            )
        db.commit()
        print(f"queued {n} documents")


def cmd_reread_fields(_args) -> None:
    """Queue the re-read of values an older version of a field's rule produced, and of pages read before a field's
    rule existed (see ingestion/reread.py). The worker runs the same plan daily; this queues it now. Model-free;
    organizer and moderator values are kept."""
    from conexus.ingestion.reread import plan

    with session_factory()() as db:
        print(plan(db))


def cmd_repair_field_states(args) -> None:
    """Report, and with --apply fix, accepted field values that no longer match the competition's current value
    (older re-reads of a page that were not superseded when the value changed). Values themselves are untouched."""
    from collections import Counter

    from conexus.ingestion.reconcile import stale_accepted

    with session_factory()() as db:
        per_field: Counter[str] = Counter()
        comps = 0
        for comp in db.scalars(select(Competition)):
            rows = stale_accepted(db, comp)
            if rows:
                comps += 1
            for fv in rows:
                per_field[fv.field_name] += 1
                if args.apply:
                    fv.state = "superseded"
        print(f"{sum(per_field.values())} stale accepted rows in {comps} competitions: {dict(per_field)}")
        if args.apply:
            db.commit()
            print("marked superseded")
        else:
            print("dry run; pass --apply to fix")


def poster_counts(db) -> dict:
    """Cover images of live competitions by status. Definitions (also in docs/evaluation.md):
    official = supplied by the organiser in CoNexus; approved = reuse permission recorded by a moderator;
    auto_approved = covered by a source-level permission an admin recorded; preview = the source page's own preview
    image, shown as our copy after the automatic check (preview_auto) or a moderator's (preview_moderator), with
    preview_shown counting those whose copy exists; pending = candidate found on a source page, not shown; declined
    = candidate rejected by a moderator; unavailable = no candidate at all."""
    from collections import Counter

    from conexus.competitions import image_relevance

    live = select(Competition).where(Competition.publication_state.in_(("published", "disputed")))
    comps = db.scalars(live).all()
    shared = Counter(c.image_url for c in comps if c.image_url)
    status: Counter[str] = Counter()
    kinds: Counter[str] = Counter()
    for c in comps:
        basis = c.image_rights_basis or ""
        if not c.image_url:
            status["unavailable"] += 1
        elif c.image_rights == "organizer_provided":
            status["official"] += 1
        elif c.image_rights == "permission_granted":
            status["auto_approved" if basis.startswith("source_policy:") else "approved"] += 1
        elif c.image_rights == "source_preview":
            status["preview_moderator" if basis.endswith(":moderator") else "preview_auto"] += 1
            status["preview_shown"] += c.image_cached_at is not None
        elif c.image_rights == "rejected":
            status["declined"] += 1
        else:
            status["pending"] += 1
        if c.image_url and c.image_rights == "unreviewed":
            a = image_relevance.assess(
                c.image_url, title=c.title, edition_year=c.edition_year, shared_by=shared[c.image_url]
            )
            kinds[a.kind] += 1
    return {"live_competitions": len(comps), "status": dict(status), "pending_by_likely_kind": dict(kinds)}


def cmd_poster_previews(args) -> None:
    """Queue the source-preview check for every unreviewed candidate that passes it (the worker fetches, checks the
    pixels and makes the copies). For candidates found before source previews existed; new ones are queued by
    ingestion. A candidate already checked for its current address is skipped unless --again."""
    import json
    from collections import Counter

    from conexus import jobs
    from conexus.competitions import posters
    from conexus.models import Job

    with session_factory()() as db:
        if args.rerender:
            # After a change of rendition sizes: new copies (and new versioned URLs) for every image shown. The old
            # copies stay in place until the new ones are stored, so nothing disappears meanwhile.
            shown = db.scalars(select(Competition).where(Competition.image_cached_at.isnot(None))).all()
            for c in shown:
                jobs.enqueue(
                    db,
                    "posters.render",
                    {"competition_id": str(c.id), "url": c.image_url},
                    dedupe_key=f"poster:{c.id}",
                )
            if not args.dry_run:
                db.commit()
            print(f"re-render queued for {len(shown)} images")
            return
        tried = {
            (j.payload or {}).get("competition_id"): (j.payload or {}).get("url")
            for j in db.scalars(select(Job).where(Job.kind == "posters.render"))
        }
        why: Counter[str] = Counter()
        for c in db.scalars(select(Competition).where(Competition.image_rights == "unreviewed")):
            reason = posters.preview_check(db, c)
            if reason is None and not args.again and tried.get(str(c.id)) == c.image_url:
                reason = "already checked"
            why[reason or "queued"] += 1
            if reason is None and not args.dry_run:
                jobs.enqueue(
                    db,
                    "posters.render",
                    {"competition_id": str(c.id), "url": c.image_url},
                    dedupe_key=f"poster:{c.id}",
                )
        if not args.dry_run:
            db.commit()
        print(json.dumps(dict(why.most_common()), indent=2, ensure_ascii=False))


def cmd_poster_report(_args) -> None:
    import json

    with session_factory()() as db:
        print(json.dumps(poster_counts(db), indent=2, ensure_ascii=False))


def cmd_submit_seeds(args) -> None:
    """Submit the curated seed URLs (or a given file) through the normal submission pipeline."""
    from pathlib import Path

    from conexus.ingestion.pipeline import submit_url

    path = Path(args.file) if args.file else Path(__file__).parent / "data" / "seed_urls.txt"
    urls = [ln.strip() for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]
    with session_factory()() as db:
        for url in urls:
            submit_url(db, url, None)
        db.commit()
    print(f"submitted {len(urls)} urls")


def cmd_enrich_catalog(args) -> None:
    """Queue a bounded batch of reviewed official documents against known local editions."""
    from pathlib import Path
    from urllib.parse import urlsplit

    from sqlalchemy.engine import make_url

    from conexus.competitions.service import FIELD_NAMES
    from conexus.ingestion import supplements
    from conexus.ingestion.fetch import normalize_url
    from conexus.ingestion.pipeline import source_for_url
    from conexus.models import SourceDocument

    db_url = make_url(get_settings().database_url)
    if db_url.host not in ("localhost", "127.0.0.1", "::1") or db_url.database != "conexus":
        raise SystemExit("catalog enrichment requires the local conexus database")
    entries = json.loads(Path(args.file).read_text(encoding="utf-8"))
    if not isinstance(entries, list) or not 1 <= len(entries) <= 24:
        raise SystemExit("provide 1–24 reviewed documents per batch")
    with session_factory()() as db:
        queued = 0
        seen = set()
        for entry in entries:
            url = normalize_url(entry["url"])
            if urlsplit(url).scheme != "https" or url in seen:
                raise SystemExit("each reviewed source needs a unique HTTPS URL")
            seen.add(url)
            source = source_for_url(db, url)
            match = {k: entry[k] for k in ("slug", "source", "identity", "fields")}
            match.update(kind=entry.get("kind", "notice"), milestones=bool(entry.get("milestones")))
            if match["kind"] == "reviewed_pdf":
                match.update(year=entry.get("year"), sha256=entry.get("sha256"))
                if not supplements.reviewed(url, match) or "verified_excerpt" in entry:
                    raise SystemExit("unreviewed PDF or altered scope")
            if "verified_excerpt" in entry:
                match.update(verified_excerpt=entry["verified_excerpt"], verified_title=entry["verified_title"])
            if (
                not source
                or source.key != match["source"]
                or source.reliability != "official"
                or source.status != "active"
                or source.permission == "prohibited"
                or (source.permission == "manual_only" and match["kind"] != "reviewed_pdf")
                or not set(match["fields"]) <= FIELD_NAMES - {"title", "categories", "disciplines"}
                or not match["fields"]
                or len(match["identity"]) < 8
                or match["kind"] not in ("notice", "final_report", "reviewed_pdf")
            ):
                raise SystemExit(f"unverified source or scope for {match['slug']}")
            competition = db.scalar(select(Competition).where(Competition.slug == match["slug"]))
            if competition is None:
                raise SystemExit(f"unknown local edition {match['slug']}")
            doc = db.scalar(
                select(SourceDocument).where(SourceDocument.url == url, SourceDocument.superseded_at.is_(None))
            )
            if doc is None:
                doc = SourceDocument(url=url, source_id=source.id)
                db.add(doc)
                db.flush()
            if doc.source_id != source.id or doc.competition_id not in (None, competition.id):
                raise SystemExit("existing document has a different source or competition")
            queued += jobs.enqueue(
                db,
                "document.process",
                {"document_id": str(doc.id), "catalog_match": match, "reprocess": args.reprocess},
                dedupe_key=f"doc:{doc.id}",
                priority=20,
            )
        db.commit()
    print(f"queued {queued}/{len(entries)} reviewed documents")


def cmd_catalog_gaps(args) -> None:
    """Queue one catalog.enrich run now (the scheduler runs it daily when semantic reading is on); the worker does
    the work and stores the plan on the job. --dry-run plans without queueing any document."""
    import time

    payload = {"limit": args.limit, "dry_run": args.dry_run}
    with session_factory()() as db:
        ok = jobs.enqueue(db, "catalog.enrich", payload, dedupe_key=f"catalog.enrich:manual:{int(time.time())}")
        db.commit()
    print("queued catalog.enrich" if ok else "a catalog.enrich run is already queued")


def cmd_dev_fixtures(_args) -> None:
    from conexus.devdata import load

    with session_factory()() as db:
        print(json.dumps(load(db), ensure_ascii=False, indent=1))


def cmd_create_admin(args) -> None:
    from conexus.services.accounts import create_user

    password = args.password or getpass.getpass("Password: ")
    with session_factory()() as db:
        user = create_user(db, email=args.email, password=password, display_name=args.name, role="admin", verified=True)
        db.commit()
        print(f"admin {user.email} created")


def main(argv: list[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="conexus")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("seed").set_defaults(fn=cmd_seed)
    s = sub.add_parser("sync")
    s.add_argument("--source", action="append")
    s.set_defaults(fn=cmd_sync)
    r = sub.add_parser("run-jobs")
    r.add_argument("--max", type=int)
    r.add_argument("--kind", action="append")
    r.set_defaults(fn=cmd_run_jobs)
    sub.add_parser("reindex").set_defaults(fn=cmd_reindex)
    rp = sub.add_parser("reprocess")
    rp.add_argument("--reset", action="store_true")
    rp.set_defaults(fn=cmd_reprocess)
    sub.add_parser("reread-fields", help="queue the re-read of values read by an older rule").set_defaults(
        fn=cmd_reread_fields
    )
    rf = sub.add_parser("repair-field-states")
    rf.add_argument("--apply", action="store_true")
    rf.set_defaults(fn=cmd_repair_field_states)
    sub.add_parser("poster-report").set_defaults(fn=cmd_poster_report)
    pp = sub.add_parser("poster-previews", help="queue the source-preview check for existing candidates")
    pp.add_argument("--dry-run", action="store_true")
    pp.add_argument("--again", action="store_true", help="also candidates already checked at their current address")
    pp.add_argument("--rerender", action="store_true", help="new copies of every image shown (after a size change)")
    pp.set_defaults(fn=cmd_poster_previews)
    ss = sub.add_parser("submit-seeds")
    ss.add_argument("--file")
    ss.set_defaults(fn=cmd_submit_seeds)
    ec = sub.add_parser("enrich-catalog")
    ec.add_argument("file")
    ec.add_argument("--reprocess", action="store_true", help="re-extract even if the fetched bytes are unchanged")
    ec.set_defaults(fn=cmd_enrich_catalog)
    cg = sub.add_parser("catalog-gaps", help="queue a bounded catalog enrichment run on the worker")
    cg.add_argument("--limit", type=int, default=10)
    cg.add_argument("--dry-run", action="store_true")
    cg.set_defaults(fn=cmd_catalog_gaps)
    sub.add_parser("dev-fixtures").set_defaults(fn=cmd_dev_fixtures)
    a = sub.add_parser("create-admin")
    a.add_argument("--email", required=True)
    a.add_argument("--name", default="Admin")
    a.add_argument("--password")
    a.set_defaults(fn=cmd_create_admin)
    args = p.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
