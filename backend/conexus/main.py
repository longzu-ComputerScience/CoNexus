"""FastAPI application: routers, CSRF guard, security headers, health checks."""

from __future__ import annotations

import logging
import threading
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text

import conexus.ingestion.pipeline  # noqa: F401  (job handlers used by enqueue-only endpoints)
import conexus.tasks  # noqa: F401
from conexus import errors
from conexus.api import admin, assistant, auth, competitions, github, insights, me, organizer, reference, social, teams
from conexus.config import get_settings
from conexus.db import get_engine
from conexus.search import embeddings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


class RedactOAuthCallbacks(logging.Filter):
    """Access logs show OAuth callbacks without their query string, which carries the authorization code."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str):
            path, _, query = args[2].partition("?")
            if query and path.endswith("/callback"):
                record.args = (*args[:2], f"{path}?[redacted]", *args[3:])
        return True


logging.getLogger("uvicorn.access").addFilter(RedactOAuthCallbacks())


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # The embedding model loads on first use; loading it here, off the request path, spares the first search.
    threading.Thread(target=embeddings.warm, name="embedding-warm-up", daemon=True).start()
    yield


app = FastAPI(
    lifespan=lifespan,
    title="CoNexus API",
    version="0.1.0",
    description="Competition discovery and evidence-based team formation for students in Ho Chi Minh City.",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    redoc_url=None,
)
errors.install(app)

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def csrf_and_headers(request: Request, call_next):
    """Cookie sessions + SameSite=Lax, plus: unsafe requests must carry X-Requested-With and, when the browser
    sends Origin, it must be our own web origin. Cross-site forms cannot set custom headers."""
    if request.method in UNSAFE and request.url.path.startswith("/api/"):
        if request.headers.get("x-requested-with") != "conexus":
            return JSONResponse(
                {"error": {"code": "csrf", "message": "Yêu cầu không hợp lệ.", "details": None}}, status_code=403
            )
        origin = request.headers.get("origin")
        if origin:
            allowed = {_origin(get_settings().public_web_url), _origin(str(request.base_url))}
            if _origin(origin) not in allowed:
                return JSONResponse(
                    {"error": {"code": "csrf", "message": "Nguồn yêu cầu không hợp lệ.", "details": None}},
                    status_code=403,
                )
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    if request.url.path.startswith("/api/") and request.url.path not in ("/api/docs", "/api/openapi.json"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


def _origin(url: str) -> str:
    p = urlsplit(url)
    return f"{p.scheme}://{p.netloc}".lower()


for module in (auth, me, reference, competitions, teams, social, github, organizer, admin, insights, assistant):
    app.include_router(module.router)
app.include_router(insights.public)
app.include_router(auth.staff_router)

if get_settings().server_timing:
    if get_settings().env == "production":
        raise RuntimeError("CONEXUS_SERVER_TIMING must not be enabled in production")
    from conexus import perf

    perf.install(app)


@app.get("/healthz", include_in_schema=False)
def healthz():
    return {"status": "ok"}


@app.get("/readyz", include_in_schema=False)
def readyz():
    with get_engine().connect() as conn:
        conn.execute(text("SELECT 1"))
        pending = conn.execute(
            text("SELECT count(*) FROM jobs WHERE status = 'queued' AND run_after < now() - interval '30 minutes'")
        ).scalar_one()
    return {"status": "ok", "stale_jobs": pending}
