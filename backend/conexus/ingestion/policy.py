"""Apply the same registry rules before DNS and at every redirect, including robots and images."""

from contextlib import contextmanager
from contextvars import ContextVar
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

import yaml
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.db import utcnow
from conexus.models import Source
from conexus.models.ops import FetchCooldown

_scope: ContextVar[tuple | None] = ContextVar("fetch_scope", default=None)
_only_host: ContextVar[str | None] = ContextVar("fetch_only_host", default=None)


@contextmanager
def same_origin(host: str):
    """Narrow discovery to one approved HTTPS origin, even on redirects of robots.txt."""
    token = _only_host.set(host)
    try:
        yield
    finally:
        _only_host.reset(token)


def hostname(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").encode("idna").decode("ascii").lower().rstrip(".")
    except (ValueError, UnicodeError) as exc:
        from conexus.ingestion.fetch import BlockedByPolicy

        raise BlockedByPolicy("invalid host") from exc


@lru_cache(maxsize=1)
def _prohibited() -> set[str]:
    registry = Path(__file__).resolve().parents[1] / "data" / "sources.yaml"
    return {
        hostname(r["homepage"]).removeprefix("www.")
        for r in yaml.safe_load(registry.read_text(encoding="utf-8"))
        if r["permission"] == "prohibited"
    }


@contextmanager
def registry(db: Session, *, manual: bool = False):
    rows = db.execute(select(Source.domain, Source.permission, Source.status, Source.crawl_delay_s)).all()
    token = _scope.set((db, rows, manual))
    try:
        yield
    finally:
        _scope.reset(token)


def _owns(host: str, domain: str) -> bool:
    domain = domain.lower().rstrip(".").removeprefix("www.")
    return host == domain or host.endswith("." + domain)


def check(url: str, *, submitting: bool = False) -> float:
    from conexus.ingestion.fetch import BlockedByPolicy, FetchError

    host = hostname(url)
    if _only_host.get() and (
        host != _only_host.get() or urlsplit(url).netloc.lower() != host or urlsplit(url).scheme != "https"
    ):
        raise BlockedByPolicy("outside approved discovery origin")
    if any(_owns(host, d) for d in _prohibited()):
        raise BlockedByPolicy("prohibited source")
    scope = _scope.get()
    delay = 0.0
    if scope:
        db, rows, manual = scope
        matches = [row for row in rows if _owns(host, row.domain)]
        most_specific = max((len(r.domain.removeprefix("www.")) for r in matches), default=0)
        for domain, permission, status, minimum in matches:
            if permission == "prohibited" or status in ("blocked", "disabled"):
                raise BlockedByPolicy("source disallows fetching")
            if len(domain.removeprefix("www.")) < most_specific:
                continue  # a paused parent listing must not disable a separately managed faculty
            if not manual and (permission == "manual_only" or status == "paused"):
                raise BlockedByPolicy("automatic access disabled")
            delay = max(delay, minimum)
        if not submitting:
            until = db.scalar(select(FetchCooldown.retry_at).where(FetchCooldown.host == host))
            if until and until > utcnow():
                raise FetchError("waiting for Retry-After", status=429, retry_after=(until - utcnow()).total_seconds())
    return delay


def defer(host: str, seconds: float) -> None:
    scope = _scope.get()
    if scope:
        db = scope[0]
        stmt = insert(FetchCooldown).values(host=host, retry_at=utcnow() + timedelta(seconds=seconds))
        db.execute(
            stmt.on_conflict_do_update(
                index_elements=[FetchCooldown.host],
                set_={"retry_at": func.greatest(FetchCooldown.retry_at, stmt.excluded.retry_at)},
            )
        )
