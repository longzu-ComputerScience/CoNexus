"""Run newly labelled public notices through the worker in a disposable local database."""

import argparse
import os
import time
import uuid
from collections import Counter
from urllib.parse import urlsplit

from alembic.config import Config
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url

from alembic import command
from conexus import jobs
from conexus.assistant.service import direct
from conexus.assistant.tools import Ctx
from conexus.competitions.awards import award_tiers
from conexus.config import get_settings
from conexus.db import get_engine, session_factory
from conexus.ingestion.pipeline import submit_url
from conexus.models import Competition, Job, Source, SourceDocument
from conexus.seed import seed_institutions, seed_sources
from conexus.text import fold
from conexus.worker import run_one
from eval.common import load_gold, write_result


def verdict(fragment_list, value, *, usable):
    if not usable:
        return "unavailable"
    if fragment_list is None:
        return "absent_as_expected" if not value else "unexpected"
    if not value:
        return "missing"
    return "match" if all(fold(part) in fold(str(value)) for part in fragment_list) else "review"


def evaluate(cases):
    seed = session_factory()
    with seed() as db:
        seed_sources(db)
        seed_institutions(db)
        ids = {}
        for case in cases:
            host = urlsplit(case["url"]).hostname
            db.add(
                Source(
                    key=case["key"],
                    name=case["key"],
                    homepage=f"https://{host}/",
                    domain=host,
                    source_type="community",
                    access_method="manual",
                    reliability="official",
                    permission="unverified",
                )
            )
            db.flush()
            ids[case["key"]] = submit_url(db, case["url"], None).id
        db.commit()
        timings = {}
        while job := jobs.claim(db, "catalog-evaluation", kinds=["document.process"]):
            started = time.perf_counter()
            run_one(db, job)
            timings[job.payload["document_id"]] = round(time.perf_counter() - started, 3)
        rows = []
        for case in cases:
            doc = db.get(SourceDocument, ids[case["key"]])
            job = db.scalar(select(Job).where(Job.dedupe_key == f"doc:{doc.id}"))
            fields = doc.extraction.get("fields", {})
            observed = {k: item["value"] for k, item in fields.items()}
            observed["rounds"] = doc.extraction.get("rounds")
            observed["award_tiers"] = award_tiers(observed.get("prize_text"))
            checks = {
                k: {"verdict": verdict(v, observed.get(k), usable=bool(doc.extraction)), "observed": observed.get(k)}
                for k, v in case["expected"].items()
            }
            comp = db.get(Competition, doc.competition_id) if doc.competition_id else None
            question = case.get("assistant")
            qa = None
            if question:
                public = comp and comp.publication_state in ("published", "disputed")
                answer = direct(Ctx(db, None, comp.slug), question["question"])["answer"] if public else None
                qa = {
                    "verdict": verdict(question["contains"], answer, usable=bool(public)),
                    "answer": answer,
                }
            rows.append(
                {
                    "key": case["key"],
                    "url": doc.url,
                    "state": doc.state,
                    "classification": doc.classification,
                    "http": doc.http_status,
                    "job": job.status,
                    "attempts": job.attempts,
                    "error": doc.error,
                    "seconds": timings.get(str(doc.id)),
                    "slug": comp.slug if comp else None,
                    "publication": comp.publication_state if comp else None,
                    "checks": checks,
                    "assistant": qa,
                }
            )
        return {
            "cases": rows,
            "field_checks": dict(Counter(c["verdict"] for row in rows for c in row["checks"].values())),
            "records_created": len(db.scalars(select(Competition.id)).all()),
            "assistant_calls_to_provider": 0,
        }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    url = make_url(get_settings().database_url)
    if url.host not in ("127.0.0.1", "localhost", "::1") or url.database != "conexus":
        raise SystemExit("catalog evaluation requires a verified local conexus database")
    cases = load_gold("catalog_unseen.json")
    name = f"conexus_catalog_eval_{uuid.uuid4().hex[:8]}"
    admin = create_engine(url, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f"CREATE DATABASE {name}"))
    try:
        os.environ["CONEXUS_DATABASE_URL"] = url.set(database=name).render_as_string(hide_password=False)
        os.environ["CONEXUS_EMBEDDINGS_ENABLED"] = "false"
        os.environ["CONEXUS_FETCH_CACHE_DIR"] = ""
        get_settings.cache_clear()
        command.upgrade(Config("alembic.ini"), "head")
        result = evaluate(cases)
        write_result(args.out, result)
        print(result["field_checks"])
    finally:
        get_engine().dispose()
        with admin.connect() as conn:
            conn.execute(text(f"DROP DATABASE {name}"))
        admin.dispose()


if __name__ == "__main__":
    main()
