# syntax=docker/dockerfile:1.7
# CoNexus API and worker image (same image, different command; see docker-compose.yml).

FROM ghcr.io/astral-sh/uv:0.13.9 AS uv

FROM python:3.12-slim-bookworm AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
# Dependencies first so source edits do not invalidate the layer.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --extra embeddings --extra llm
COPY conexus ./conexus
COPY alembic ./alembic
COPY alembic.ini ./
RUN uv sync --frozen --no-dev --extra embeddings --extra llm

FROM python:3.12-slim-bookworm
RUN useradd --create-home --uid 10001 conexus
WORKDIR /app
COPY --from=build --chown=conexus:conexus /app /app
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    CONEXUS_EMBEDDING_CACHE_DIR=/home/conexus/.cache/conexus/models
USER conexus
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')" || exit 1
CMD ["uvicorn", "conexus.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-proxy-headers"]
