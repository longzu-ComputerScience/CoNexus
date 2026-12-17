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
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Literal
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

from conexus.config import get_settings
from conexus.ingestion import policy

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
    def __init__(self, message: str, *, permanent: bool = False, status: int | None = None, retry_after: float = 0):
        super().__init__(message)
        self.permanent = permanent
        self.status = status
        self.retry_after = retry_after


class BlockedByPolicy(FetchError):
    """The fetch is not allowed (robots.txt, private network, scheme). Never retried."""

    def __init__(self, message: str, *, status: int | None = None):
        super().__init__(message, permanent=True, status=status)


@dataclass
class FetchResult:
    url: str
    final_url: str
    status: int
    content_type: str
    body: bytes
    from_cache: bool = False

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
    try:
        parts = urlsplit(url)
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError as exc:
        raise BlockedByPolicy("invalid URL") from exc
    if parts.scheme not in ("http", "https"):
        raise BlockedByPolicy(f"scheme not allowed: {parts.scheme}")
    if parts.username or parts.password:
        raise BlockedByPolicy("credentials in URL are not allowed")
    host = parts.hostname
    if not host:
        raise BlockedByPolicy("missing host")
    if port not in (80, 443):
        raise BlockedByPolicy(f"port not allowed: {port}")
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise FetchError(f"DNS resolution failed for {host}") from exc
    for info in infos:
        if not _ip_is_public(info[4][0]):
            raise BlockedByPolicy(f"{host} resolves to a non-public address")


def _retry_after(header: str | None) -> float:
    if header:
        try:
            if header.isdecimal():
                return min(int(header), 315360000)
            return max(0, (parsedate_to_datetime(header) - datetime.now(UTC)).total_seconds())
        except (ValueError, TypeError, OverflowError):
            pass
    return 0


class Fetcher:
    """One instance per worker process. Thread-safe per-host politeness and robots caching."""

    def __init__(
        self,
        user_agent: str | None = None,
        timeout: float | None = None,
        max_bytes: int | None = None,
        content_types: tuple[str, ...] = ALLOWED_CONTENT_TYPES,
        *,
        cache: Literal["off", "replay"] = "off",
    ):
        s = get_settings()
        if cache not in ("off", "replay"):
            raise ValueError("Unknown fetch mode")
        if cache == "replay" and (s.env == "production" or not s.fetch_cache_dir):
            raise ValueError("Replay needs an explicit evaluation cache outside production")
        self.replay_dir = Path(s.fetch_cache_dir) if cache == "replay" else None
        self.content_types = content_types
        self.user_agent = user_agent or s.crawler_user_agent
        self.timeout = timeout or s.crawler_timeout_s
        self.max_bytes = max_bytes or s.crawler_max_bytes
        self._robots: dict[str, tuple[float, urllib.robotparser.RobotFileParser | FetchError]] = {}
        self._last_hit: dict[str, float] = {}
        self._lock = threading.Lock()
        self._client = httpx.Client(
            timeout=self.timeout,
            follow_redirects=False,
            headers={"User-Agent": self.user_agent, "Accept-Language": "vi,en;q=0.8"},
        )

    def close(self) -> None:
        self._client.close()

    def _robots_for(self, url: str) -> urllib.robotparser.RobotFileParser:
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        cached = self._robots.get(origin)
        if cached and time.monotonic() < cached[0]:
            result = cached[1]
            if isinstance(result, FetchError):
                raise FetchError(str(result), status=result.status, retry_after=cached[0] - time.monotonic())
            return result
        parser = urllib.robotparser.RobotFileParser()
        try:
            res = self._raw_get(origin + "/robots.txt", check_robots=False, delay=0)
            if res.status in (404, 410):
                parser.parse([])
            elif 200 <= res.status < 300:
                parser.parse(res.text.lstrip("\ufeff").splitlines())
            elif res.status in (401, 403):
                raise BlockedByPolicy(f"robots.txt HTTP {res.status}", status=res.status)
            else:
                raise FetchError(f"robots.txt HTTP {res.status}", status=res.status)
        except BlockedByPolicy:
            raise
        except FetchError as exc:
            retry = max(900, exc.retry_after)
            error = FetchError(
                f"robots.txt unavailable ({exc.status or 'network'})", status=exc.status, retry_after=retry
            )
            self._robots[origin] = (time.monotonic() + retry, error)
            raise error from exc
        self._robots[origin] = (time.monotonic() + 6 * 3600, parser)
        return parser

    def robots_allows(self, url: str) -> tuple[bool, float | None]:
        parser = self._robots_for(url)
        allowed = parser.can_fetch(self.user_agent, url)
        delay = parser.crawl_delay(self.user_agent)
        return allowed, float(delay) if delay is not None else None

    def advertised_maps(self, url: str) -> list[str]:
        """Passive metadata from a robots check already made for an approved page."""
        if self.replay_dir is not None:
            return []
        return (self._robots_for(url).site_maps() or [])[:4]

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
            minimum = policy.check(current)
            assert_public_url(current)
            if check_robots:
                allowed, robots_delay = self.robots_allows(current)
                if not allowed:
                    raise BlockedByPolicy(f"robots.txt disallows {current}")
                host_delay = max(delay, minimum, robots_delay or 0)
            else:
                host_delay = delay
            self._wait_turn(policy.hostname(current), host_delay)
            try:
                with self._client.stream("GET", current) as resp:
                    peer = resp.extensions.get("network_stream")
                    if peer is not None:
                        addr = peer.get_extra_info("server_addr")
                        if addr and not _ip_is_public(addr[0]):
                            raise BlockedByPolicy("connected peer is not a public address")
                    code = resp.status_code
                    if code in (401, 403):
                        raise BlockedByPolicy(f"HTTP {code} access denied", status=code)
                    if code == 429 or code >= 500:
                        retry = max(900 if code == 429 else 0, _retry_after(resp.headers.get("Retry-After")))
                        if retry:
                            policy.defer(policy.hostname(current), retry)
                        raise FetchError(f"HTTP {code}", status=code, retry_after=retry)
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
                    html = "html" in ctype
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

    def get(self, url: str, *, delay: float | None = None, use_cache: bool = True) -> FetchResult:
        """Live never touches the corpus. Replay is read-only, including on a miss or forced refresh."""
        if self.replay_dir is None:
            return self._fetch(url, delay)
        if not use_cache:
            raise FetchError("live fetch requested during replay", permanent=True)
        key = hashlib.sha256(url.encode()).hexdigest()
        base = self.replay_dir / key[:2]
        try:
            meta = json.loads((base / f"{key}.json").read_text(encoding="utf-8"))
            return FetchResult(
                url,
                meta["final_url"],
                meta["status"],
                meta["content_type"],
                (base / f"{key}.bin").read_bytes(),
                from_cache=True,
            )
        except (OSError, ValueError, TypeError, KeyError) as exc:
            raise FetchError(f"missing or invalid replay entry {key}", permanent=True) from exc

    def _fetch(self, url: str, delay: float | None) -> FetchResult:
        res = self._raw_get(
            url, check_robots=True, delay=delay if delay is not None else get_settings().crawler_default_delay_s
        )
        if res.status in (401, 403):
            raise BlockedByPolicy(f"HTTP {res.status}", status=res.status)
        if res.status in (404, 410):
            raise FetchError(f"HTTP {res.status}", permanent=True, status=res.status)
        if res.status == 429 or res.status >= 500:
            raise FetchError(f"HTTP {res.status}", status=res.status)
        if res.status >= 400:
            raise FetchError(f"HTTP {res.status}", permanent=True, status=res.status)
        base_type = res.content_type.split(";")[0].strip()
        if base_type and base_type not in self.content_types:
            raise FetchError(f"unsupported content type {base_type}", permanent=True)
        return res
