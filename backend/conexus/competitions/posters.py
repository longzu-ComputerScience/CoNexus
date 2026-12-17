"""Resized copies of a competition's poster, so cards download a few kilobytes instead of the original, and the
automatic check that lets a source page's own preview image be shown.

Measured on the 42 declared images collected by 2026-12-03: median 101 KB, p90 553 KB, max 1.5 MB, while a card
shows a 72x96 frame. The worker copies an image once per image change: one with a recorded right to show it
(organizer-provided or permission on record), or a candidate that may become a source preview (below). The fetch
goes through the crawler's Fetcher: public addresses only (checked before and after connecting and on every
redirect), robots.txt, a size cap. The bytes must decode as a raster image of a supported format within a pixel
budget. The API serves only stored renditions of displayable images, so this is not an open image proxy.

Source previews (image_rights "source_preview"). The image a competition's own page declares for link previews
(og:image, twitter:image, JSON-LD) is shown without a moderator when all of these hold:
- the page did not opt out of image previews (robots meta, ingestion/parse.py) and the source is not marked
  "no_preview" by an admin; robots.txt allows the fetch;
- the address looks like this competition's poster (image_relevance: likely or possible poster, not the site's
  default image, a camera photo, an AI illustration, nor an image dated before this edition). On the labelled
  candidates this kept 15 images, 13 of them posters (eval/images.py); an "unknown" image waits for a moderator;
- the bytes decode, and the image is at least MIN_SIDE px on its short side and no more elongated than MAX_ASPECT.
Only our resized copy is served, credited to and linking back to the page. A moderator can remove it (remembered,
so the next crawl does not bring it back), and an admin can refuse previews from a whole source.
"""

from __future__ import annotations

import io
import logging
import uuid
from urllib.parse import urlparse

from PIL import Image, UnidentifiedImageError
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.competitions import image_relevance, preview_ocr
from conexus.db import utcnow
from conexus.models import Competition, Job, PosterRendition, Source
from conexus.models.competitions import DISPLAYABLE_IMAGE_RIGHTS

log = logging.getLogger(__name__)

MAX_BYTES = 8_000_000
MAX_PIXELS = 40_000_000
FORMATS = {"JPEG", "PNG", "WEBP", "GIF"}
# Longest side. The thumb fills the 128 px band on cards and the header (a 1.75:1 poster is about 224x128 CSS px
# there, 448x256 on a 2x screen); the large copy is for the opened poster.
SIZES = {"thumb": 480, "large": 1600}
QUALITY = {"thumb": 76, "large": 82}
MIN_SIDE = 240  # a source preview smaller than this is an icon or a crop, not a poster
MAX_ASPECT = 3.2  # long side over short side; wider or taller is a strip banner, not a poster
PREVIEW_KINDS = ("likely_poster", "possible_poster")


class PosterError(Exception):
    pass


def render(data: bytes) -> dict[str, tuple[bytes, int, int]]:
    """Decode, check and resize. Returns {size: (webp bytes, width, height)}."""
    if len(data) > MAX_BYTES:
        raise PosterError("image too large")
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        with Image.open(io.BytesIO(data)) as probe:
            if probe.format not in FORMATS:
                raise PosterError(f"unsupported format {probe.format}")
            if probe.width * probe.height > MAX_PIXELS:
                raise PosterError("too many pixels")
            probe.verify()
        im = Image.open(io.BytesIO(data))
        im.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise PosterError(f"not a readable image: {exc.__class__.__name__}") from exc
    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
    out = {}
    for name, side in SIZES.items():
        copy = im.copy()
        copy.thumbnail((side, side), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        copy.save(buf, "WEBP", quality=QUALITY[name], method=4)
        if buf.tell() > len(data):
            # A heavily compressed original re-encoded at the same size can come out larger: never serve more bytes
            # than the source has.
            buf = io.BytesIO()
            copy.save(buf, "WEBP", quality=60, method=4)
        out[name] = (buf.getvalue(), copy.width, copy.height)
    return out


def clear(db: Session, comp: Competition) -> None:
    db.execute(delete(PosterRendition).where(PosterRendition.competition_id == comp.id))
    comp.image_cached_at = None


def _host(url: str | None) -> str:
    return (urlparse(url or "").hostname or "").lower().removeprefix("www.")


def source_for(db: Session, page_url: str | None) -> Source | None:
    """The registered source whose site the page is on, if any (most specific domain first)."""
    host = _host(page_url)
    if not host:
        return None
    for src in db.scalars(select(Source).order_by(func.length(Source.domain).desc())):
        d = src.domain.lower().removeprefix("www.")
        if host == d or host.endswith("." + d):
            return src
    return None


def _image_urls(db: Session) -> list[str]:
    return list(db.scalars(select(Competition.image_url).where(Competition.image_url.is_not(None))))


def recheck_waiting(db: Session) -> int:
    """Queue waiting candidates that pass the check now and were never tried: what is known about an image can grow
    after it was collected (more covers from the same design file). Each address is tried once."""
    queued = 0
    for comp in db.scalars(select(Competition).where(Competition.image_rights == "unreviewed")).all():
        tried = select(Job.id).where(
            Job.kind == "posters.render",
            Job.payload["competition_id"].astext == str(comp.id),
            Job.payload["url"].astext == comp.image_url,
        )
        if preview_check(db, comp) is None and db.scalar(tried.limit(1)) is None:
            schedule(db, comp)
            queued += 1
    db.commit()
    return queued


def preview_check(db: Session, comp: Competition) -> str | None:
    """Why this candidate cannot become a source preview, or None when it may (before its bytes are checked)."""
    if comp.image_rights != "unreviewed" or comp.image_origin != "source" or not comp.image_url:
        return "not an unreviewed source candidate"
    src = source_for(db, comp.image_source_url)
    if src is not None and src.image_policy == "no_preview":
        return f"source {src.key} refuses previews"
    shared = db.scalar(select(func.count()).select_from(Competition).where(Competition.image_url == comp.image_url))
    year = None
    for d in (comp.registration_deadline_on, comp.event_ends_on, comp.event_starts_on):
        if d:
            year = d.year
            break
    a = image_relevance.assess(
        comp.image_url,
        title=comp.title,
        edition_year=year or comp.edition_year,
        shared_by=shared or 1,
        page_reliability=src.reliability if src else None,
        series=image_relevance.series_size(comp.image_url, _image_urls(db)),
    )
    if a.kind not in PREVIEW_KINDS:
        return f"relevance {a.kind}"
    if any(r.startswith("ảnh đăng năm") for r in a.reasons):
        return "image from an earlier edition"
    return None


def _ocr_allowed(db: Session, comp: Competition) -> bool:
    if not preview_ocr.available() or not comp.image_source_url or not comp.image_url:
        return False
    src = source_for(db, comp.image_source_url)
    return bool(
        src
        and src.status == "active"
        and src.permission in ("robots_allowed", "terms_allowed", "permission_granted")
        and src.image_policy != "no_preview"
        and comp.edition_year
        and comp.image_url.startswith("https://")
        and source_for(db, comp.image_url) == src
        and preview_check(db, comp) == "relevance unknown"
    )


def check_declared_preview(db: Session, comp: Competition, page: str, image: str | None) -> bool:
    """Only a live page still declaring this very image can request the optical check."""
    if not image or (page, image) != (comp.image_source_url, comp.image_url) or not _ocr_allowed(db, comp):
        return False
    payload = {"competition_id": str(comp.id), "url": image, "ocr_page": page}
    if db.scalar(select(Job.id).where(Job.kind == "posters.render", Job.payload == payload).limit(1)):
        return False
    return jobs.enqueue(db, "posters.render", payload, dedupe_key=f"poster:{comp.id}")


def schedule(db: Session, comp: Competition) -> None:
    """Called whenever the image fields change: drop old copies; queue new ones for a displayable image, or the
    check that may turn a candidate into a source preview. When the picture itself is unchanged and still
    displayable (only its description or basis was edited), the copies already made stay: nothing is fetched again
    and the poster does not disappear until the next worker run."""
    if comp.image_url and comp.image_rights in DISPLAYABLE_IMAGE_RIGHTS and comp.image_cached_at is not None:
        same = select(PosterRendition.size).where(
            PosterRendition.competition_id == comp.id, PosterRendition.source_url == comp.image_url
        )
        if db.scalar(same.limit(1)) is not None:
            return
    clear(db, comp)
    if comp.image_url and (comp.image_rights in DISPLAYABLE_IMAGE_RIGHTS or preview_check(db, comp) is None):
        jobs.enqueue(
            db,
            "posters.render",
            {"competition_id": str(comp.id), "url": comp.image_url},
            dedupe_key=f"poster:{comp.id}",
        )


def withdraw_preview(db: Session, comp: Competition, *, remember: bool) -> None:
    """Stop showing a source preview; its copies go at once. remember=True (a person removed it): kept as declined,
    so the next crawl of the same page does not bring the same image back. remember=False (the page no longer
    publishes it): the candidate is dropped, and a later image from the page starts over."""
    clear(db, comp)
    if remember:
        comp.image_rights, comp.image_rights_basis = "rejected", None
    else:
        comp.image_url = comp.image_alt = comp.image_source_url = comp.image_origin = None
        comp.image_rights = comp.image_rights_basis = None
    comp.image_updated_at = utcnow()


def store(db: Session, comp: Competition, url: str, rendered: dict[str, tuple[bytes, int, int]]) -> None:
    clear(db, comp)
    for size, (data, w, h) in rendered.items():
        db.add(
            PosterRendition(
                competition_id=comp.id, size=size, mime="image/webp", width=w, height=h, data=data, source_url=url
            )
        )
    comp.image_cached_at = utcnow()


IMAGE_TYPES = ("image/jpeg", "image/png", "image/webp", "image/gif")
_fetcher = None


def fetch(url: str) -> tuple[int, str, bytes]:
    """One fetcher per worker process, so robots.txt answers and per-host politeness carry across jobs (a batch of
    previews from one listing site is paced like the crawler, not fired at once). Accepts only image types."""
    from conexus.ingestion.fetch import Fetcher

    global _fetcher
    if _fetcher is None:
        _fetcher = Fetcher(max_bytes=MAX_BYTES, content_types=IMAGE_TYPES)
    res = _fetcher.get(url, use_cache=False)
    return res.status, res.content_type, res.body


def _preview_size_problem(w: int, h: int) -> str | None:
    if min(w, h) < MIN_SIDE:
        return f"too small ({w}x{h})"
    if max(w, h) / min(w, h) > MAX_ASPECT:
        return f"too elongated ({w}x{h})"
    return None


@jobs.handler("posters.render")
def render_job(db: Session, payload: dict) -> dict:
    from conexus.ingestion.fetch import FetchError

    comp = db.get(Competition, uuid.UUID(payload["competition_id"]))
    if comp is None or not comp.image_url:
        return {"skipped": "no image"}
    preview = comp.image_rights == "unreviewed"
    optical = bool(
        preview
        and payload.get("ocr_page")
        and payload["ocr_page"] == comp.image_source_url
        and payload.get("url") == comp.image_url
        and _ocr_allowed(db, comp)
    )
    if preview and not optical and (why := preview_check(db, comp)):
        return {"skipped": why}
    if not preview and comp.image_rights not in DISPLAYABLE_IMAGE_RIGHTS:
        return {"skipped": "no displayable image"}
    url = comp.image_url
    try:
        from contextlib import nullcontext

        from conexus.ingestion import policy

        with policy.registry(db), policy.same_origin(policy.hostname(url)) if optical else nullcontext():
            status, ctype, body = fetch(url)
    except FetchError as exc:
        db.commit()  # persist any host cooldown before the job rolls back
        if not exc.permanent:
            raise  # network trouble or HTTP 429/5xx: the queue retries with backoff, a bounded number of times
        return {"failed": str(exc)}  # gone, refused or blocked by robots.txt: nothing to retry against policy
    if status != 200 or not ctype.startswith("image/"):
        return {"failed": f"status {status}, type {ctype}"}
    try:
        rendered = render(body)
        with Image.open(io.BytesIO(body)) as probe:
            original = probe.size
    except PosterError as exc:
        return {"failed": str(exc)}
    db.refresh(comp)
    if comp.image_url != url:
        return {"skipped": "image changed meanwhile"}
    if preview:
        if comp.image_rights != "unreviewed":
            return {"skipped": "reviewed meanwhile"}
        if problem := _preview_size_problem(*original):
            return {"failed": problem}
        if optical:
            import hashlib

            text = preview_ocr.read(body)
            db.refresh(comp, with_for_update=True)
            if (
                comp.image_url != url
                or comp.image_source_url != payload["ocr_page"]
                or not _ocr_allowed(db, comp)
                or not preview_ocr.matches(comp, text)
            ):
                return {"skipped": "poster identity not confirmed"}
            proof = {"ocr": "title_and_edition", "sha256": hashlib.sha256(body).hexdigest()}
        store(db, comp, url, rendered)
        comp.image_rights, comp.image_rights_basis = "source_preview", "source_preview:auto"
        comp.image_alt = comp.image_alt or f"Poster {comp.title}"[:300]
        return {
            "stored": {k: len(v[0]) for k, v in rendered.items()},
            "original": len(body),
            "preview": True,
            **(proof if optical else {}),
        }
    store(db, comp, url, rendered)
    return {"stored": {k: len(v[0]) for k, v in rendered.items()}, "original": len(body)}
