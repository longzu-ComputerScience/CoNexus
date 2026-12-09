<p align="center"><img src="frontend/public/brand/conexus-logo-light.svg" alt="CoNexus" width="320"></p>

# CoNexus

**Nền tảng khám phá cuộc thi và hình thành đội nhóm sinh viên liên trường.** Where talent meets opportunity.

CoNexus collects competition announcements from university, club, organiser and aggregator sources for students
in Ho Chi Minh City. It keeps per-field provenance and leaves facts unknown when the source does not state them.
Students get an evidence-based skill profile, and the app helps them form complementary teams with an explainable
optimiser.

- **Competition intelligence**: registry of 22 sources. The pipeline runs discovery → fetch (robots.txt, SSRF
  guard, politeness) → parse → classify → extract → resolve → reconcile → publish → monitor. Each field carries
  its source, evidence quote and time. Moderation states and conflict review are built in.
- **Search**: Vietnamese natural-language queries with or without diacritics, turned into removable filter chips.
  Hybrid retrieval (full-text, trigram, multilingual embeddings, topics) fused with RRF. Eligibility is checked
  deterministically as eligible / ineligible / unknown.
- **Skill intelligence**: a 167-skill Vietnamese/English taxonomy. Evidence comes from the profile, projects and
  opt-in GitHub repositories (static manifest/import analysis only, ownership verified). It is shown as evidence
  strength, never as a proficiency score.
- **Teams**: lifecycle with capacity and one-team-per-competition enforced in the database and safe under
  concurrent requests. Includes invitations, join requests, a candidate pool, reciprocal matching, and an
  **Interactive Team Composer** (coverage matrix, CP-SAT optimisation, alternatives, "why this team").
- **AI assistant** (`/assistant`, and "Hỏi trợ lý" on each competition): finds competitions, checks the signed-in
  student's eligibility, recommends competitions (eligible first), finds teams, shows a team's skill gaps by role
  and drafts a recruitment post. The model calls typed, read-only tools over the same engines; eligibility,
  ranking and permissions stay in the backend. Works with Anthropic, OpenAI, Gemini or an OpenAI-compatible
  gateway, falls back to a second provider and then to a labelled no-model path.
- **Team chat** per team, for its current members only, plus role-coverage charts and CV-based profile
  suggestions that the student reviews before anything is saved.
- **Organiser and admin consoles** with an audit log. Personal data can be exported and accounts deleted.

## Repository layout

```
backend/    FastAPI app, ingestion worker, matching engine, Alembic migrations, tests, eval/ (benchmarks + gold data)
frontend/   Next.js 16 App Router UI (Vietnamese), Playwright end-to-end tests
docs/       architecture, data sources, evaluation, delivery report
```

## Run it locally

Requirements: Docker, Python 3.12 with [uv](https://docs.astral.sh/uv/), Node.js 22. The default ports avoid
3000/8000 (3010 web, 8010 API, 5433 Postgres); change them in `.env` if needed.

**First time only** (installs dependencies and loads data):

```bash
cp .env.example .env                      # root: used by docker compose
cp .env.example backend/.env              # backend: used by local runs (set CONEXUS_DATABASE_URL to match)
docker compose up -d db                   # PostgreSQL 16 + pgvector on 127.0.0.1:5433

cd backend
uv sync --extra embeddings
uv run alembic upgrade head
uv run python -m conexus.cli seed         # taxonomy, institutions, source registry
uv run python -m conexus.cli sync         # queue a crawl of every active source
uv run python -m conexus.cli run-jobs     # drain the queue in the foreground (respects crawl delays)
uv run python -m conexus.cli dev-fixtures # 8 fictional students + admin@example.com; refused in production

cd ../frontend
npm ci
```

**Every day, one command from the repository root:**

```bash
npm run dev:all
```

This starts the Postgres container if it is not running and applies migrations. It then runs the API (8010),
the job worker with its scheduler, and the web app (3010) in one terminal, with each log line prefixed by
`[api]`, `[worker]` or `[web]`. "CoNexus is ready" is printed once everything answers. Ctrl+C stops all of it,
and if one service crashes the others are stopped too. Root `package.json` has no dependencies.

| Variant | Effect |
|---|---|
| `npm run dev:all -- --no-worker` | No worker: no crawling, reminders, GitHub analysis or email retries (account emails are still sent right after the request) |
| `npm run dev:all -- --reload` | API restarts on Python changes (`uvicorn --reload`) |
| `npm run dev:all -- --no-db` | Use your own Postgres instead of the container |
| `npm run dev:api`, `dev:worker`, `dev:web`, `dev:db` | A single service |

Ports follow `CONEXUS_WEB_PORT`, `CONEXUS_API_PORT` and `CONEXUS_DB_PORT`. If a port is taken, the script says
which one and stops instead of starting a half-working stack.

Fixture accounts use the password `conexus-dev-2026` (development only, see `backend/conexus/devdata.py`). To
create a real administrator, run `uv run python -m conexus.cli create-admin --email you@example.org`.
Staff sign in at `/admin/login` (fixture: `admin@example.com`); moderators and admins share the portal, with
analytics, users, the audit log and source settings for admins only (see `docs/architecture.md`, "Admin portal").

The whole stack can also run in containers: `docker compose --profile full up --build`. The images are defined
but were not built on the development machine (see the delivery report).

### AI assistant configuration

The assistant needs no key to run: without one it answers from the database through a keyword router and labels
those replies as not coming from a model. To enable a model, set in `backend/.env` (or the server environment):

```bash
CONEXUS_LLM_PROVIDER=anthropic            # anthropic | openai | gemini | openai_compatible
CONEXUS_LLM_MODEL=claude-opus-5-5         # required; use a model id your account can call
ANTHROPIC_API_KEY=...                     # or OPENAI_API_KEY / GEMINI_API_KEY; CONEXUS_-prefixed names work too
# optional second provider, tried when the first fails (it receives the same request data):
CONEXUS_LLM_FALLBACK_PROVIDER=openai
CONEXUS_LLM_FALLBACK_MODEL=...
```

Install the Anthropic SDK with `uv sync --extra embeddings --extra llm` (the Docker image includes it). Keys are read
on the server only and never sent to the browser. `GET /api/assistant/status` shows whether a model is configured,
and `uv run python -m eval.assistant` measures tool selection on 15 representative requests for both paths.

### Other commands

| Command | Purpose |
|---|---|
| `uv run python -m conexus.cli submit-seeds [--file f]` | Submit curated URLs (`conexus/data/seed_urls.txt`) as user submissions |
| `uv run python -m conexus.cli reprocess [--reset]` | Re-run extraction after rule changes (`--reset` rebuilds ingested competitions; not allowed in production) |
| `uv run python -m conexus.cli reindex` | Rebuild search documents and embeddings |
| `uv run pytest` | Backend tests (creates an isolated `conexus_test` database) |
| `uv run ruff check conexus eval tests` and `uv run ruff format --check conexus eval tests` | Backend lint and formatting used by CI |
| `npm run lint && npm run typecheck && npm run build` | Frontend checks |
| `PW_CHANNEL=msedge npm run test:e2e` | Playwright desktop + Pixel 7 journeys and axe scans (needs API, web and fixtures running) |
| `uv run python -m conexus.cli repair-field-states [--apply]` | Find (and fix) accepted field values left behind when a value changed |
| `uv run python -m conexus.cli poster-report` | Cover images of live competitions by status (official, approved, auto-approved, pending, declined, unavailable) |
| `npm run e2e` | Rebuilds `conexus_e2e` from the dev corpus, builds the web app and runs Playwright on ports 8020/3020; the dev database is never written |
| `npm run e2e -- --perf --out f.json [--latency 400]` | Same isolated stack, page and API measurements (`scripts/perf.mjs`) |
| `uv run python -m eval.<data_audit\|publication\|llm_extract>` | Data audit, auto-publication replay (read-only), LLM extraction experiment (calls the configured provider) |
| `uv run python -m eval.<documents\|resolution\|search\|skills\|matching\|latency\|assistant\|recommendation\|images\|chat>` | Evaluations, see `docs/evaluation.md` |

## Deployment

`vercel.json` deploys the web app and the API as two Vercel Services in one project: `/api/*`, `/healthz` and
`/readyz` go to FastAPI (`backend/`, `conexus.main:app`), everything else to Next.js, which reaches the API through
the `CONEXUS_API_INTERNAL_URL` binding. The database is any PostgreSQL 16 with the `vector`, `pg_trgm`, `unaccent`
and `citext` extensions (for example Supabase).

**Database connections.**

| Process | Connection | Settings |
|---|---|---|
| API on Vercel (many short-lived instances) | Supabase shared pooler, transaction mode (port 6543), `?sslmode=require` | `CONEXUS_DB_POOL_SIZE=1`, `CONEXUS_DB_MAX_OVERFLOW=1`, `CONEXUS_DB_PREPARED_STATEMENTS=false` |
| Migrations (`alembic upgrade head`) | Direct connection, or session mode (port 5432) on IPv4-only networks | defaults |
| Worker | Direct or session mode | defaults |

Transaction mode does not support prepared statements, which psycopg creates after five runs of the same query;
`tests/test_jobs.py` checks that the setting turns them off. Production also needs `CONEXUS_ENV=production`,
`CONEXUS_COOKIE_SECURE=true`, `CONEXUS_PUBLIC_WEB_URL` (the stable public origin) and a fixed
`CONEXUS_TOKEN_ENCRYPTION_KEY` (generate once with
`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`; a new key makes stored
GitHub tokens unreadable). Never run `cli reprocess --reset` or fixtures against the production database
(both refuse when `CONEXUS_ENV=production`); the test harness refuses any database host other than localhost
outside CI.

**Sign in with Google (optional).** The button appears only when both `CONEXUS_GOOGLE_OAUTH_CLIENT_ID` and
`CONEXUS_GOOGLE_OAUTH_CLIENT_SECRET` are set on the API. The project owner creates the OAuth client in Google Cloud
Console (Google Auth Platform: Branding, Audience, then Clients, type "Web application"); CoNexus does not create one.
Authorised redirect URIs are `{CONEXUS_PUBLIC_WEB_URL}/api/auth/google/callback`, one per origin, for example
`http://localhost:3010/api/auth/google/callback` for development and
`https://conexus-pro.vercel.app/api/auth/google/callback` for production (the `/api/*` rewrite sends it to FastAPI on
the same origin, so the path-scoped state cookie arrives). No JavaScript origin is needed: the code is exchanged by the
server. Scopes are `openid email profile`, which Google does not treat as sensitive, so no app verification is needed
for them; an app left in "Testing" accepts only its listed test users. Set the secret as an encrypted environment
variable, never in the repository. Design and security properties: `docs/architecture.md`, "Sign in with Google".

**Worker.** A Vercel Function cannot host the always-on worker. Account emails are sent right after the response by
a FastAPI background task, and the queued `email.send` job only retries a failure. Whether the Python runtime keeps an
invocation alive for background work after the response is not documented by Vercel (its documented mechanism,
`waitUntil`, is for Node.js and Bun), so treat that path as best-effort: if it does not run, the message stays in the
outbox and is sent by the next worker or `--drain` run, so it is late, not lost. Delivery is at-least-once: a crash
after the SMTP server accepted a message and before it is marked sent leads to one duplicate. Crawling, reminders,
change notifications, GitHub analysis and poster copies need the worker. Options, cheapest first:

| Option | Cost | Freshness | Notes |
|---|---|---|---|
| Scheduled drain: `python -m conexus.worker --drain --max-seconds 540` from a scheduler | GitHub Actions: free on public repositories; Render Cron Job: from $1/month minimum | Every 15–60 min | GitHub schedules can be delayed or dropped at busy times and are disabled after 60 days without repository activity; GitHub analysis waits for the next run |
| Always-on worker (`python -m conexus.worker`, `backend/Dockerfile`) | Render background workers have no free plan | Seconds | Same image as the API; several workers can run (SKIP LOCKED, advisory-locked scheduler) |
| Vercel Cron calling an endpoint | Hobby: once a day only; Pro: per minute, but each run is bounded by the function time limit (300 s Hobby, 800 s Pro) | Daily on Hobby | Not used: a crawl-plus-processing run does not fit reliably |

`--drain` runs the scheduler once, processes due jobs until the queue is empty or the time limit passes (the job in
progress finishes), and exits. Keep the limit below the 15-minute stale-lock window.

`.github/workflows/worker.yml` is that scheduled drain, hourly, off by default: it does nothing until the repository
variable `CONEXUS_WORKER_SCHEDULE` is `on`, and then refuses to start without `CONEXUS_DATABASE_URL`,
`CONEXUS_TOKEN_ENCRYPTION_KEY` and `CONEXUS_PUBLIC_WEB_URL` (the file lists the optional secrets). It has not been
run against a production database.

## API

OpenAPI is served at `http://localhost:8010/api/docs` (`/api/openapi.json`). The browser only talks to the web
origin: Next.js proxies `/api/*` to the API, so the session cookie stays first-party. State-changing requests need
the `X-Requested-With: conexus` header and a same-origin `Origin`.

## Documentation

- [docs/architecture.md](docs/architecture.md): system design, data flow, algorithms, security and privacy, decisions
- [docs/data-sources.md](docs/data-sources.md): competitor and source research, the access policy per source, coverage
- [docs/evaluation.md](docs/evaluation.md): evaluation protocol and measured results
- [docs/delivery-report.md](docs/delivery-report.md): final delivery report (Vietnamese)
- [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md): licenses, and the logo font question for the owner
