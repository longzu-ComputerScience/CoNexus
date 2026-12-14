import base64

import httpx
import pytest

from conexus.ingestion import fetch
from conexus.ingestion.fetch import Fetcher, FetchError, strip_inline_data


def _fetcher(monkeypatch, body: bytes, ctype: str, max_bytes: int) -> Fetcher:
    monkeypatch.setattr(fetch, "assert_public_url", lambda url: None)
    f = Fetcher(max_bytes=max_bytes)
    reply = httpx.Response(200, content=body, headers={"content-type": ctype})
    f._client = httpx.Client(transport=httpx.MockTransport(lambda req: reply))
    return f


def _page(image_bytes: int) -> bytes:
    img = base64.b64encode(b"\x89PNG" + b"\0" * image_bytes).decode()
    html = f'<html><body><h1>Cuộc thi</h1><img src="data:image/png;base64,{img}"><p>Hạn đăng ký 30/12</p></body></html>'
    return html.encode()


def test_strip_inline_data_keeps_text_and_small_uris():
    small = b'<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'
    page = _page(10_000) + small
    out = strip_inline_data(page)
    assert "Hạn đăng ký 30/12".encode() in out and small in out
    assert len(out) < 300


def test_html_heavy_with_inline_images_is_read_without_them(monkeypatch):
    f = _fetcher(monkeypatch, _page(40_000), "text/html; charset=utf-8", max_bytes=20_000)
    res = f._raw_get("https://example.org/a", check_robots=False, delay=0)
    assert "Hạn đăng ký 30/12" in res.text and "base64," not in res.text


def test_oversized_html_text_and_other_types_still_fail(monkeypatch):
    f = _fetcher(monkeypatch, b"<p>" + b"x" * 30_000 + b"</p>", "text/html", max_bytes=20_000)
    with pytest.raises(FetchError, match="too large"):
        f._raw_get("https://example.org/a", check_robots=False, delay=0)
    f = _fetcher(monkeypatch, _page(100_000), "text/html", max_bytes=20_000)  # beyond the 4x hard cap
    with pytest.raises(FetchError, match="too large"):
        f._raw_get("https://example.org/a", check_robots=False, delay=0)
    f = _fetcher(monkeypatch, b"\0" * 30_000, "application/pdf", max_bytes=20_000)
    with pytest.raises(FetchError, match="too large"):
        f._raw_get("https://example.org/a.pdf", check_robots=False, delay=0)


def test_replay_is_offline_and_immutable_even_on_miss_or_refresh(monkeypatch, tmp_path):
    import hashlib
    import json

    from conexus.config import get_settings

    url = "https://example.org/a"
    key = hashlib.sha256(url.encode()).hexdigest()
    folder = tmp_path / key[:2]
    folder.mkdir()
    body = folder / f"{key}.bin"
    body.write_bytes(b"old")
    meta = {"final_url": url, "status": 200, "content_type": "text/html"}
    (folder / f"{key}.json").write_text(json.dumps(meta))
    monkeypatch.setattr(get_settings(), "fetch_cache_dir", str(tmp_path))
    f = _fetcher(monkeypatch, b"new", "text/html", 500)
    assert f.get(url, delay=0).body == b"new"
    assert f.get(url, delay=0, use_cache=False).body == b"new"
    f.close()
    replay = Fetcher(cache="replay")
    monkeypatch.setattr(replay, "_fetch", lambda *args: pytest.fail("network during replay"))
    hit = replay.get(url)
    assert hit.from_cache and hit.body == b"old"
    with pytest.raises(FetchError, match="missing"):
        replay.get(url + "2")
    with pytest.raises(FetchError, match="live"):
        replay.get(url, use_cache=False)
    replay.close()
    assert body.read_bytes() == b"old" and len(list(folder.iterdir())) == 2
    monkeypatch.setattr(get_settings(), "env", "production")
    with pytest.raises(ValueError):
        Fetcher(cache="replay")
