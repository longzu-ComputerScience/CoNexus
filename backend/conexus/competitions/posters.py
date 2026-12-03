"""Resized copies of a competition's displayable poster, so cards download a few kilobytes instead of the original.

Measured on the 42 declared images collected by 2026-12-03: median 101 KB, p90 553 KB, max 1.5 MB, while a card
shows a 72x96 frame. Only images with a recorded right to show them are copied (organizer-provided or permission
on record), once per image change, by the worker. The fetch goes through the crawler's Fetcher: public addresses
only (checked before and after connecting and on every redirect), robots.txt, a size cap. The bytes must decode
as a raster image of a supported format within a pixel budget. The API serves only stored renditions of
displayable images, so this is not an open image proxy.
"""

from __future__ import annotations

import io
import logging
import uuid

from PIL import Image, UnidentifiedImageError
from sqlalchemy import delete
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.db import utcnow
from conexus.models import Competition, PosterRendition
from conexus.models.competitions import DISPLAYABLE_IMAGE_RIGHTS

log = logging.getLogger(__name__)

MAX_BYTES = 8_000_000
MAX_PIXELS = 40_000_000
FORMATS = {"JPEG", "PNG", "WEBP", "GIF"}
SIZES = {"thumb": 288, "large": 1600}  # longest side; the thumb is 3x the 96 px card frame for dense screens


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
        copy.save(buf, "WEBP", quality=80 if name == "thumb" else 82, method=4)
        out[name] = (buf.getvalue(), copy.width, copy.height)
    return out


def clear(db: Session, comp: Competition) -> None:
    db.execute(delete(PosterRendition).where(PosterRendition.competition_id == comp.id))
    comp.image_cached_at = None


def schedule(db: Session, comp: Competition) -> None:
    """Called whenever the image fields change: drop old copies; queue new ones for a displayable image."""
    clear(db, comp)
    if comp.image_url and comp.image_rights in DISPLAYABLE_IMAGE_RIGHTS:
        jobs.enqueue(db, "posters.render", {"competition_id": str(comp.id)}, dedupe_key=f"poster:{comp.id}")


def store(db: Session, comp: Competition, url: str, rendered: dict[str, tuple[bytes, int, int]]) -> None:
    clear(db, comp)
    for size, (data, w, h) in rendered.items():
        db.add(
            PosterRendition(
                competition_id=comp.id, size=size, mime="image/webp", width=w, height=h, data=data, source_url=url
            )
        )
    comp.image_cached_at = utcnow()


def fetch(url: str) -> tuple[int, str, bytes]:
    from conexus.ingestion.fetch import Fetcher

    fetcher = Fetcher(max_bytes=MAX_BYTES)
    try:
        res = fetcher.get(url, use_cache=False)
    finally:
        fetcher.close()
    return res.status, res.content_type, res.body


@jobs.handler("posters.render")
def render_job(db: Session, payload: dict) -> dict:
    from conexus.ingestion.fetch import FetchError

    comp = db.get(Competition, uuid.UUID(payload["competition_id"]))
    if comp is None or not comp.image_url or comp.image_rights not in DISPLAYABLE_IMAGE_RIGHTS:
        return {"skipped": "no displayable image"}
    url = comp.image_url
    try:
        status, ctype, body = fetch(url)
    except FetchError as exc:
        return {"failed": str(exc)}  # cards keep loading the original; nothing to retry against policy
    if status != 200 or not ctype.startswith("image/"):
        return {"failed": f"status {status}, type {ctype}"}
    try:
        rendered = render(body)
    except PosterError as exc:
        return {"failed": str(exc)}
    db.refresh(comp)
    if comp.image_url != url:
        return {"skipped": "image changed meanwhile"}
    store(db, comp, url, rendered)
    return {"stored": {k: len(v[0]) for k, v in rendered.items()}, "original": len(body)}
