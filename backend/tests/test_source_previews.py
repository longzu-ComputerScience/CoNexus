"""Source previews: the image a competition's own page publishes for link previews, shown without a moderator when
it passes the checks in competitions/posters.py, credited, and removable. Never recorded as permission."""

import io
import uuid
from datetime import date, timedelta

import pytest
from PIL import Image
from sqlalchemy import select

from conexus import jobs
from conexus.competitions import posters
from conexus.competitions.views import image_json
from conexus.ingestion.fetch import FetchError, FetchResult
from conexus.ingestion.parse import parse_html
from conexus.models import Competition, Job, PosterRendition, Source


def _png(w: int, h: int) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (120, 40, 20)).save(buf, "PNG")
    return buf.getvalue()


def _comp(db, image: str, *, page: str = "https://news.example.vn/cuoc-thi", **kw) -> Competition:
    key = uuid.uuid4().hex[:8]
    c = Competition(
        slug=f"prev-{key}",
        title="Cuộc thi Sáng tạo Xanh",
        data_origin="ingested",
        publication_state="published",
        registration_deadline_on=date.today() + timedelta(days=30),
        image_url=image.format(key=key),
        image_source_url=page,
        image_origin="source",
        image_rights="unreviewed",
        **kw,
    )
    db.add(c)
    db.commit()
    return c


def _queued(db, comp) -> Job | None:
    return db.scalar(select(Job).where(Job.dedupe_key == f"poster:{comp.id}", Job.status == "queued"))


def _run(db, comp, monkeypatch, body: bytes) -> dict:
    monkeypatch.setattr(posters, "fetch", lambda url: (200, "image/png", body))
    result = posters.render_job(db, {"competition_id": str(comp.id), "url": comp.image_url})
    db.commit()
    db.refresh(comp)
    return result


def test_a_poster_like_candidate_becomes_a_credited_preview(db, monkeypatch):
    comp = _comp(db, "https://static.example.vn/2026/11/{key}-poster-sang-tao-xanh.jpg")
    posters.schedule(db, comp)
    db.commit()
    assert _queued(db, comp) is not None
    assert image_json(comp) is None  # nothing shown before our own copy exists

    result = _run(db, comp, monkeypatch, _png(900, 1200))
    assert result["preview"] is True
    assert (comp.image_rights, comp.image_rights_basis) == ("source_preview", "source_preview:auto")
    shown = image_json(comp)
    assert shown["rights"] == "source_preview" and shown["source_url"] == "https://news.example.vn/cuoc-thi"
    assert shown["thumb_url"].startswith(f"/api/competitions/{comp.slug}/poster/thumb?v=")
    db.expire(comp)  # the copy's size is loaded with the competition
    assert image_json(comp)["thumb_size"] == [360, 480]  # 900x1200 at 480 px on the long side


@pytest.mark.parametrize(
    ("image", "why"),
    [
        ("https://x.example.vn/media/{key}.jpg", "relevance unknown"),
        ("https://x.example.vn/images/logo-{key}.png", "relevance site_default"),
        ("https://x.example.vn/2026/11/dsc0{key:.4}1234.jpg", None),  # camera name on a news page: event photo
        ("https://x.example.vn/2026/11/geminigeneratedimage{key}.jpg", "relevance ai_generated"),
        ("https://x.example.vn/2019/6/{key}-poster.jpg", "image from an earlier edition"),
    ],
)
def test_candidates_that_do_not_look_like_this_poster_wait_for_a_moderator(db, image, why):
    comp = _comp(db, image)
    reason = posters.preview_check(db, comp)
    assert reason is not None and (why is None or reason == why)
    posters.schedule(db, comp)
    db.commit()
    assert _queued(db, comp) is None and comp.image_rights == "unreviewed"


def test_an_image_shared_by_several_competitions_is_not_a_preview(db):
    image = f"https://x.example.vn/2026/11/{uuid.uuid4().hex[:6]}-poster.jpg"
    a, b = _comp(db, image), _comp(db, image)
    assert posters.preview_check(db, a) == posters.preview_check(db, b) == "relevance site_default"


@pytest.mark.parametrize(("w", "h"), [(200, 300), (1600, 300)])
def test_small_or_strip_images_are_not_previews(db, monkeypatch, w, h):
    comp = _comp(db, "https://static.example.vn/2026/11/{key}-banner.jpg")
    result = _run(db, comp, monkeypatch, _png(w, h))
    assert "failed" in result and comp.image_rights == "unreviewed"
    assert db.scalar(select(PosterRendition).where(PosterRendition.competition_id == comp.id)) is None


def test_network_trouble_is_retried_and_a_refusal_is_not(db, monkeypatch):
    comp = _comp(db, "https://static.example.vn/2026/11/{key}-poster.jpg")

    def flaky(url):
        raise FetchError("HTTP 503", permanent=False, status=503)

    monkeypatch.setattr(posters, "fetch", flaky)
    with pytest.raises(FetchError):  # the queue backs off and retries, up to max_attempts
        posters.render_job(db, {"competition_id": str(comp.id)})

    def refused(url):
        raise FetchError("disallowed by robots.txt", permanent=True)

    monkeypatch.setattr(posters, "fetch", refused)
    assert "failed" in posters.render_job(db, {"competition_id": str(comp.id)})
    assert comp.image_rights == "unreviewed"


def test_a_source_that_refuses_previews_is_respected(db, make_user, monkeypatch):
    key = uuid.uuid4().hex[:6]
    src = Source(
        key=f"np-{key}",
        name="Trang tin",
        homepage=f"https://np{key}.vn",
        domain=f"np{key}.vn",
        source_type="aggregator",
        access_method="html_list",
        reliability="aggregator",
        image_policy="none",
    )
    db.add(src)
    db.commit()
    comp = _comp(db, "https://cdn.example.vn/2026/11/{key}-poster.jpg", page=f"https://np{key}.vn/bai/1")
    _run(db, comp, monkeypatch, _png(900, 1200))
    assert comp.image_rights == "source_preview"

    admin = make_user(role="admin")
    assert admin.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "no_preview"}).status_code == 200
    db.expire_all()
    comp = db.get(Competition, comp.id)
    assert (comp.image_rights, comp.image_cached_at) == ("unreviewed", None)
    assert posters.preview_check(db, comp) == f"source np-{key} refuses previews"
    assert db.scalar(select(PosterRendition).where(PosterRendition.competition_id == comp.id)) is None

    # Lifting the refusal checks the candidate again.
    assert admin.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "none"}).status_code == 200
    db.expire_all()
    assert _queued(db, db.get(Competition, comp.id)) is not None


def test_a_page_that_opts_out_of_image_previews_declares_no_image():
    head = '<meta property="og:image" content="https://x.vn/2026/11/poster.jpg"><title>Cuộc thi</title>'
    page = "<html><head>{}</head><body><h1>Cuộc thi</h1></body></html>"

    def image(html: str) -> str | None:
        res = FetchResult("https://x.vn/a", "https://x.vn/a", 200, "text/html; charset=utf-8", html.encode())
        return parse_html(res).image_url

    assert image(page.format(head)) == "https://x.vn/2026/11/poster.jpg"
    for robots in ("noimageindex", "max-image-preview:none", "noindex, none"):
        assert image(page.format(f'<meta name="robots" content="{robots}">' + head)) is None
    assert image(page.format('<meta name="robots" content="max-image-preview:large">' + head)) is not None


def test_removing_a_preview_is_remembered_and_the_page_dropping_it_clears_it(db, make_user, monkeypatch):
    comp = _comp(db, "https://static.example.vn/2026/11/{key}-poster.jpg")
    _run(db, comp, monkeypatch, _png(900, 1200))
    mod = make_user(role="moderator")
    assert mod.patch(f"/api/admin/competitions/{comp.id}", json={"image": None}).status_code == 200
    db.expire_all()
    comp = db.get(Competition, comp.id)
    assert comp.image_rights == "rejected" and image_json(comp) is None
    assert db.scalar(select(PosterRendition).where(PosterRendition.competition_id == comp.id)) is None

    other = _comp(db, "https://static.example.vn/2026/11/{key}-poster.jpg")
    _run(db, other, monkeypatch, _png(900, 1200))
    posters.withdraw_preview(db, other, remember=False)
    db.commit()
    assert (other.image_url, other.image_rights) == (None, None)


def test_a_moderator_can_accept_only_the_page_s_own_image_as_a_preview(db, make_user):
    comp = _comp(db, "https://x.example.vn/media/{key}.jpg")  # "unknown": left to a moderator
    mod = make_user(role="moderator")
    other = {"url": "https://elsewhere.example.com/p.jpg", "alt": "Poster", "rights": "source_preview"}
    r = mod.patch(f"/api/admin/competitions/{comp.id}", json={"image": other})
    assert r.status_code == 422 and r.json()["error"]["code"] == "not_the_source_image"
    same = {**other, "url": comp.image_url}
    assert mod.patch(f"/api/admin/competitions/{comp.id}", json={"image": same}).status_code == 200
    db.expire_all()
    comp = db.get(Competition, comp.id)
    assert (comp.image_rights, comp.image_rights_basis) == ("source_preview", "source_preview:moderator")
    assert comp.image_source_url == "https://news.example.vn/cuoc-thi" and comp.image_origin == "source"
    assert _queued(db, comp) is not None


def test_jobs_registry_knows_the_render_job():
    assert "posters.render" in jobs.HANDLERS


def test_the_poster_fetcher_accepts_images_and_the_crawler_does_not(monkeypatch):
    # Found on the real catalogue: the crawler's page-type allowlist refused every image/jpeg, so no poster had
    # ever been copied from a live server (earlier tests replaced fetch).
    from conexus.ingestion.fetch import Fetcher

    def serve(self, url, **kw):
        return FetchResult(url, url, 200, "image/jpeg", b"\xff\xd8")

    monkeypatch.setattr(Fetcher, "_raw_get", serve)
    images, pages = Fetcher(content_types=posters.IMAGE_TYPES), Fetcher()
    try:
        assert images.get("https://x.example.vn/p.jpg", use_cache=False).content_type == "image/jpeg"
        with pytest.raises(FetchError, match="unsupported content type"):
            pages.get("https://x.example.vn/p.jpg", use_cache=False)
        monkeypatch.setattr(Fetcher, "_raw_get", lambda self, url, **kw: FetchResult(url, url, 200, "text/html", b""))
        with pytest.raises(FetchError, match="unsupported content type"):
            images.get("https://x.example.vn/p.jpg", use_cache=False)
    finally:
        images.close()
        pages.close()
