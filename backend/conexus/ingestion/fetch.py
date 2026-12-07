"""Polite, SSRF-safe HTTP fetching for the ingestion pipeline and user-submitted URLs."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import re
import socket
import threading
import time
import urllib.robotparser
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

from conexus.config import get_settings

ALLOWED_CONTENT_TYPES = (
    "text/html",
    "application/xhtml+xml",
    "application/rss+xml",
    "application/atom+xml",
    "application/xml",
    "text/xml",
    "application/json",
    "application/ld+json",
    "text/plain",
    "application/pdf",
)
MAX_REDIRECTS = 5


class FetchError(Exception):
    def __init__(self, message: str, *, permanent: bool = False, status: int | None = None):
        super().__init__(message)
        self.permanent = permanent
        self.status = status


class BlockedByPolicy(FetchError):
    """The fetch is not allowed (robots.txt, private network, scheme). Never retried."""

    def __init__(self, message: str):
        super().__init__(message, permanent=True)


@dataclass
class FetchResult:
    url: str
    final_url: str
    status: int
    content_type: str
    body: bytes

    @property
    def text(self) -> str:
        enc = "utf-8"
        if "charset=" in self.content_type:
            enc = self.content_type.split("charset=")[-1].split(";")[0].strip() or "utf-8"
        try:
            return self.body.decode(enc, errors="replace")
        except LookupError:
            return self.body.decode("utf-8", errors="replace")


def normalize_url(url: str) -> str:
    """Canonical form used for de-duplication: lowercase host, no fragment, no tracking params."""
    parts = urlsplit(url.strip())
    query = "&".join(
        p for p in parts.query.split("&") if p and not p.lower().startswith(("utm_", "fbclid", "gclid", "ref="))
    )
    path = parts.path or "/"
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path, query, ""))


HTML_INLINE_FACTOR = 4  # an HTML page may be read up to 4x crawler_max_bytes before inline data is dropped
_INLINE_DATA = re.compile(rb"data:[\w.+-]+/[\w.+-]+;base64,[A-Za-z0-9+/=\s]{256,}")


def strip_inline_data(body: bytes) -> bytes:
    """Replace large base64 data: URIs in an HTML body with an empty data: URI; text content is untouched."""
    return _INLINE_DATA.sub(b"data:,", body)


def _ip_is_public(ip: str) -> bool:
    addr = ipaddress.ip_address(ip)
    return not (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
        or (addr.version == 6 and addr.ipv4_mapped is not None and not _ip_is_public(str(addr.ipv4_mapped)))
    )


def assert_public_url(url: str) -> None:
    """Reject non-http(s) URLs and hosts that resolve to private, loopback or link-local addresses."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise BlockedByPolicy(f"scheme not allowed: {parts.scheme}")
    if parts.username or parts.password:
        raise BlockedByPolicy("credentials in URL are not allowed")
    host = parts.hostname
    if not host:
        raise BlockedByPolicy("missing host")
    port = parts.port or (443 if parts.scheme == "https" else 80)
    if port not in (80, 443):
        raise BlockedByPolicy(f"port not allowed: {port}")
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise FetchError(f"DNS resolution failed for {host}") from exc
    for info in infos:
        if not _ip_is_public(info[4][0]):
            raise BlockedByPolicy(f"{host} resolves to a non-public address")


class Fetcher:
    """One instance per worker process. Thread-safe per-host politeness and robots caching."""

    def __init__(
        self,
        user_agent: str | None = None,
        timeout: float | None = None,
        max_bytes: int | None = None,
        *,
        content_types: frozenset[str] | None = None,
    ):
        s = get_settings()
        self.user_agent = user_agent or s.crawler_user_agent
        self.timeout = timeout or s.crawler_timeout_s
        self.max_bytes = max_bytes or s.crawler_max_bytes
        self.content_types = content_types
        self._robots: dict[str, tuple[float, urllib.robotparser.RobotFileParser | None]] = {}
        self._last_hit: dict[str, float] = {}
        self._lock = threading.Lock()
        self._client = httpx.Client(
            timeout=self.timeout,
            follow_redirects=False,
            headers={"User-Agent": self.user_agent, "Accept-Language": "vi,en;q=0.8"},
        )

    def close(self) -> None:
        self._client.close()

    def _robots_for(self, url: str) -> urllib.robotparser.RobotFileParser | None:
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        cached = self._robots.get(origin)
        if cached and time.monotonic() - cached[0] < 6 * 3600:
            return cached[1]
        parser: urllib.robotparser.RobotFileParser | None = urllib.robotparser.RobotFileParser()
        try:
            res = self._raw_get(origin + "/robots.txt", check_robots=False, delay=0)
            if res.status >= 400:
                # No robots.txt (404) means no restrictions; 401/403 is treated the same per RFC 9309.
                parser.parse([])
            else:
                parser.parse(res.text.splitlines())
        except FetchError:
            # Unreachable robots.txt (5xx/network): RFC 9309 says assume complete disallow.
            parser = None
        self._robots[origin] = (time.monotonic(), parser)
        return parser

    def robots_allows(self, url: str) -> tuple[bool, float | None]:
        parser = self._robots_for(url)
        if parser is None:
            return False, None
        allowed = parser.can_fetch(self.user_agent, url)
        delay = parser.crawl_delay(self.user_agent)
        return allowed, float(delay) if delay is not None else None

    def _wait_turn(self, host: str, delay: float) -> None:
        with self._lock:
            now = time.monotonic()
            wait = self._last_hit.get(host, 0) + delay - now
            self._last_hit[host] = max(now, self._last_hit.get(host, 0) + delay)
        if wait > 0:
            time.sleep(wait)

    def _raw_get(self, url: str, *, check_robots: bool, delay: float) -> FetchResult:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            assert_public_url(current)
            if check_robots:
                allowed, robots_delay = self.robots_allows(current)
                if not allowed:
                    raise BlockedByPolicy(f"robots.txt disallows {current}")
                host_delay = max(delay, robots_delay or 0)
            else:
                host_delay = delay
            self._wait_turn(urlsplit(current).netloc, host_delay)
            try:
                with self._client.stream("GET", current) as resp:
                    peer = resp.extensions.get("network_stream")
                    if peer is not None:
                        addr = peer.get_extra_info("server_addr")
                        if addr and not _ip_is_public(addr[0]):
                            raise BlockedByPolicy("connected peer is not a public address")
                    if resp.status_code in (301, 302, 303, 307, 308):
                        location = resp.headers.get("location")
                        if not location:
                            raise FetchError("redirect without location", status=resp.status_code)
                        current = urljoin(current, location)
                        continue
                    ctype = resp.headers.get("content-type", "").lower()
                    # HTML may carry images inlined as base64 data: URIs (one news site ships 7 MB pages that are
                    # 99% two inline images). Read such pages up to a hard cap, drop the inline payloads, and apply
                    # the normal limit to what is left.
                    html = self.content_types is None and "html" in ctype
                    cap = self.max_bytes * HTML_INLINE_FACTOR if html else self.max_bytes
                    body = bytearray()
                    for chunk in resp.iter_bytes():
                        body.extend(chunk)
                        if len(body) > cap:
                            raise FetchError("response too large", permanent=True)
                    data = strip_inline_data(bytes(body)) if html and len(body) > self.max_bytes else bytes(body)
                    if len(data) > self.max_bytes:
                        raise FetchError("response too large", permanent=True)
                    return FetchResult(url, current, resp.status_code, ctype, data)
            except httpx.TimeoutException as exc:
                raise FetchError(f"timeout fetching {current}") from exc
            except httpx.HTTPError as exc:
                raise FetchError(f"network error fetching {current}: {exc.__class__.__name__}") from exc
        raise FetchError("too many redirects", permanent=True)

    def _cache_paths(self, url: str) -> tuple[Path, Path] | None:
        root = get_settings().fetch_cache_dir
        if not root:
            return None
        key = hashlib.sha256(url.encode()).hexdigest()
        base = Path(root) / key[:2]
        return base / f"{key}.bin", base / f"{key}.json"

    def get(self, url: str, *, delay: float | None = None, use_cache: bool = True) -> FetchResult:
        # Media bytes must follow the caller's rights and storage workflow, outside the document cache.
        paths = self._cache_paths(url) if self.content_types is None else None
        if paths and use_cache and paths[0].exists():
            meta = json.loads(paths[1].read_text(encoding="utf-8"))
            return FetchResult(url, meta["final_url"], meta["status"], meta["content_type"], paths[0].read_bytes())
        res = self._fetch(url, delay)
        if paths:
            paths[0].parent.mkdir(parents=True, exist_ok=True)
            paths[0].write_bytes(res.body)
            paths[1].write_text(
                json.dumps({"final_url": res.final_url, "status": res.status, "content_type": res.content_type}),
                encoding="utf-8",
            )
        return res

    def _fetch(self, url: str, delay: float | None) -> FetchResult:
        res = self._raw_get(
            url, check_robots=True, delay=delay if delay is not None else get_settings().crawler_default_delay_s
        )
        if res.status in (404, 410):
            raise FetchError(f"HTTP {res.status}", permanent=True, status=res.status)
        if res.status == 429 or res.status >= 500:
            raise FetchError(f"HTTP {res.status}", status=res.status)
        if res.status >= 400:
            raise FetchError(f"HTTP {res.status}", permanent=True, status=res.status)
        base_type = res.content_type.split(";")[0].strip()
        allowed = self.content_types if self.content_types is not None else ALLOWED_CONTENT_TYPES
        if (base_type or self.content_types is not None) and base_type not in allowed:
            raise FetchError(f"unsupported content type {base_type}", permanent=True)
        return res
