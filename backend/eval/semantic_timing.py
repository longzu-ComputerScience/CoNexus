"""Time the parser and extractor on recorded public responses without network access."""

import argparse
import hashlib
import json
import statistics
import time
import tracemalloc
from datetime import date
from pathlib import Path

from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import FetchResult
from conexus.ingestion.parse import parse
from eval.common import write_result


def parse_and_extract(response):
    parsed = parse(response)
    extract_all(parsed, reference=date(2026, 12, 7), institutions=[])


def measure(capture, cache):
    results = []
    for row in capture["cases"]:
        if not row["sha256"]:
            continue
        key = hashlib.sha256(row["url"].encode()).hexdigest()
        prefix = cache / key[:2] / key
        raw = prefix.with_suffix(".bin").read_bytes()
        assert hashlib.sha256(raw).hexdigest() == row["sha256"]
        meta = json.loads(prefix.with_suffix(".json").read_text(encoding="utf8"))
        response = FetchResult(row["url"], meta["final_url"], meta["status"], meta["content_type"], raw)

        parse_and_extract(response)
        timings = []
        for _ in range(5):
            start = time.perf_counter()
            parse_and_extract(response)
            timings.append(round((time.perf_counter() - start) * 1000, 2))
        tracemalloc.start()
        try:
            parse_and_extract(response)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        results.append(
            {
                "key": row["key"],
                "sha256": row["sha256"],
                "median_ms": statistics.median(timings),
                "warm_ms": timings,
                "peak_python_bytes": peak,
            }
        )
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    write_result(args.out, {"runs": measure(json.loads(args.capture.read_text(encoding="utf8")), args.cache)})
