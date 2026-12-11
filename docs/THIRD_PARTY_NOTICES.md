# Third-party notices

CoNexus uses the components below. Versions are the ones locked on 2026-11-30 (`backend/uv.lock`,
`frontend/package-lock.json`); transitive dependencies keep their own licenses inside the installed packages.

## Brand assets: action needed by the project owner

The logo files in `frontend/public/brand/` are vector reconstructions of the owner-supplied reference image. The
wordmark matches **Segoe UI Bold** and was redrawn as outlined paths, so no font file is embedded or shipped.
Segoe UI is a Microsoft typeface. Whether its outlines may be used in a logo depends on Microsoft's font terms
and on how the original artwork was licensed. **The owner should confirm this before public launch**, or have the
wordmark redrawn in an openly licensed typeface (for example Be Vietnam Pro, which the interface already uses).

## Fonts

| Component | License | Notes |
|---|---|---|
| Be Vietnam Pro | SIL Open Font License 1.1 | Loaded through `next/font/google` and self-hosted at build time |

## Models

| Component | License | Notes |
|---|---|---|
| `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` (ONNX build fetched by fastembed) | Apache-2.0 | Local embeddings for semantic search. Downloaded on first use, not committed |

No model is bundled. The assistant can call a hosted model when the operator configures a provider and key
(Anthropic, OpenAI, Google Gemini or an OpenAI-compatible gateway); each provider's own terms apply to that use.
Without one, no hosted model is called (see `docs/architecture.md`, "AI assistant").

## Backend (Python)

| Package | Version | License |
|---|---|---|
| FastAPI | 0.165.0 | MIT |
| Uvicorn | 0.55.0 | BSD-3-Clause |
| SQLAlchemy | 2.0.58 | MIT |
| psycopg | 3.3.9 | LGPL-3.0-only (used unmodified as a library) |
| Alembic | 1.20.1 | MIT |
| Pydantic / pydantic-settings | 2.14.4 / 2.16.3 | MIT |
| email-validator | 2.4.0 | Unlicense |
| argon2-cffi | 25.1.0 | MIT |
| HTTPX | 0.29.0 | BSD-3-Clause |
| Anthropic Python SDK (optional `llm` extra) | 0.125.0 | MIT |
| Trafilatura | 2.4.0 | Apache-2.0 |
| lxml | 6.2.0 | BSD-3-Clause |
| feedparser | 6.0.14 | BSD-2-Clause |
| python-dateutil | 2.9.0.post0 | Apache-2.0 / BSD-3-Clause |
| RapidFuzz | 3.14.6 | MIT |
| Google OR-Tools (CP-SAT) | 9.15 | Apache-2.0 |
| pgvector-python | 0.5.1 | MIT |
| PyYAML | 6.0.4 | MIT |
| cryptography | 46.0.7 | Apache-2.0 OR BSD-3-Clause |
| pypdf | 6.21.4 | BSD-3-Clause |
| tzdata | 2026.6 | Apache-2.0 |
| python-multipart | 0.0.34 | Apache-2.0 |
| fastembed (optional extra) | 0.9.1 | Apache-2.0 |
| ONNX Runtime (via fastembed) | 1.32.0 | MIT |
| pytest, Ruff (development only) | | MIT |

## Frontend (JavaScript)

| Package | Version | License |
|---|---|---|
| Next.js | 16.4.6 | MIT |
| React / React DOM | 19.3.0 | MIT |
| Radix UI primitives (dialog, dropdown-menu, popover, slider, switch, tabs, tooltip) | 1.2–2.2 | MIT |
| React Flow (`@xyflow/react`) | 13.0.3 | MIT |
| SWR | 2.5.1 | MIT |
| Lucide React | 1.84.0 | ISC |
| clsx, server-only | | MIT |
| Tailwind CSS / `@tailwindcss/turbopack` | 4.3.3 | MIT |
| TypeScript (development) | 5.9.3 | Apache-2.0 |
| ESLint, eslint-config-next (development) | | MIT |
| Playwright Test (development) | 1.65.1 | Apache-2.0 |
| axe-core Playwright (development) | 4.14.1 | MPL-2.0 |

## Infrastructure images

| Image | License |
|---|---|
| `pgvector/pgvector:0.8.0-pg16` (PostgreSQL + pgvector) | PostgreSQL License |
| `python:3.12-slim-bookworm`, `node:22-bookworm-slim` | Debian/Python/Node.js licenses of the respective images |
| `ghcr.io/astral-sh/uv` | Apache-2.0 / MIT |

## Referenced, not included

- **SkillConnect** (public GitHub repository, no license file): studied as a concept reference only. No code was
  copied. Its "language bytes → role percentage" approach is the anti-pattern this project avoids.
- **ESCO** skills classification: evaluated as a taxonomy source and not used. Its occupations and skills are too
  generic for student competitions and lack Vietnamese labels. The CoNexus taxonomy
  (`backend/conexus/skills/data/taxonomy.yaml`) is original work.
- Competition pages from third-party sites are processed into facts with short evidence quotes and links back to
  the source. Their full text is not retained or redistributed (see `docs/data-sources.md`).
