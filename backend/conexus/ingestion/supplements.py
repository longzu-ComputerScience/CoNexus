"""Narrow readings for individually reviewed public PDFs. Never use them to create an edition."""

import hashlib
import json
import re
from pathlib import Path

from conexus.ingestion.extract import Extraction
from conexus.text import fold

_MANIFEST = Path(__file__).resolve().parents[1] / "data" / "catalog_sources.json"
METHOD = "official-pdf-v1"


def reviewed(url: str, match: dict) -> bool:
    return any(
        row.get("kind") == "reviewed_pdf"
        and row["url"] == url
        and all(row[k] == match.get(k) for k in ("source", "identity", "year", "slug", "sha256", "fields"))
        for row in json.loads(_MANIFEST.read_text(encoding="utf8"))
    )


def verify(doc, comp, match, parsed, response) -> bool:
    return bool(
        comp
        and response
        and not response.from_cache
        and response.final_url == doc.url
        and parsed.kind == "pdf"
        and reviewed(doc.url, match)
        and hashlib.sha256(response.body).hexdigest() == match["sha256"]
        and match["year"] == comp.edition_year
        and str(comp.edition_year) in parsed.text[:900]
        and fold(match["identity"]) in fold(parsed.text[:900])
        and fold(match["identity"]).split(" from ")[0] in fold(comp.title)
    )


def read(text: str, url: str) -> Extraction:
    """Keep an alternative eligibility rule together; 'other' requires manual verification."""
    ex = Extraction()
    # Split glyph runs in embedded PDF fonts, e.g. 'res earch' and 'lim it'.
    flat = re.sub(r"\s+", " ", text)
    normalized = flat.casefold().replace("’", "'")
    for word in ("research", "limit", "co-authors"):
        normalized = re.sub(r"\s*".join(word), word, normalized)
    if "open to researchers at all career stages." in normalized and re.search(
        r"for students, only those (?:who are )?currently enrolled in,? or (?:have )?completed,? "
        r"a research-focused master's or ph\.?d\.? programme? in law will be eligible\.",
        normalized,
    ):
        audience = (
            "Nhà nghiên cứu ở mọi giai đoạn nghề nghiệp. Với sinh viên, chỉ người đang học hoặc đã hoàn thành "
            "chương trình thạc sĩ hoặc tiến sĩ luật theo hướng nghiên cứu mới đủ điều kiện."
        )
        ex.set("target_participants", audience, "FAQ, Eligibility & Endorsement, Q1: " + audience, 0.99, METHOD)
        ex.eligibility = [{"kind": "other", "params": {}, "origin": "official", "raw_text": audience}]
    if re.search(
        r"joint submissions are (?:allowed|permitted) and there is no limit on the "
        r"(?:maximum )?number of co-authors\.",
        normalized,
    ):
        ex.set(
            "team_size", {"min": 1, "max": None}, "FAQ, Co-authorship: không giới hạn số đồng tác giả.", 0.97, METHOD
        )
    delivery = re.search(
        r"Submissions should be sent to the ([A-Z]{2,20} secretariat) by email "
        r"\(([\w.+-]+@[\w.-]+\.[a-z]+)\) under the subject line [“\"]([^”\"]{4,80})[”\"]",
        flat,
    )
    if delivery and "Submissions must be endorsed by a university or recognized research institution." in flat:
        message = (
            f"Nộp bài qua email {delivery[2]}, tiêu đề “{delivery[3]}”. "
            "Cần bảo trợ của trường đại học hoặc cơ sở nghiên cứu được công nhận."
        )
        if cap := re.search(r"(?:should|must) not exceed (\d{1,3}(?:,\d{3})*) words", flat):
            message += f" Bài viết tối đa {cap[1].replace(',', '.')} từ."
        ex.set("deliverables", message, "Eligibility and Submission Requirements: " + message, 0.98, METHOD)
        ex.set("rules_url", url, "Eligibility and Submission Requirements", 0.98, METHOD)
        launch = f"{delivery[1]} is launching a global essay competition"
        if launch in flat:
            ex.set("organizer_name", delivery[1], launch, 0.94, METHOD)
    return ex
