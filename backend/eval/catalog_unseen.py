"""Run newly labelled public notices through the worker in a disposable local database."""

import argparse
import hashlib
import json
import os
import time
import uuid
from collections import Counter
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url

from alembic import command
from conexus import jobs
from conexus.assistant.service import direct
from conexus.assistant.tools import Ctx
from conexus.competitions.awards import award_tiers
from conexus.config import get_settings
from conexus.db import get_engine, session_factory
from conexus.ingestion.fetch import BlockedByPolicy, Fetcher, FetchError
from conexus.ingestion.pipeline import submit_url
from conexus.main import app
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
    if value is None or value == "" or value == [] or value == {}:
        return "missing"
    return "match" if all(fold(part) in fold(str(value)) for part in fragment_list) else "review"


class PairedFetch(Fetcher):
    """Replay the measured network boundary, including refusals. A cache miss cannot go online."""

    def __init__(self, previous):
        super().__init__()
        self.rows = {row["url"]: row for row in previous["cases"]}

    def get(self, url, **kwargs):
        row = self.rows.get(url)
        if not row:
            raise FetchError("outside fixed evaluation source set", permanent=True)
        if not row["sha256"]:
            if row["error"] and "robots.txt" in row["error"]:
                raise BlockedByPolicy(row["error"])
            raise FetchError(
                row["error"] or "original fetch failed", permanent=row["job"] == "failed", status=row["http"]
            )
        paths = self._cache_paths(url)
        if not paths or not all(p.is_file() for p in paths):
            raise ValueError("paired input missing")
        result = super().get(url, use_cache=True)
        if hashlib.sha256(result.body).hexdigest() != row["sha256"]:
            raise ValueError("paired input changed")
        return result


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
                    reliability=case.get("reliability", "official"),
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
        client = TestClient(app)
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
            detail = client.get(f"/api/competitions/{comp.slug}?compact=true") if comp else None
            public = detail.json() if detail is not None and detail.status_code == 200 else {}
            projection = {
                **public,
                "registration_deadline": public.get("deadline"),
                "registration_opens_on": public.get("opens_on"),
            }
            public_checks = {k: verdict(v, projection.get(k), usable=bool(public)) for k, v in case["expected"].items()}
            question = case.get("assistant")
            qa = None
            if question:
                is_public = comp and comp.publication_state in ("published", "disputed")
                answer = direct(Ctx(db, None, comp.slug), question["question"])["answer"] if is_public else None
                qa = {
                    "verdict": verdict(question["contains"], answer, usable=bool(is_public)),
                    "answer": answer,
                }
            rows.append(
                {
                    "key": case["key"],
                    "url": doc.url,
                    "state": doc.state,
                    "classification": doc.classification,
                    "section_candidates": (doc.extraction or {}).get("section_candidates", {}),
                    "classification_reasons": doc.classification_reasons,
                    "resolution": doc.match_method,
                    "job_id": str(job.id),
                    "decision": job.result,
                    "sha256": bytes(doc.content_hash).hex() if doc.content_hash else None,
                    "http": doc.http_status,
                    "job": job.status,
                    "attempts": job.attempts,
                    "error": doc.error,
                    "seconds": timings.get(str(doc.id)),
                    "slug": comp.slug if comp else None,
                    "publication": comp.publication_state if comp else None,
                    "checks": checks,
                    "public_checks": public_checks,
                    "public_deadline": projection.get("registration_deadline"),
                    "public_title": public.get("title"),
                    "detail_http": detail.status_code if detail is not None else None,
                    "indexed": bool(comp.search_document) if comp else False,
                    "evidence": {k: fields[k].get("evidence") for k in checks if k in fields},
                    "assistant": qa,
                }
            )
        client.close()
        return {
            "cases": rows,
            "field_checks": dict(Counter(c["verdict"] for row in rows for c in row["checks"].values())),
            "records_created": len(db.scalars(select(Competition.id)).all()),
            "assistant_calls_to_provider": 0,
        }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True)
    ap.add_argument("--gold", default="catalog_unseen.json")
    ap.add_argument("--cache-dir", default="", help="Private local response cache for paired runs")
    ap.add_argument("--paired-with", type=Path, help="Replay response bytes and recorded fetch failures")
    ap.add_argument(
        "--accept-sections", action="store_true", help="Evaluate candidate fields in this disposable database"
    )
    args = ap.parse_args()
    url = make_url(get_settings().database_url)
    if url.host not in ("127.0.0.1", "localhost", "::1") or url.database != "conexus":
        raise SystemExit("catalog evaluation requires a verified local conexus database")
    cases = load_gold(args.gold)
    name = f"conexus_catalog_eval_{uuid.uuid4().hex[:8]}"
    admin = create_engine(url, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f"CREATE DATABASE {name}"))
    try:
        os.environ["CONEXUS_DATABASE_URL"] = url.set(database=name).render_as_string(hide_password=False)
        os.environ["CONEXUS_EMBEDDINGS_ENABLED"] = "false"
        os.environ["CONEXUS_FETCH_CACHE_DIR"] = args.cache_dir
        os.environ["CONEXUS_SECTION_EXTRACTION_MODE"] = "accept" if args.accept_sections else "shadow"
        get_settings.cache_clear()
        command.upgrade(Config("alembic.ini"), "head")
        original = json.loads(args.paired_with.read_text(encoding="utf8")) if args.paired_with else None
        frozen = PairedFetch(original) if original else None
        try:
            with patch("conexus.ingestion.pipeline.fetcher", return_value=frozen) if frozen else nullcontext():
                result = evaluate(cases)
        finally:
            if frozen:
                frozen.close()
        result["network"] = "recorded responses and errors" if original else "live or specified response cache"
        write_result(args.out, result)
        print(result["field_checks"])
    finally:
        get_engine().dispose()
        with admin.connect() as conn:
            conn.execute(text(f"DROP DATABASE {name}"))
        admin.dispose()


if __name__ == "__main__":
    main()
