# Architecture and technical decisions

## System overview

```
            Browser (Next.js pages, Vietnamese UI)
                 │  same origin: /api/* is proxied by Next.js, session cookie stays first-party
                 ▼
 Next.js 16 server (SSR for public pages, SWR client fetching)      ──►  FastAPI (uvicorn)
                                                                          │   auth, profiles, competitions,
                                                                          │   search, teams, composer, admin
                                                                          ▼
                                         PostgreSQL 16 + pgvector + pg_trgm + unaccent + citext
                                                                          ▲
                                     worker process (python -m conexus.worker):
                                     job queue (SELECT … FOR UPDATE SKIP LOCKED) + scheduler
                                     source.sync → document.process → competition.reindex → notify.changes,
                                     github.analyze_repo, reminders.deadlines, email.send, housekeeping
```

There is a single database and no external broker. The job queue is a Postgres table with a partial unique
index for deduplication, exponential backoff, a dead-letter state, and recovery of stale locks. At this scale
(hundreds of sources, thousands of documents) Redis or Celery would add operational weight without benefit.

| Layer | Choice | Why |
|---|---|---|
| API | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, psycopg 3 | Same language as the extraction, NLP and optimisation code; typed request models |
| DB | PostgreSQL 16 + pgvector 0.8 | Full-text, trigram, vectors, JSONB provenance and row-level locking in one engine |
| Optimisation | Google OR-Tools CP-SAT | Exact team selection with side constraints; checked against exhaustive search |
| Parsing | trafilatura, lxml, feedparser, pypdf | Robust main-text extraction for Vietnamese news/university pages and official PDFs |
| Embeddings | fastembed, `paraphrase-multilingual-MiniLM-L12-v2` (384-d, ONNX, local) | Vietnamese-capable, runs on CPU, no data sent to a third party |
| Web | Next.js 16 App Router, React 19, Tailwind 4, Radix primitives, React Flow, SWR | Server-rendered public pages, accessible primitives, graph canvas for the Skill Graph |
| Tests | pytest (isolated `conexus_test` DB), Playwright + axe-core | Real database in tests; journeys and accessibility checked in a real browser |

## Competition intelligence

**Source registry** (`backend/conexus/data/sources.yaml`). Each source records type, access method (`rss`,
`html_list`, `sitemap`, `manual`), reliability tier, a permission status with a dated note, crawl delay and update
interval. Sources that may not be crawled are kept in the registry with `prohibited` or `manual_only`, so the
decision is visible (Facebook, Devpost, Kaggle; see `docs/data-sources.md`).

**Pipeline** (`backend/conexus/ingestion/`):

1. *Discovery*: adapters read RSS, listing pages or sitemaps. Titles are pre-classified, so obvious news,
   scholarships or job posts are never fetched.
2. *Fetch* (`fetch.py`): http(s) only on ports 80/443. The resolved IP must be public, checked before and after
   connecting (SSRF). URLs with credentials are refused. robots.txt is honoured per RFC 9309, including
   Crawl-delay, with per-host politeness, plus size and content-type limits. A 403 or 429 is respected and never
   bypassed.
3. *Parse*: trafilatura main text, JSON-LD `Event`, link classification (registration and rules links). PDFs go
   through pypdf with line re-flow and letterhead-aware titles ("BỘ GIÁO DỤC…" is a letterhead, not a title).
4. *Classify* (`classify.py`): transparent cue sets matched with diacritic awareness. A page is a call only if
   it looks like a competition **and** invites participation. Results, news, audience tickets ("vé chung kết"),
   workshops, scholarships and recruitment are separated, and uncertain pages go to moderators as `unknown`.
5. *Extract* (`extract.py`): rule-based extraction of every field with an evidence sentence and a confidence.
   Dates are kept at their real precision: a date without a stated time stays date-only, and **23:59 is never
   invented**. The extractor handles `dd/mm[/yyyy]`, "ngày x tháng y", English dates, `23h59`/`16g30`/`11:59 PM`,
   ranges and year inference. Other fields: team size, fee, prize, mode (only from sentences about the rounds),
   cities, eligibility rules, organiser, categories, skills.
6. *Resolve* (`resolve.py`): candidate competitions come from series-key trigram similarity, identical
   registration URL or identical official URL. Pairs are scored on series similarity (announcement wording and
   prize clauses removed), full-title similarity, a distinct-token penalty, organiser agreement (overlap of
   distinctive words; a hard conflict for generic names), title year and edition ordinal ("lần 3" ≠ "lần 4"),
   and deadline gap. Scores of 0.78 and above merge automatically, 0.55–0.78 go to a moderator, and another
   edition becomes a new competition in the same series.
7. *Reconcile* (`reconcile.py`): every value is stored as a `FieldValue` with origin, source document, evidence,
   method and time. Authority order is moderator > organiser > official > semi-official > aggregator >
   community. Disagreement at equal authority becomes a conflict with a review item. A deadline is replaced
   only by a later date on a page that says it was extended (or by a schedule-change notice). Human-entered
   values are never overwritten automatically. Each accepted change is recorded as a `CompetitionChange` and
   notifies watchers.
8. *Publish*: a competition is published automatically only from a trusted source, with a deadline (or a
   registration URL and an event date), a strong classification, and no critical conflict. Everything else waits
   in the review queue.
9. *Monitor*: the scheduler re-syncs sources at their interval, and deadline reminders run hourly. Status (open,
   closing soon ≤ 7 days, upcoming, ended, unknown) is computed at read time in Asia/Ho_Chi_Minh, so it never
   goes stale in the database.

Only facts, short evidence quotes and links are kept from third-party pages (`text_retained=false`). A
development-only fetch cache (`CONEXUS_FETCH_CACHE_DIR`) makes evaluation reproducible without re-crawling.

## Search

`search/query.py` turns a query into structured filters shown as removable chips: mode/city ("online", "ở
TP.HCM"), institution eligibility ("cho sinh viên UEH"), "miễn phí", status, "thi cá nhân", and topic as a soft
signal. The rest becomes concept groups: synonym phrases are grouped ("khởi nghiệp" | "startup" |
"đổi mới sáng tạo"), and every group must match. `search/retrieval.py` fuses with Reciprocal Rank Fusion
(k=60):

- full-text over an unaccented `simple` tsvector (conjunctive first; the any-concept fallback must still cover
  half of the concepts)
- `pg_trgm` word similarity on titles (typos)
- pgvector cosine distance on multilingual MiniLM embeddings (< 0.55)
- a topic list from detected categories

A hit found by only one weak signal (fuzzy similarity < 0.5 or embedding distance ≥ 0.5) is dropped, so a
nonsense or out-of-scope query returns nothing instead of something random. Eligibility for a user or a team is
computed deterministically from structured rules as `eligible` / `ineligible` / `unknown`, with the reason
shown.

## Skill intelligence

- **Taxonomy** (`skills/data/taxonomy.yaml`, versioned): 167 skills in an area → sub-area → tool hierarchy, with
  Vietnamese/English aliases, related-skill weights, 21 role templates and repository signals (packages, files,
  linguist languages). The YAML loader validates it.
- **Matching text to skills**: longest-match tagging. Accented text matches Vietnamese aliases exactly ("hoàn
  toàn" never yields "toán"). Unaccented input is trusted only for multi-syllable aliases. Short aliases need
  their written case ("AI", "Go", "R"). Blocker phrases ("nhà đầu tư", "R&D") consume words without producing a
  skill.
- **Evidence**: each claim is a `SkillEvidence` row (claimed, mentioned, present in project, used by user,
  demonstrated) with source, locator and time. A profile shows the strongest evidence per skill and its sources.
  Numeric weights exist only inside the matcher and are never displayed. There is no "Python 87%".
- **GitHub** (`skills/github.py`): ownership is verified by a one-time token in the GitHub bio (OAuth without
  scopes when configured). Only repositories the user selects are analysed, statically: manifests, config files
  and import lines. User code is never run. Contribution is attributed by commit share, and a fork without own
  commits gives no evidence. Paths that look like secrets are never fetched. Students without GitHub get the same
  profile from projects and claims.
- **Skill Graph** (`frontend/src/components/skill-graph.tsx`): a layered layout (areas → skills → evidence
  sources) with progressive disclosure (24 skills at first), an ordinal evidence-strength palette validated for
  colour-vision deficiency, and a list view that is the default on phones. It avoids the "hairball" force layout.

## Matching and the Interactive Team Composer

`matching/engine.py` scores a team configuration with one objective:

```
J = 0.50·coverage + 0.25·role_fit + 0.15·reciprocity + 0.10·availability·min(1, fit/0.5) − 0.05·unknown_share
```

- `coverage` is the importance-weighted best credit per required skill across members and picks. Credit is
  evidence weight × taxonomy relation: same skill 1.0, a child skill covering its parent 0.85, a parent covering
  a child 0.4, related 0.8·w.
- `reciprocity` is the harmonic mean of the team's need for the person (role fit) and the person's stated
  preference (desired role, goals, work mode).
- Availability overlap counts only in proportion to fit, so free time never outweighs skills.
- Picks below `MIN_FIT = 0.15` are not proposed.

Solvers: CP-SAT (production; linearised max-coverage with role capacities, include/exclude, and no-good cuts for
alternatives), greedy (fallback and baseline), and exhaustive (verification). `explain()` returns per-skill
coverage before/after, who covers what with which evidence, and the trade-offs. Weights can be adjusted with
sliders, and the API recomputes deterministically. Hard filters (blocked users, other active team, visibility,
eligibility "ineligible") run before scoring.

Team lifecycle (`services/teams.py`): capacity and "one active team per competition" are enforced by partial
unique indexes. `respond()` locks the team row first and then the application, so concurrent acceptances
serialise without deadlocks; the concurrency test runs 4 simultaneous acceptances for 1 seat. The flows are
invitations, join requests, withdraw, leave, removal, ownership transfer and role assignment.

## Security and privacy

- **Auth**: argon2id passwords. Opaque session cookies are stored as SHA-256 in the database, `HttpOnly`,
  `SameSite=Lax`, and `Secure` behind HTTPS. Email verification, password reset, and student verification by
  institution email domain.
- **CSRF**: state-changing requests need `X-Requested-With: conexus` and a same-origin `Origin`. The API exposes
  no CORS.
- **IDOR**: every object is loaded through access checks (team membership, profile visibility, ownership).
  Tests cover cross-user access.
- **XSS**: React escaping, no `dangerouslySetInnerHTML` for user or crawled content, and security headers
  (`nosniff`, `DENY` framing, referrer and permissions policies).
- **SSRF**: public-IP checks before and after connecting, and port and scheme limits for every server-side
  fetch, including user-submitted URLs.
- **Rate limits**: fixed windows in the database on register/login (per IP and per email), password reset,
  submissions, GitHub actions, invitations, join requests, reports and exports.
- **Secrets**: GitHub tokens are encrypted with Fernet (`CONEXUS_TOKEN_ENCRYPTION_KEY`). No secret is
  committed, and `.env*` files are ignored.
- **Prompt injection**: no language model is in the pipeline. Crawled pages, PDFs, READMEs and CVs are treated
  as data and only parsed by rules. The optional `llm` extra is declared but not wired in. Adding it would need
  evidence-grounded validation (every extracted value must appear in the source text), and no secrets or whole
  repositories may be sent.
- **Privacy** (designed with Vietnam's Personal Data Protection Law 91/2025/QH15 in mind; this is **not** a claim
  of legal compliance):
  - data minimisation
  - profile and contact visibility controls
  - pool visibility per competition is opt-in
  - blocks and reports
  - JSON export of personal data
  - account deletion that cascades personal rows; the audit trail keeps only the random account id
  - no public profiles built from scraped GitHub or social media
  - an audit log for admin and organiser actions

## Decisions and rejected alternatives

| Decision | Alternative rejected | Reason |
|---|---|---|
| Rule-based classification and extraction with evidence | LLM extraction as default | Auditable, free to run, no data leaves the server. Measured accuracy is adequate (`docs/evaluation.md`); an LLM can be added later behind grounding checks |
| Postgres queue | Celery + Redis | One fewer service; SKIP LOCKED is enough at this volume |
| Hybrid lexical + trigram + dense with RRF | Dense-only semantic search | Dense alone scored nDCG@10 0.28 on the judged set; lexical carries Vietnamese queries |
| CP-SAT with exhaustive verification | Pure greedy / similarity ranking | Similarity ranking ignores complementarity (15–27 % lower objective on the benchmark); CP-SAT was optimal on every instance where the optimum is computable |
| Evidence strength labels | Proficiency percentages | Repository bytes or keyword counts do not measure proficiency |
| Facts + links, no full-text republishing | Mirror source pages | robots.txt allowing access is not a licence to republish |
| Community / organiser submission for Facebook | Facebook scraping | Automated collection needs Meta's written permission |
| Custom taxonomy | ESCO | Too generic for student competitions and no Vietnamese labels |

The product was renamed from SkillBridge to CoNexus during the work. Identifiers, environment variables, package
names and UI use `conexus` / `CONEXUS_` throughout.
