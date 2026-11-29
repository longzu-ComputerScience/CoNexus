"""Idempotent reference-data seeding: skill taxonomy, institutions, source registry."""

from __future__ import annotations

from pathlib import Path
from urllib.parse import urlsplit

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.models import Institution, Source
from conexus.skills.taxonomy import sync_taxonomy

DATA = Path(__file__).parent / "data"


def seed_institutions(db: Session) -> int:
    rows = yaml.safe_load((DATA / "institutions.yaml").read_text(encoding="utf-8"))
    existing = {i.name: i for i in db.scalars(select(Institution))}
    for r in rows:
        inst = existing.get(r["name"]) or Institution(name=r["name"])
        inst.short_name = r.get("short_name")
        inst.aliases = r.get("aliases", [])
        inst.student_email_domains = r.get("student_email_domains", [])
        inst.city = r.get("city", "TP.HCM")
        db.add(inst)
    db.commit()
    return len(rows)


def seed_sources(db: Session) -> int:
    rows = yaml.safe_load((DATA / "sources.yaml").read_text(encoding="utf-8"))
    existing = {s.key: s for s in db.scalars(select(Source))}
    for r in rows:
        src = existing.get(r["key"])
        if src is None:
            src = Source(key=r["key"], status=r.get("status", "active"))
            db.add(src)
        # Operational state (status, last run, failures) belongs to admins once the source exists.
        src.name, src.homepage = r["name"], r["homepage"]
        src.domain = urlsplit(r["homepage"]).hostname or ""
        src.organization_name = r.get("organization_name")
        src.source_type, src.access_method = r["source_type"], r["access_method"]
        src.reliability, src.permission = r["reliability"], r["permission"]
        src.permission_note = r.get("permission_note")
        src.categories = r.get("categories", [])
        src.crawl_delay_s = float(r.get("crawl_delay_s", 5))
        src.update_interval_hours = int(r.get("update_interval_hours", 24))
        src.store_full_text = bool(r.get("store_full_text", False))
        src.config = r.get("config", {})
    db.commit()
    return len(rows)


def seed_all(db: Session) -> dict:
    return {"taxonomy": sync_taxonomy(db), "institutions": seed_institutions(db), "sources": seed_sources(db)}
