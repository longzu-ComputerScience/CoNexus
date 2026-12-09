"""Opt-in request timing (CONEXUS_SERVER_TIMING=true, refused in production): every API response carries a
Server-Timing header with the number of SQL statements, the time spent in them, and the total handler time. Used by
scripts/perf.mjs to measure query counts per page; it adds nothing when the setting is off."""

from __future__ import annotations

import asyncio
import logging
import os
import time
from contextvars import ContextVar

from sqlalchemy import event
from sqlalchemy.engine import Engine

log = logging.getLogger("conexus.perf")
_stats: ContextVar[list | None] = ContextVar("conexus_query_stats", default=None)


def _before(conn, cursor, statement, parameters, context, executemany):
    conn.info.setdefault("conexus_t0", []).append(time.perf_counter())


def _after(conn, cursor, statement, parameters, context, executemany):
    t0 = conn.info["conexus_t0"].pop()
    stats = _stats.get()
    if stats is not None:
        stats[0] += 1
        stats[1] += time.perf_counter() - t0


def install(app) -> None:
    event.listen(Engine, "before_cursor_execute", _before)
    event.listen(Engine, "after_cursor_execute", _after)

    # Simulated distance to the database (e.g. a function in one region and the database in another), so page
    # loading behaviour can be compared under production-like latency on a local machine.
    added = float(os.environ.get("CONEXUS_PERF_ADDED_LATENCY_MS") or 0) / 1000

    @app.middleware("http")
    async def server_timing(request, call_next):
        if added and request.url.path.startswith("/api/"):
            await asyncio.sleep(added)
        stats = [0, 0.0]
        token = _stats.set(stats)  # the list is shared with the threadpool copy of this context
        t0 = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            _stats.reset(token)
        total = (time.perf_counter() - t0) * 1000
        response.headers["Server-Timing"] = (
            f'db;dur={stats[1] * 1000:.1f};desc="{stats[0]} queries", app;dur={total:.1f}'
        )
        response.headers["X-Query-Count"] = str(stats[0])
        log.info("perf %s %s status=%s queries=%d", request.method, request.url.path, response.status_code, stats[0])
        return response
