"""Replay a labelled field sample. Set CONEXUS_FETCH_CACHE_DIR to the private frozen input directory.

    python -m eval.fields [--gold fields_20261214.yaml] [--split development]
    python -m eval.fields --split archive  # existing local snapshots, distinct regression sample

No network, database, LLM or result file. A missing page or changed response invalidates the run.
The entry cutoff and a separately recorded submission milestone are scored independently.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from urllib.parse import urlsplit

from conexus.ingestion.extract import Extraction, extract_all
from conexus.ingestion.fetch import Fetcher, FetchError
from conexus.ingestion.parse import parse
from conexus.text import fold
from eval.common import load_gold, prf


def sample(gold: dict, split: str) -> dict:
    selected = gold.get(split)
    if split == "archive":
        dev = gold["development"]
        historical = [{**d, "sha256": d["archive_sha256"]} for d in dev["documents"] if d.get("archive_sha256")]
        selected = {**dev, "documents": historical}
    if not selected or not selected.get("documents"):
        raise ValueError(f"No frozen {split} sample")
    docs = selected["documents"]
    for key in ("url", "sha256"):
        if len({d[key] for d in docs}) != len(docs):
            raise ValueError(f"Duplicate {key} in {split}")
    if split == "heldout":
        dev = gold["development"]
        if selected["collected_on"] <= dev["collected_on"]:
            raise ValueError("Collect held-out inputs after development")
        seen = dev["documents"]
        for key in ("event", "sha256"):
            if {d[key] for d in docs}.intersection(d[key] for d in seen):
                raise ValueError(f"Development overlap by {key}")
        hosts = {urlsplit(d["url"]).hostname for d in seen}
        if any(urlsplit(d["url"]).hostname in hosts for d in docs):
            raise ValueError("Development overlap by source host")
    return selected


def link_key(url: str) -> str:
    parts = urlsplit(url)
    return (parts.hostname or "") + parts.path.rstrip("/")


def predictions(ex: Extraction) -> dict:
    values = {k: v.value for k, v in ex.fields.items()}
    team = values.get("team_size") or {}
    solo = team.get("solo")
    if solo is None and team.get("min") is not None:
        solo = team["min"] == 1
    forms = [f["url"] for f in values.get("entry_forms") or []]
    if url := values.get("registration_url"):
        forms.append(url)
    return {
        "entry_deadline": (values.get("registration_deadline") or {}).get("date"),
        "submission_deadline": min(
            (str(r["ends_on"]) for r in ex.rounds if r.get("kind") == "submission" and r.get("ends_on")),
            default=None,
        ),
        "team_min": team.get("min"),
        "team_max": team.get("max"),
        "solo": solo,
        "mode": values.get("participation_mode"),
        "venue_city": values.get("venue_city"),
        "audience": values.get("target_participants"),
        "registration_links": forms,
    }


def verdict(key: str, expected, actual) -> str:
    if expected is None or expected == []:
        return "absent" if actual is None or actual == [] else "invented"
    if actual is None or actual == []:
        return "missed"
    if key == "registration_links":
        match = {link_key(u) for u in expected} == {link_key(u) for u in actual}
    elif key == "audience":
        # Lexical coverage of the labelled conditions, not a judgement of eligibility.
        match = all(fold(cue) in fold(actual) for cue in expected)
    else:
        match = expected == actual
    return "correct" if match else "wrong"


def run(gold: dict, split: str) -> dict:
    data = sample(gold, split)
    counts = defaultdict(Counter)
    errors = []
    substitutions = distinct_cutoffs = 0
    fetcher = Fetcher(cache="replay")
    try:
        for doc in data["documents"]:
            response = fetcher.get(doc["url"])
            if not response.from_cache or hashlib.sha256(response.body).hexdigest() != doc["sha256"]:
                raise ValueError(f"Unverified replay input for {doc['event']}")
            parsed = parse(response)
            ref = parsed.published_at.date() if parsed.published_at else data["collected_on"]
            pred = predictions(extract_all(parsed, reference=ref, institutions=[], site_name=parsed.site_name))
            fields = doc["fields"]
            if fields.keys() != pred.keys():
                raise ValueError(f"Incomplete labels for {doc['event']}")
            submission = fields["submission_deadline"]
            if submission and submission != fields["entry_deadline"]:
                distinct_cutoffs += 1
                substitutions += pred["entry_deadline"] == submission
            for key, expected in fields.items():
                outcome = verdict(key, expected, pred[key])
                counts[key][outcome] += 1
                if outcome not in ("correct", "absent"):
                    errors.append([doc["event"], urlsplit(doc["url"]).hostname, key, outcome])
    finally:
        fetcher.close()
    scores = {}
    for key, c in counts.items():
        metrics = prf(c["correct"], c["invented"] + c["wrong"], c["missed"] + c["wrong"])
        scores[key] = {**c, **metrics, "accuracy": round((c["correct"] + c["absent"]) / c.total(), 3)}
    return {
        "split": split,
        "pages": len(data["documents"]),
        "events": len({d["event"] for d in data["documents"]}),
        "distinct_cutoffs": distinct_cutoffs,
        "submission_as_entry": substitutions,
        "fields": scores,
        "errors": errors,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gold", default="fields_20261214.yaml")
    parser.add_argument("--split", choices=["development", "archive", "heldout"], default="development")
    args = parser.parse_args()
    try:
        print(json.dumps(run(load_gold(args.gold), args.split), ensure_ascii=False, indent=2))
    except (FetchError, ValueError) as exc:
        parser.error(str(exc))
