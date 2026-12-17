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
    assert (tw, th) == (320, 480) and thumb[8:12] == b"WEBP"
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
    # Each versioned URL has fixed bytes, kept by the browser only (no shared cache may outlive a revocation) and
    # fresh for a day, after which the browser asks again: 304 while the poster is still shown.
    assert r.headers["cache-control"] == "private, max-age=86400"
    again = anon.get(card["image"]["thumb_url"], headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304 and not again.content
    for stale in (f"/api/competitions/{competition}/poster/thumb", card["image"]["thumb_url"] + "1"):
        miss = anon.get(stale)
        assert miss.status_code == 404 and miss.headers["cache-control"] == "no-store"

    # A new rendering gets a new URL; the old one stops answering.
    with session_factory()() as db:
        comp = db.get(Competition, comp_id)
        posters.store(db, comp, comp.image_url, posters.render(_png(600, 800)))
        comp.image_cached_at = comp.image_cached_at.replace(year=comp.image_cached_at.year + 1)
        db.commit()
    fresh = next(
        i
        for i in anon.get("/api/competitions", params={"status": "all", "page_size": 50}).json()["items"]
        if i["slug"] == competition
    )["image"]["thumb_url"]
    assert fresh != card["image"]["thumb_url"]
    assert anon.get(fresh).status_code == 200 and anon.get(card["image"]["thumb_url"]).status_code == 404

    # Removing the image drops the copies at once; the endpoint has nothing to serve.
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": None}).status_code == 200
    assert anon.get(f"/api/competitions/{competition}/poster/thumb").status_code == 404
    with session_factory()() as db:
        assert db.scalar(select(PosterRendition).where(PosterRendition.competition_id == comp_id)) is None


def test_candidates_that_cannot_become_previews_are_never_fetched(competition, monkeypatch):  # noqa: F811
    # Since source previews (test_source_previews.py) an unreviewed candidate may be fetched, but only one that
    # passes the preview check; an address that does not look like the poster still waits for a moderator.
    def boom(url):
        raise AssertionError("must not fetch an image without a right to show it")

    monkeypatch.setattr(posters, "fetch", boom)
    with session_factory()() as db:
        comp = db.scalar(select(Competition).where(Competition.slug == competition))
        comp.image_url, comp.image_rights, comp.image_origin = "https://x.example.org/a.png", "unreviewed", "source"
        db.commit()
        assert posters.render_job(db, {"competition_id": str(comp.id)}) == {"skipped": "relevance unknown"}
        comp.image_rights = "rejected"
        db.commit()
        assert posters.render_job(db, {"competition_id": str(comp.id)}) == {"skipped": "no displayable image"}
        assert posters.render_job(db, {"competition_id": str(uuid.uuid4())}) == {"skipped": "no image"}


# ------------------------------------------------------------------------------ relevance and source-level rights
def test_relevance_reads_only_the_address():
    from conexus.competitions.image_relevance import assess

    assert assess("https://youth.com.vn/images/thumbnail.png").kind == "site_default"
    assert assess("https://x.vn/a.jpg", shared_by=3).kind == "site_default"
    assert assess("https://images2.thanhnien.vn/zoom/2026/11/28/tnw-dsc03143-1795.jpg").kind == "event_photo"
    assert assess("https://static.ybox.vn/2026/11/1/179-geminigeneratedimageiugrmo.jpg").kind == "ai_generated"
    assert (
        assess("https://static.ybox.vn/2026/11/0/1-geoid-discovery-science-contest-poster.jpg").kind == "likely_poster"
    )
    assert assess("https://h.vn/2026/05/tourista-saigon-co-hoi.jpg", title="Tourista Saigon").kind == "likely_poster"
    assert assess("https://static.ybox.vn/2026/11/6/1-thiet-ke-chua-co-ten-43.jpg").kind == "possible_poster"
    old = assess("https://static.ybox.vn/2017/6/4/5a019fee-poster.jpg", edition_year=2026)
    assert old.kind == "possible_poster" and any("2017" in r for r in old.reasons)
    assert assess("https://h.vn/media/115/t115759.jpg").kind == "unknown"


def _source(**kw):
    from conexus.models import Source

    base = dict(
        key="uni-official",
        name="Trường",
        homepage="https://uni.edu.vn",
        domain="uni.edu.vn",
        source_type="university",
        access_method="html_list",
        reliability="official",
        image_policy="reuse_granted",
        image_policy_note="Phòng truyền thông đồng ý bằng email ngày 01/12/2026, lưu tại hồ sơ CX-12.",
    )
    return Source(**{**base, **kw})


def test_numbered_exports_of_one_design_file_are_covers():
    from conexus.competitions.image_relevance import assess, series_size

    covers = [f"https://static.ybox.vn/2026/12/1/17971773938{n}-master-of-science-{n}.jpg" for n in (16, 18, 19)]
    assert series_size(covers[0], covers) == 3
    assert series_size(covers[0], [*covers, "https://other.vn/a/master-of-science-20.jpg"]) == 3  # another site
    assert series_size(covers[0], [covers[0]] * 4) == 1  # one image reused is not a series
    assert assess(covers[0], series=3).kind == "possible_poster"
    assert assess(covers[0], series=2).kind == "unknown"  # two equal names happen by chance
    assert assess("https://x.vn/geminigeneratedimage-2.jpg", series=5).kind == "ai_generated"


def test_waiting_candidates_are_tried_once_when_the_check_starts_to_pass(db):
    import uuid as _uuid

    from conexus.competitions import posters
    from conexus.models import Competition, Job

    tag = _uuid.uuid4().hex[:8]
    comps = []
    for n in (1, 2, 3):
        comps.append(
            Competition(
                slug=f"se-{tag}-{n}",
                title=f"Cuộc thi {n}",
                series_key=f"se {tag} {n}",
                image_url=f"https://{tag}.example.com/{tag}x-{n}.jpg",
                image_source_url=f"https://{tag}.example.com/p{n}",
                image_origin="source",
                image_rights="unreviewed" if n < 3 else "rejected",
            )
        )
    db.add_all(comps)
    db.commit()
    posters.recheck_waiting(db)
    ids = {str(c.id) for c in comps}
    queued = [j for j in db.query(Job).filter(Job.kind == "posters.render") if j.payload["competition_id"] in ids]
    assert {j.payload["competition_id"] for j in queued} == {str(c.id) for c in comps[:2]}  # never a declined one
    for j in queued:
        j.status = "succeeded"
    db.commit()
    posters.recheck_waiting(db)
    assert (
        db.query(Job).filter(Job.kind == "posters.render", Job.payload["competition_id"].astext.in_(ids)).count() == 2
    )


def test_source_permission_applies_only_within_its_scope():
    from conexus.ingestion.pipeline import note_image_candidate
    from conexus.models import Competition

    def run(source, image="https://www.uni.edu.vn/media/poster.jpg", page="https://uni.edu.vn/tin/cuoc-thi"):
        c = Competition(slug="s", title="Cuộc thi", data_origin="ingested")
        note_image_candidate(c, image, page, source.reliability, source=source)
        return c.image_rights, c.image_rights_basis

    assert run(_source()) == ("permission_granted", "source_policy:uni-official")
    # Not granted: no policy, no evidence, not the organiser's own site, image or page on another host.
    assert run(_source(image_policy="none"))[0] == "unreviewed"
    assert run(_source(image_policy_note="  "))[0] == "unreviewed"
    assert run(_source(reliability="aggregator"))[0] == "unreviewed"
    assert run(_source(), image="https://cdn.other.com/poster.jpg")[0] == "unreviewed"
    assert run(_source(), page="https://news.example/uni-story")[0] == "unreviewed"
    assert run(_source(), image="https://notuni.edu.vn/poster.jpg")[0] == "unreviewed"


def test_admin_records_source_permission_only_with_evidence(make_user, db):
    from conexus.models import Source

    src = _source(key=f"pol-{uuid.uuid4().hex[:6]}", image_policy="none", image_policy_note=None)
    agg = _source(key=f"agg-{uuid.uuid4().hex[:6]}", reliability="aggregator", image_policy="none")
    db.add_all([src, agg])
    db.commit()
    admin, mod = make_user(role="admin"), make_user(role="moderator")
    assert mod.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "reuse_granted"}).status_code == 403
    r = admin.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "reuse_granted", "image_policy_note": "ok"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "evidence_required"
    r = admin.patch(f"/api/admin/sources/{agg.id}", json={"image_policy": "reuse_granted"})
    assert r.json()["error"]["code"] == "not_official"
    note = "Email đồng ý của phòng truyền thông ngày 02/12/2026."
    r = admin.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "reuse_granted", "image_policy_note": note})
    assert r.status_code == 200 and r.json()["image_policy"] == "reuse_granted"
    db.expire_all()
    assert db.get(Source, src.id).image_policy_note == note


def test_granting_and_revoking_a_source_policy_updates_existing_candidates(make_user, db):
    from conexus.models import Competition

    key = f"own-{uuid.uuid4().hex[:6]}"
    src = _source(key=key, domain=f"{key}.edu.vn", homepage=f"https://{key}.edu.vn", image_policy="none")
    comp = Competition(
        slug=f"c-{key}",
        title="Cuộc thi có poster",
        data_origin="ingested",
        publication_state="published",
        image_url=f"https://{key}.edu.vn/poster.jpg",
        image_source_url=f"https://{key}.edu.vn/tin/1",
        image_origin="source",
        image_rights="unreviewed",
    )
    db.add_all([src, comp])
    db.commit()
    admin = make_user(role="admin")
    note = "Ban tổ chức đồng ý bằng văn bản số 12/CV ngày 03/12/2026."
    r = admin.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "reuse_granted", "image_policy_note": note})
    assert r.status_code == 200
    db.expire_all()
    c = db.get(Competition, comp.id)
    assert (c.image_rights, c.image_rights_basis) == ("permission_granted", f"source_policy:{key}")
    assert db.scalar(select(Job).where(Job.dedupe_key == f"poster:{comp.id}")) is not None
    admin.patch(f"/api/admin/sources/{src.id}", json={"image_policy": "none"})
    db.expire_all()
    c = db.get(Competition, comp.id)
    assert (c.image_rights, c.image_rights_basis) == ("unreviewed", None)


def test_editing_only_the_description_keeps_the_rendered_poster(make_user, anon, competition, monkeypatch):  # noqa: F811
    mod = make_user("Kiểm duyệt", role="moderator")
    with session_factory()() as db:
        comp_id = db.scalar(select(Competition.id).where(Competition.slug == competition))
    image = {"url": "https://organizer.example.org/same.png", "alt": "Poster", "rights": "permission_granted"}
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": image}).status_code == 200
    monkeypatch.setattr(posters, "fetch", lambda url: (200, "image/png", _png(900, 1200)))
    with session_factory()() as db:
        job = db.scalar(select(Job).where(Job.dedupe_key == f"poster:{comp_id}", Job.status == "queued"))
        posters.render_job(db, job.payload)
        job.status = "succeeded"
        db.commit()

    # Same picture, better description: the copies stay and nothing is queued to fetch it again.
    assert (
        mod.patch(
            f"/api/admin/competitions/{comp_id}", json={"image": {**image, "alt": "Poster chính thức"}}
        ).status_code
        == 200
    )
    with session_factory()() as db:
        assert db.scalar(select(Job).where(Job.dedupe_key == f"poster:{comp_id}", Job.status == "queued")) is None
        assert db.scalar(select(PosterRendition.size).where(PosterRendition.competition_id == comp_id).limit(1))

    # A different picture: the old copies go at once and the new one is queued.
    image2 = {**image, "url": "https://organizer.example.org/other.png"}
    assert mod.patch(f"/api/admin/competitions/{comp_id}", json={"image": image2}).status_code == 200
    with session_factory()() as db:
        assert db.scalar(select(PosterRendition.size).where(PosterRendition.competition_id == comp_id).limit(1)) is None
        job = db.scalar(select(Job).where(Job.dedupe_key == f"poster:{comp_id}", Job.status == "queued"))
        assert job is not None and job.payload["url"] == image2["url"]
