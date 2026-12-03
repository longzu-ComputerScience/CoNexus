"""Poster renditions: only displayable images, checked bytes, small copies served from storage (never proxied)."""

import io
import uuid

import pytest
from PIL import Image
from sqlalchemy import select

from conexus.competitions import posters
from conexus.db import session_factory
from conexus.models import Competition, Job, PosterRendition

from .test_api import competition  # noqa: F401  (fixture)


def _png(w: int, h: int) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (20, 60, 120)).save(buf, "PNG")
    return buf.getvalue()


def test_render_makes_small_webp_copies_and_refuses_what_is_not_a_raster_image():
    out = posters.render(_png(1200, 1800))
    thumb, tw, th = out["thumb"]
    assert (tw, th) == (192, 288) and thumb[8:12] == b"WEBP"
    assert out["large"][1:] == (1067, 1600)
    for bad in (b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"not an image", b"\x89PNG\r\n\x1a\n" + b"0" * 50):
        with pytest.raises(posters.PosterError):
            posters.render(bad)
    with pytest.raises(posters.PosterError):
        posters.render(b"0" * (posters.MAX_BYTES + 1))


def test_cleared_image_is_rendered_once_served_small_and_dropped_when_removed(
    make_user,
    anon,
    competition,  # noqa: F811
    monkeypatch,
):
    mod = make_user("Kiểm duyệt", role="moderator")
    with session_factory()() as db:
        comp_id = db.scalar(select(Competition.id).where(Competition.slug == competition))
    image = {"url": "https://organizer.example.org/poster.png", "alt": "Poster", "rights": "permission_granted"}
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": image}).status_code == 200
    with session_factory()() as db:
        job = db.scalar(select(Job).where(Job.dedupe_key == f"poster:{comp_id}", Job.status == "queued"))
        assert job is not None and job.kind == "posters.render"
        monkeypatch.setattr(posters, "fetch", lambda url: (200, "image/png", _png(900, 1200)))
        result = posters.render_job(db, job.payload)
        db.commit()
        assert set(result["stored"]) == {"thumb", "large"} and result["original"] > result["stored"]["thumb"]

    card = next(
        i
        for i in anon.get("/api/competitions", params={"status": "all", "page_size": 50}).json()["items"]
        if i["slug"] == competition
    )
    assert card["image"]["thumb_url"].startswith(f"/api/competitions/{competition}/poster/thumb?v=")
    r = anon.get(card["image"]["thumb_url"])
    assert r.status_code == 200 and r.headers["content-type"] == "image/webp"
    assert "immutable" in r.headers["cache-control"]

    # Removing the image drops the copies at once; the endpoint has nothing to serve.
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": None}).status_code == 200
    assert anon.get(f"/api/competitions/{competition}/poster/thumb").status_code == 404
    with session_factory()() as db:
        assert db.scalar(select(PosterRendition).where(PosterRendition.competition_id == comp_id)) is None


def test_unreviewed_candidates_are_never_fetched(competition, monkeypatch):  # noqa: F811
    def boom(url):
        raise AssertionError("must not fetch an image without a right to show it")

    monkeypatch.setattr(posters, "fetch", boom)
    with session_factory()() as db:
        comp = db.scalar(select(Competition).where(Competition.slug == competition))
        comp.image_url, comp.image_rights, comp.image_origin = "https://x.example.org/a.png", "unreviewed", "source"
        db.commit()
        assert posters.render_job(db, {"competition_id": str(comp.id)}) == {"skipped": "no displayable image"}
        assert posters.render_job(db, {"competition_id": str(uuid.uuid4())}) == {"skipped": "no displayable image"}
