"""Frozen document benchmark: current rules vs evidence-grounded semantic reading vs hybrid.

    python -m eval.semantic_dossier --split heldout [--reuse results.json | --call-model] [--out name.json]

Only --call-model allows provider requests.
Source pages come from the local cache and each page's SHA-256 is checked against the gold file once recorded.
Every method is scored on the same bytes, reference date and labels (eval/gold/semantic_dossier.json). The model's
validated output is stored in the result so a run can be re-scored without new model calls (--reuse).

Eligibility is scored through the production engine (conexus.matching.eligibility.check_person) for three fixed
personas, so a better reading only counts when it changes a decision.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import time
from collections import Counter
from datetime import date
from pathlib import Path

from conexus.assistant.providers import ProviderError, build
from conexus.competitions.awards import award_tiers
from conexus.config import get_settings
from conexus.ingestion import semantic
from conexus.ingestion.extract import Extraction, extract_all
from conexus.ingestion.fetch import Fetcher, FetchError, FetchResult
from conexus.ingestion.parse import parse
from conexus.matching.eligibility import PersonFacts, check_person
from conexus.seed import DATA
from conexus.text import fold
from eval.common import write_result

GOLD = Path(__file__).parent / "gold" / "semantic_dossier.json"
REFERENCE_TODAY = date(2026, 12, 7)


def cached(url: str) -> tuple[FetchResult, str]:
    replay = Fetcher(cache="replay")
    try:
        response = replay.get(url)
        return response, hashlib.sha256(response.body).hexdigest()
    finally:
        replay.close()


def persona_facts(p: dict) -> PersonFacts:
    import uuid

    born = date(REFERENCE_TODAY.year - p["age"], 1, 1)
    return PersonFacts(
        user_id=uuid.uuid4(),
        institution_id=uuid.uuid5(uuid.NAMESPACE_URL, p["institution"]),
        institution_name=p["institution"],
        institution_city=p["city"],
        city=p["city"],
        study_year=p["study_year"],
        disciplines=p["disciplines"],
        student_verified=False,
        date_of_birth=born,
    )


# ------------------------------------------------------------------------------------------------- method outputs
def lead_overview(text: str) -> str | None:
    """Extractive baseline: the first paragraph that reads like a description of the competition."""
    for para in re.split(r"\n+", text[:4000]):
        para = para.strip()
        if 120 <= len(para) <= 700 and re.search(r"cuộc thi|competition|contest|hội thi|giải thưởng", para, re.I):
            return para
    return None


def view(ex: Extraction) -> dict:
    """What the product would show, from one extraction."""
    f = {k: v.value for k, v in ex.fields.items()}
    deadline = (f.get("registration_deadline") or {}).get("date")
    links = [x["url"] for x in f.get("entry_forms") or []] + (
        [f["registration_url"]] if f.get("registration_url") else []
    )
    links += [r["resource_url"] for r in ex.rounds if r.get("resource_url")]
    for r in ex.rounds:
        links += [x["url"] for x in r.get("resources") or []]
    tiers = (f.get("prize_breakdown") or {}).get("tiers") or award_tiers(f.get("prize_text"))
    return {
        "overview": f.get("overview"),
        "eligibility": ex.eligibility,
        "deadline": deadline,
        "opens": f.get("registration_opens_on"),
        "round_dates": sorted({str(d) for r in ex.rounds for d in (r.get("starts_on"), r.get("ends_on")) if d}),
        "rounds": [
            {k: str(v) if isinstance(v, date) else v for k, v in r.items() if k != "evidence"} for r in ex.rounds
        ],
        "links": links,
        "prize_tiers": len(tiers),
        "deliverables": bool(f.get("deliverables")) or any(r.get("deliverables") for r in ex.rounds),
        "judging": bool(f.get("judging_criteria")),
    }


# ---------------------------------------------------------------------------------------------------------- scores
def score(doc: dict, v: dict, personas: dict, page_n: str) -> dict:
    s: dict = {}
    ov = v["overview"]
    s["overview_present"] = bool(ov)
    if ov:
        hit = [any(fold(k) in fold(ov) for k in point) for point in doc["overview_points"]]
        s["overview_coverage"] = round(sum(hit) / len(hit), 3)
        s["overview_problems"] = semantic.overview_problems(ov, page_n, fold(page_n))
        s["overview_len"] = len(ov)
    else:
        s["overview_coverage"] = 0.0
    verdicts = {}
    for pid, expected in doc["personas"].items():
        res = check_person(v["eligibility"], persona_facts(personas[pid]), today=REFERENCE_TODAY)
        ok = expected if isinstance(expected, list) else [expected]
        got = res.status
        if got in ok:
            outcome = "correct"
        elif got == "eligible":
            outcome = "false_eligible"
        elif got == "ineligible":
            outcome = "false_ineligible"
        else:
            gaps = {r.gap for r in res.rules if r.status == "unknown"}
            outcome = "unknown_" + (
                "source" if not res.rules_stated else "self_check" if "organizer" in gaps else "profile"
            )
        verdicts[pid] = {"expected": ok, "got": got, "outcome": outcome}
    s["eligibility"] = verdicts
    for k in ("deadline", "opens"):
        if doc.get(k) is not None or k == "deadline":
            s[k] = (
                "correct"
                if v[k] == doc.get(k)
                else "missed"
                if v[k] is None
                else "invented"
                if doc.get(k) is None
                else "wrong"
            )
    gold_rounds = set(doc.get("rounds") or [])
    pred = set(v["round_dates"])
    s["round_recall"] = round(len(gold_rounds & pred) / len(gold_rounds), 3) if gold_rounds else None
    allowed = gold_rounds | {doc.get("deadline"), doc.get("opens")}
    s["round_dates_unlabelled"] = sorted(pred - allowed - {None})
    gold_links = doc.get("registration") or []
    s["registration_recall"] = (
        round(sum(any(g in u for u in v["links"]) for g in gold_links) / len(gold_links), 3) if gold_links else None
    )
    if doc.get("prize_tiers") is not None:
        s["prize_tiers"] = "correct" if v["prize_tiers"] == doc["prize_tiers"] else f"{v['prize_tiers']}"
    for k in ("deliverables", "judging"):
        if doc.get(k) is not None:
            s[k] = "tp" if v[k] and doc[k] else "fp" if v[k] else "fn" if doc[k] else "tn"
    return s


def summarise(rows: list[dict], method: str) -> dict:
    sc = [r["scores"][method] for r in rows if method in r["scores"]]
    n = len(sc)
    out: dict = {"documents": n}
    if not n:
        return out
    out["overview_present"] = sum(s["overview_present"] for s in sc)
    out["overview_coverage_mean"] = round(sum(s["overview_coverage"] for s in sc) / n, 3)
    out["overview_with_problems"] = sum(bool(s.get("overview_problems")) for s in sc)
    out["overview_publishable"] = sum(s["overview_present"] and not s.get("overview_problems") for s in sc)
    el = Counter(v["outcome"] for s in sc for v in s["eligibility"].values())
    out["eligibility"] = dict(el)
    for k in ("deadline", "opens", "prize_tiers"):
        out[k] = dict(Counter(s[k] for s in sc if k in s))
    rr = [s["round_recall"] for s in sc if s["round_recall"] is not None]
    out["round_recall_mean"] = round(sum(rr) / len(rr), 3) if rr else None
    out["round_dates_unlabelled"] = sum(len(s["round_dates_unlabelled"]) for s in sc)
    rg = [s["registration_recall"] for s in sc if s["registration_recall"] is not None]
    out["registration_recall_mean"] = round(sum(rg) / len(rg), 3) if rg else None
    for k in ("deliverables", "judging"):
        out[k] = dict(Counter(s[k] for s in sc if k in s))
    return out


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", required=True)
    ap.add_argument("--out", help="New result file, required for live model calls")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--call-model", action="store_true", help="Explicitly allow live model requests")
    mode.add_argument("--reuse", help="earlier result file whose semantic outputs are re-scored without model calls")
    ap.add_argument("--pause", type=float, default=2.0)
    args = ap.parse_args(argv)
    if args.reuse == "":
        ap.error("--reuse needs a file")
    if args.call_model and not args.out:
        ap.error("--call-model needs a new output path")
    if args.out and (GOLD.parent.parent / "results" / args.out).exists():
        ap.error("Result already exists, specify a new --out")
    gold = json.loads(GOLD.read_text(encoding="utf-8"))
    docs = [d for d in gold["documents"] if d["split"] == args.split]
    reuse = {}
    if args.reuse is not None:
        prev = json.loads((Path(__file__).parent / "results" / args.reuse).read_text(encoding="utf-8"))
        reuse = {r["key"]: r.get("semantic") for r in prev["rows"]}
    settings = get_settings()
    provider = build(settings, "primary") if args.call_model else None
    if args.call_model and provider is None:
        ap.error("No provider configured")
    # Read the same reference data as seed_institutions without touching a configured database.
    import yaml

    institutions = [
        (r["name"], [x for x in [r.get("short_name"), *r.get("aliases", [])] if x])
        for r in yaml.safe_load((DATA / "institutions.yaml").read_text(encoding="utf-8"))
    ]
    rows, usage, errors, retries = [], [], [], []
    for d in docs:
        try:
            fetched, sha = cached(d["url"])
        except FetchError:
            errors.append({"key": d["key"], "error": "not_in_cache"})
            continue
        if d.get("sha256") and d["sha256"] != sha:
            errors.append({"key": d["key"], "error": "input_changed"})
            continue
        parsed = parse(fetched)
        ref = date.fromisoformat(d["reference"])
        page_n = semantic._n(f"{parsed.title or ''}\n{parsed.text}")
        rules_ex = extract_all(parsed, reference=ref, institutions=institutions, site_name=parsed.site_name)
        row = {"key": d["key"], "sha256": sha, "scores": {}, "views": {}}
        rv = view(rules_ex)
        row["views"]["rules"] = rv
        row["scores"]["rules"] = score(d, rv, gold["personas"], page_n)
        lead = dict(rv, overview=lead_overview(parsed.text))
        row["scores"]["lead_overview"] = score(d, lead, gold["personas"], page_n)
        sem_json = reuse.get(d["key"])
        if args.reuse and sem_json is None:
            errors.append({"key": d["key"], "error": "missing_reuse"})
        if sem_json is None and provider is not None:
            for attempt in range(4):
                try:
                    sem = semantic.read(provider, parsed, ref)
                    sem_json = sem.as_json()
                    usage.append(sem.usage)
                    time.sleep(args.pause)
                    break
                except ProviderError as e:
                    if e.kind in ("unavailable", "rate_limit", "timeout") and attempt < 3:
                        retries.append({"key": d["key"], "error": e.kind})
                        time.sleep(15 * (attempt + 1))
                        continue
                    errors.append({"key": d["key"], "error": f"llm:{e.kind}"})
                    break
        if sem_json is not None and sem_json.get("raw") and args.reuse:
            # Re-run the current validator on the stored model answer (same answer, stricter or looser checks).
            again = semantic.validate(sem_json["raw"], parsed, semantic.page_links(parsed), ref)
            if sem_json.get("overview") and not again.overview:
                again.overview = sem_json["overview"]  # a repaired overview came from a second call
            again.raw, again.usage = sem_json["raw"], sem_json.get("usage", {})
            sem_json = again.as_json()
        if sem_json is not None:
            sem = semantic.Semantic.from_json(sem_json)
            row["semantic"] = sem_json
            only = Extraction()
            semantic.apply(sem, only, institutions, policy={k: "replace" for k in semantic.DEFAULT_POLICY})
            sv = view(only)
            row["views"]["semantic"] = sv
            row["scores"]["semantic"] = score(d, sv, gold["personas"], page_n)
            hyb = extract_all(parsed, reference=ref, institutions=institutions, site_name=parsed.site_name)
            semantic.apply(sem, hyb, institutions)
            hv = view(hyb)
            row["views"]["hybrid"] = hv
            row["scores"]["hybrid"] = score(d, hv, gold["personas"], page_n)
        rows.append(row)
    result = {
        "split": args.split,
        "model": prev.get("model")
        if args.reuse
        else (f"{settings.llm_provider}:{settings.llm_model}" if provider else None),
        "prompt_version": semantic.VERSION,
        "policy": semantic.DEFAULT_POLICY,
        "summary": {m: summarise(rows, m) for m in ("rules", "lead_overview", "semantic", "hybrid")},
        "usage": {
            "calls": len(usage),
            "input_tokens": sum(u["input_tokens"] for u in usage),
            "output_tokens": sum(u["output_tokens"] for u in usage),
            "ms_max": max((u["ms"] for u in usage), default=None),
            "ms_mean": round(sum(u["ms"] for u in usage) / len(usage)) if usage else None,
        },
        "errors": errors,
        "transient_retries": retries,
        "rows": rows,
    }
    if args.out:
        write_result(args.out, result, exclusive=True)
    print(json.dumps(result["summary"], ensure_ascii=False, indent=1))
    print("usage:", result["usage"], "errors:", errors)
    return result


if __name__ == "__main__":
    main()
