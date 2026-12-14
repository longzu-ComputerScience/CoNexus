"""Rules vs evidence-grounded LLM extraction vs hybrid, on the labelled competition pages.

    python -m eval.llm_extract --call-model [--gold documents.yaml] [--out llm_extract.dev.json] [--max-chars 12000]

For each gold page labelled `competition`: fetch (policy-respecting Fetcher, local cache), parse, run the pipeline's
rules, and ask the configured LLM (CONEXUS_LLM_PROVIDER/MODEL) for the same six fields. The model must return, for
every value, a verbatim quote from the page. A value is kept only if its quote occurs in the page text and the
quote actually contains the value (the day and month of a date, the digits of a time or team size, a mode or fee
keyword); otherwise it is counted as "unsupported" and dropped. The model is never asked to guess.

Hybrid = the rules' value when the rules found one, else the LLM's verified value. Nothing is written to the database.
The prompt was written once and frozen on the dev file; the held-out file is run once, afterwards, without changes.
"""

from __future__ import annotations

import argparse
import json
import re
import time
import unicodedata
from collections import Counter
from datetime import date

from conexus.assistant.providers import ProviderError, build
from conexus.config import get_settings
from conexus.ingestion.extract import extract_all
from conexus.ingestion.fetch import Fetcher, FetchError
from conexus.ingestion.parse import parse
from eval.common import RESULTS, load_gold, write_result
from eval.documents import FIELDS, _norm, predicted_fields

SYSTEM = """You extract facts about a student competition from one web page. Answer with JSON only.
Rules:
- Use only what the page text states. If the page does not state a fact, return null for it. Never guess, never
  compute, never use outside knowledge.
- For every non-null value give "quote": a short passage copied character for character from the page that states it.
- deadline: the last date to register or submit an entry (not the event date, not a round's dates unless it is the
  registration/submission round). Format YYYY-MM-DD. If the page writes the date without a year, use the year of the
  page's own dates (the page reference date is given).
- deadline_time: HH:MM only if the page states a time for that deadline.
- team_min, team_max: allowed team size as integers ("cá nhân hoặc nhóm tối đa 5" -> 1 and 5).
- mode: online, offline or hybrid, for how the competition rounds take place.
- fee: free or paid, only if the page says whether participation costs money.
Output: {"deadline": {"value": ..., "quote": ...} | null, "deadline_time": ..., "team_min": ..., "team_max": ...,
"mode": ..., "fee": ...}"""

MODE_WORDS = {
    "online": ("online", "trực tuyến", "truc tuyen", "virtual"),
    "offline": ("offline", "trực tiếp", "truc tiep", "tại", "in-person", "in person", "on-site"),
    "hybrid": ("hybrid", "kết hợp", "ket hop", "online", "trực tuyến"),
}
FEE_WORDS = {
    "free": ("miễn phí", "mien phi", "free", "không thu", "không mất phí", "no fee", "0đ", "0 đ"),
    "paid": ("phí", "lệ phí", "fee", "vnd", "vnđ", "đồng", "usd"),
}


def _n(text: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text or "")).strip().lower()


def _json(text: str) -> dict | None:
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        m = re.search(r"\{.*\}", text, re.S)
        try:
            data = json.loads(m.group(0)) if m else None
        except ValueError:
            return None
    return data if isinstance(data, dict) else None


def _supports(field: str, value, quote: str) -> bool:
    """Does the quote state this value? Cheap checks, deliberately strict."""
    q = _n(quote)
    if field == "deadline":
        try:
            d = date.fromisoformat(str(value))
        except ValueError:
            return False
        day = rf"(?<!\d)0?{d.day}(?!\d)"
        month = rf"(?<!\d)0?{d.month}(?!\d)"
        return bool(re.search(day, q)) and (bool(re.search(month, q)) or "tháng" in q)
    if field == "deadline_time":
        m = re.fullmatch(r"(\d{1,2}):(\d{2})", str(value))
        return bool(m) and str(int(m.group(1))) in q
    if field in ("team_min", "team_max"):
        return isinstance(value, int) and (str(value) in q or (value == 1 and ("cá nhân" in q or "individual" in q)))
    if field == "mode":
        return any(w in q for w in MODE_WORDS.get(str(value), ()))
    if field == "fee":
        return any(w in q for w in FEE_WORDS.get(str(value), ()))
    return False


def llm_fields(provider, text: str, reference: date, max_chars: int) -> tuple[dict, Counter, dict]:
    """(verified values, verdict counts per check, usage)."""
    prompt = f"Page reference date: {reference.isoformat()}\n\nPage text:\n{text[:max_chars]}"
    t0 = time.perf_counter()
    turn = provider.call(SYSTEM, provider.start([{"role": "user", "content": prompt}]), [], 600)
    usage = {
        "input_tokens": turn.input_tokens,
        "output_tokens": turn.output_tokens,
        "ms": (time.perf_counter() - t0) * 1000,
    }
    data = _json(turn.text) or {}
    page = _n(text)
    out, checks = {}, Counter()
    for k in FIELDS:
        item = data.get(k)
        if not isinstance(item, dict) or item.get("value") in (None, ""):
            out[k] = None
            continue
        value, quote = item.get("value"), str(item.get("quote") or "")
        if k in ("team_min", "team_max"):
            try:
                value = int(value)
            except (TypeError, ValueError):
                value = None
        if k == "deadline_time" and isinstance(value, str):
            value = value[:5]
        if value is None or len(quote.strip()) < 4 or _n(quote) not in page:
            checks["quote_not_in_page"] += 1
            out[k] = None
        elif not _supports(k, value, quote):
            checks["quote_does_not_state_value"] += 1
            out[k] = None
        else:
            checks["verified"] += 1
            out[k] = value
    return out, checks, usage


def verdict(g, p) -> str:
    if g == p:
        return "correct" if g is not None else "correct_null"
    if g is None:
        return "invented"
    return "missed" if p is None else "wrong"


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gold", default="documents.yaml")
    ap.add_argument("--out", default="llm_extract.dev.json")
    ap.add_argument("--max-chars", type=int, default=12000)
    ap.add_argument("--pause", type=float, default=4.5, help="seconds between LLM calls (free-tier rate limits)")
    ap.add_argument("--call-model", action="store_true", help="Explicitly allow live model requests")
    args = ap.parse_args(argv)
    if not args.call_model:
        ap.error("This evaluation makes live model requests. Use --call-model to opt in.")
    if (RESULTS / args.out).exists():
        ap.error("Result already exists, specify a new --out")
    settings = get_settings()
    provider = build(settings, "primary")
    if provider is None:
        raise SystemExit("no LLM provider configured (CONEXUS_LLM_PROVIDER / CONEXUS_LLM_MODEL and its key)")
    gold = load_gold(args.gold)
    fetcher = Fetcher(cache="replay")
    stats = {m: {k: Counter() for k in FIELDS} for m in ("rules", "llm", "hybrid")}
    checks, usage, rows, errors = Counter(), [], [], []
    disagreements = 0
    for d in gold["documents"]:
        if d["label"] != "competition" or d.get("fields") is None:
            continue
        try:
            parsed = parse(fetcher.get(d["url"]))
        except FetchError as e:
            errors.append({"url": d["url"], "error": str(e)})
            continue
        ref = parsed.published_at.date() if parsed.published_at else gold["reference_date"]
        rules = predicted_fields(extract_all(parsed, reference=ref, institutions=[], site_name=parsed.site_name))
        try:
            llm, c, u = llm_fields(provider, f"{parsed.title}\n{parsed.text}", ref, args.max_chars)
        except ProviderError as e:
            errors.append({"url": d["url"], "error": f"llm: {e.kind}"})
            continue
        checks.update(c)
        usage.append(u)
        for k in FIELDS:
            g = _norm(d["fields"].get(k))
            alt = _norm((d.get("alt") or {}).get(k))
            r, m = _norm(rules[k]), _norm(llm[k])
            h = r if r is not None else m
            if r is not None and m is not None and r != m:
                disagreements += 1
            for name, p in (("rules", r), ("llm", m), ("hybrid", h)):
                gg = p if alt is not None and p == alt else g
                v = verdict(gg, p)
                stats[name][k][v] += 1
                if v not in ("correct", "correct_null"):
                    rows.append([name, d["url"][8:60], k, gg, p, v])
        time.sleep(args.pause)

    def summarise(per_field: dict) -> dict:
        total = Counter()
        for c in per_field.values():
            total.update(c)
        stated = total["correct"] + total["wrong"] + total["missed"]
        predicted = total["correct"] + total["wrong"] + total["invented"]
        return {
            **dict(total),
            "precision": round(total["correct"] / predicted, 3) if predicted else None,
            "recall": round(total["correct"] / stated, 3) if stated else None,
            "errors_wrong_or_invented": total["wrong"] + total["invented"],
            "per_field": {k: dict(c) for k, c in per_field.items()},
        }

    tokens_in = sum(u["input_tokens"] for u in usage)
    tokens_out = sum(u["output_tokens"] for u in usage)
    lat = sorted(u["ms"] for u in usage)
    result = {
        "gold": args.gold,
        "model": f"{settings.llm_provider}:{settings.llm_model}",
        "documents_scored": len(usage),
        "fields_per_document": len(FIELDS),
        "methods": {name: summarise(s) for name, s in stats.items()},
        "llm_evidence_checks": dict(checks),
        "rules_vs_llm_disagreements": disagreements,
        "usage": {
            "input_tokens": tokens_in,
            "output_tokens": tokens_out,
            "latency_ms_p50": round(lat[len(lat) // 2]) if lat else None,
            "latency_ms_max": round(lat[-1]) if lat else None,
        },
        "errors": errors,
        "mistakes": rows,
    }
    write_result(args.out, result, exclusive=True)
    for name, s in result["methods"].items():
        print(
            f"{name:7} precision={s['precision']} recall={s['recall']} wrong/invented={s['errors_wrong_or_invented']}"
        )
    print("evidence checks:", dict(checks), "| tokens in/out:", tokens_in, tokens_out, "| errors:", len(errors))
    return result


if __name__ == "__main__":
    main()
