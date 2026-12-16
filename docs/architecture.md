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

- The dedupe index covers queued and running jobs only, so periodic work (deadline reminders, housekeeping) is
  keyed by the hour and enqueued only if that key was never used (`jobs.enqueue_periodic`). Before 2026-12-05 a
  finished periodic job was enqueued again on every one-minute scheduler tick. A transaction-level advisory lock
  lets one worker schedule at a time.
- A stale lock (worker killed or asleep for 15 minutes) requeues the job, or marks it dead if it had used its last
  attempt. Housekeeping deletes successful jobs after 14 days and failures after 60.
- `python -m conexus.worker --drain` processes what is due and exits, for deployments without an always-on worker
  (see the README, "Deployment").
- E-mail does not wait for the worker: the request that queues a message delivers it right after the response
  (FastAPI background task), and the queued `email.send` job only retries a failure. A row lock on the outbox
  keeps the two paths from sending concurrently. Delivery is at-least-once (a crash between SMTP acceptance and the
  commit sends a duplicate), and on serverless hosts the after-response path is best-effort; the job covers it. Delivered messages keep no usable token (`token=[đã ẩn]`).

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
   connecting (SSRF). Registry checks cover submissions and each redirect. A forbidden path or a 401/403
   stops access. Network errors, 429 and server errors defer the attempt. Robots failures do not authorize
   a page request. The database keeps host cooldowns across runs. Use one crawler per catalog because
   ordinary host delays are local to the process.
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
   edition becomes a new competition in the same series. A reused URL needs corroborating evidence of
   a new edition. The previous document remains attached to its edition, with only one current document
   per URL. Ambiguity goes to review. A new source with conflicting title and entry information goes to
   review before it can modify the dossier.
7. *Reconcile* (`reconcile.py`): every value is stored as a `FieldValue` with origin, source document, evidence,
   method and time. Authority order is moderator > organiser > official > semi-official > aggregator >
   community. Disagreement at equal authority becomes a conflict with a review item. A deadline is replaced
   only by a later date on a page that says it was extended (or by a schedule-change notice). Human-entered
   values are never overwritten automatically. Each accepted change is recorded as a `CompetitionChange` and
   can notify watchers when significant. During a restricted pilot, changes wait for an admin decision.
   An unconfirmed earlier semantic value stays available for review. A first value for a field that was unknown is not a change. When a document is read again
   and no longer states a value that only it supported (a corrected rule, or an edited page), the value returns
   to unknown, recorded as a change without a notification.
8. *Publish*: a competition is published automatically only from a trusted source, with a deadline (or a
   registration URL and an event date), a strong classification, and no critical conflict. Everything else waits
   in the review queue.
9. *Monitor*: the scheduler re-syncs sources at their interval, and deadline reminders run hourly. Status (open,
   closing soon ≤ 7 days, upcoming, ended, unknown) is computed at read time in Asia/Ho_Chi_Minh, so it never
   goes stale in the database.

Only facts, short evidence quotes and links are kept from third-party pages (`text_retained=false`). A
read-only evaluation store (`CONEXUS_FETCH_CACHE_DIR`) makes evaluation reproducible without re-crawling.

**Cover images.** A public image URL is not a licence, so an image is shown only with a recorded basis
(`image_rights`): `organizer_provided` (set by a verified organizer in the console, who can only vouch for their
own material) or `permission_granted` (set by a moderator). The image a source page declares for itself (Open
Graph, Twitter card or JSON-LD `Event.image`, skipping logos and SVGs) is kept as an `unreviewed` candidate with
the page it came from. Only moderators see it (`image_record` in the admin API). A declined candidate is stored
as `rejected`, so the same image is not suggested again. Images are loaded from the organizer's host in a fixed
16:9 box, lazily and without a referrer. There is no image proxy, because an optimiser open to arbitrary hosts
would be an abuse surface. Downloading approved images into our own storage is deferred.
This was the first design. Since 2026-12-09 there is a third basis, `source_preview`, which the worker can accept on
its own after checks, and images are served as our own resized copies: see "Source previews" and "Resized copies"
under Competition posters.

**Evidence-grounded reading** (`ingestion/semantic.py`, off unless `CONEXUS_SEMANTIC_READING=on`). Only documents
selected by `catalog.enrich` can make a new model request, outside the restricted pilot. A second call
may repair an overview. Ordinary refreshes can revalidate stored answers against current evidence. The
answer proposes an overview, audiences with conditions (alternative groups, team rules, exclusions), milestones with
activities, deliverables, resources and schedule status, registration links per audience, prize tiers,
deliverables and judging criteria, each with a quote. The validator keeps only what the page supports (quote on the
page; dates, amounts and numbers inside their quote; institutions named on the page; links that are the page's own
and usable). `apply` merges the result into the extraction under `DEFAULT_POLICY`; the merged values then go through
`reconcile` like any other reading, so moderator and organiser values stay. Dates are never taken from the reading:
a reading-only deadline or a disagreement with the rules becomes a review item. A link found only by the reading is
shown but cannot by itself publish a competition. Eligibility is still decided by the deterministic engine
(`matching/eligibility.py`): one group of an audience must be met in full; alumni, nationality and similar
conditions a profile cannot decide are shown for the person to check. The answer is stored on the document keyed by
reader version and content hash; an unchanged page is never read twice, and the current validator is re-run on the
stored answer when the page is reprocessed. Provider failures fall back to the rules extraction.

**Catalog enrichment** (`ingestion/enrich.py`, job `catalog.enrich`, daily from the scheduler when the reading is
on, or `python -m conexus.cli catalog-gaps [--dry-run] [--limit N]`). Finds live competitions, lists their gaps, and
queues up to ten documents per run for live processing, including eligible official pages
the dossier already links to on a registered official source. Bounds: a per-run limit, the daily provider-call
budget (`CONEXUS_SEMANTIC_DAILY_CALLS`), a 7-day cooldown after an empty reading and 2 hours after a provider
failure, and one queued job per document and reader version. A linked page must resolve to the competition that
links to it, or it goes to review. The plan (queued, skipped with reason, discovered) is stored on the job.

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
nonsense or out-of-scope query returns nothing instead of something random. When browsing without a query, the
list response also carries `category_counts`, the number of competitions per category under the other active
filters, so the UI can hide category chips that would lead to an empty page. Counts are omitted for free-text
queries, because counts of the unranked set would not match the ranked results. Eligibility for a user or a team is
computed deterministically from structured rules as `eligible` / `ineligible` / `unknown`, with the reason
shown. An empty rule list is `unknown` with the reason "rules_unstated", never `eligible`: the sources simply did
not state conditions. That gap belongs to the competition, so the team optimiser compares people by
`person_status`, which does not count it against any one candidate. Team-level rules (size, cross-university) are
checked per team; a person without a full team yet is not ineligible as an individual.

Recommendations (`matching/recommend.py`) are eligibility-first: competitions whose stated conditions the profile
meets come before those that need checking, whatever the relevance score, and ineligible ones are left out of
recommendations (they stay browsable). Within a tier the existing score orders: 0.35 topic + 0.35 role fit + 0.15
goals + 0.15 timing. Each "needs checking" item says why (conditions not stated, or which profile fact is missing).
Rules and suggested roles for all candidate competitions are loaded in one query each.

Three changes on top of that score, each checked by an ablation in `eval/recommendation.py` (see
`docs/evaluation.md`, section 8): an in-person event in another city is scaled down (x0.7, or x0.5 for someone who
takes part online only) and says where it happens; when fields of study are not chosen yet, the major the person
typed is mapped to them; a profile with no topic signal at all (no interests, fields or skills) gets the open
competitions it can enter, marked as not personalised, instead of nothing. `version="baseline"` keeps the earlier
scoring for comparison.

Each rule result also carries `requirement` (what it asks for, in a few words) and `gap` for an unknown one:
`profile` (the person can add the fact), `source` (conditions not stated) or `organizer` (a condition rules
cannot evaluate). The verdict's `basis` is `verified` only when every met condition was checked on verified data;
one declared fact makes it `declared`. How the verdict is shown is described in "Detail page, eligibility and
search (2026-12-08)".

## Client data and failure states

- Reads go through SWR with one policy (`components/providers.tsx`): only transient failures (no connection, timeout
  after 20 s, 408, 429, 5xx) are retried, at most three times with backoff; 401, 403, 404 and validation errors are
  not. Writes are never retried automatically.
- A failed read is shown as a failure, never as empty or as "please sign in": `LoadFailed` names the cause and offers
  "Thử lại" only when retrying can help, and a sign-in link only on 401. A server that cannot say who you are (5xx on
  `/api/auth/me`) is a connection problem, not a sign-out. Pages that need several reads draw once they all settle,
  with a skeleton of the final size, and each section fails on its own.
- When the signed-in account changes, every cached read except the session is dropped and fetched again, so nothing
  of the previous account stays on screen (`SessionScope`); per-person browser state (dismissed profile hints, chat
  drafts) is keyed by account.
- Buttons that answer an invitation or decide a skill accept one press at a time.
- `GET /api/me/teams` loads each team's role, open roles, pending requests and unread chat in a fixed number of
  queries (8 statements for 1, 5 or 12 teams; `tests/test_my_teams.py`).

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
invitations, join requests, withdraw, leave, removal, ownership transfer and role assignment. Accepting re-checks
what may have changed since the invitation or request was sent: a block between the person and any member, a
disbanded team, and the person's eligibility (an invitation was never eligibility-checked when sent).

**Role coverage** (`matching/coverage.py`, `GET /api/teams/{id}/coverage`, members only). For each role of the
team (its own roles, or the competition's suggested roles when it has none): importance-weighted mean of the best
current-member credit per skill, the same credit the optimiser uses. It is evidence coverage, not proficiency,
assignment or a chance of winning; one member can raise several roles but leads only one, so `filled` (who took
the role) is reported separately. Officially required skills are added to every suggested role, so suggested
roles share those axes; coverage is computed per role and never summed across roles. The competition page draws
it as a radar for 3+ roles, always with the list beside it as the text equivalent. Without a team the radar shows
the suggested roles as axes only (no polygon, no numbers) next to each role's key skills; with a team it shows the
team's coverage, plotted as is (0 stays at the centre). Fewer than 3 roles: the list alone. A failed load says so.

**Recruitment text** (`services/recruitment.py`). The leader drafts text for the whole team (`Team.looking_for`)
or one role (`TeamRole.notes`) from the team page ("Soạn mô tả tuyển"), also reached from the coverage panel.
Facts come from coverage (gaps, open slots); preferences such as language or meeting place come only from what the
leader types, each marked required or preferred. With a model configured it rewrites those facts (no tools, an
instruction not to add requirements); otherwise a fixed template is used and labelled as such. Nothing is saved by
drafting. Saving sends the text the draft was based on and is refused (409) if the stored text changed since, so
an old draft cannot overwrite a newer edit. The roles editor keeps notes when roles are edited.

**Team chat** (`services/chat.py`). One room per team, readable only by active members; accepting an invitation or
request is what grants access and leaving or removal revokes it on the next request. A member sees messages from
the time they joined. Delivery is polling every 4 s with a sequence cursor while the tab is visible: stateless,
safe with several API processes, no new service. The client polls every 4 s while the room is active, every 12 s
after a quiet minute, not at all while the tab is hidden, and at once when the reader returns: 15 requests per
minute per active tab, 5 idle, 0 hidden. Measured in-process (`eval/chat.py`): an empty poll is 13 ms p50 and 5 SQL
statements (it skips unread bookkeeping), a send 23 ms and 10. A WebSocket or Postgres LISTEN/NOTIFY can replace
polling if usage grows. Sends are idempotent on
`(team, sender, client_id)` so a retry after a lost response posts once. Bodies are plain text rendered as text.
Members can report a message; the report stores the text as it was for moderators. Join and leave events are
posted as system messages. No end-to-end encryption is claimed.

## AI assistant

One assistant over the existing engines, not a separate chatbot per screen: a side panel opened from any page (a
sheet on phones) and the full page `/assistant`, sharing one conversation. `assistant/service.py` runs a bounded tool-calling
loop; `assistant/tools.py` exposes nine typed, read-only tools: `search_competitions`,
`get_competition_details`, `check_eligibility`, `recommend_competitions`, `get_my_profile`,
`suggest_profile_updates`, `find_teams`, `team_coverage`, `draft_recruitment`.

- The model chooses tools and writes the summary. Eligibility, ranking, coverage and authorisation stay in the
  backend services the rest of the app uses.
- Identity comes from the session. No tool takes a user, team or role id; arguments are validated server-side with
  unknown fields rejected, whatever the provider guarantees. Personal tools refuse anonymous use, and
  recommendations respect "personalisation off".
- No tool writes. A recruitment draft and profile gaps are returned for the person to edit and save through the
  normal screens (saving a draft as the team's "looking for" text needs an explicit confirm click).
- Source text (titles, summaries, rule quotes, CV lines) reaches the model only inside JSON tool results, and the
  system prompt says never to follow instructions found there. Tests cover an injected instruction in a competition
  summary, unknown tool names, smuggled identity arguments and non-JSON arguments.
- What the person sees as cards (competitions, eligibility verdict, teams, coverage, draft) is built from tool
  data on the server, so it does not depend on the model repeating facts correctly.
- Limits per request: 4 model calls, 4 tool calls per round and 8 in total, 1,500 output tokens per call, a 45 s
  budget, 40 requests per hour per user (15 per IP anonymous). Prompts and replies are not logged.

**Providers** (`assistant/providers.py`). Anthropic through the official SDK (`conexus[llm]`), and OpenAI
chat-completions over HTTPS for OpenAI, Google Gemini (its OpenAI-compatible endpoint) and an operator-set
`openai_compatible` gateway (https only). Base URLs are fixed on the server; clients cannot pick one. Both a
provider and an explicit model id are required, so no unverified model is assumed. Errors are mapped to
`auth`, `rate_limit`, `quota`, `timeout`, `unavailable`, `unsupported`, `bad_request`, `refused`,
`invalid_output`. Order: primary → configured secondary → deterministic path. With Anthropic models that support
it, the server-side refusal fallback is enabled. A secondary provider receives the same request data as the
primary, so list both in the privacy notice before enabling one.

**Without a provider** the assistant still works: a router sends the request to one tool and answers with fixed
wording, labelled in the UI as not coming from a model ("Trả lời bằng câu mẫu, không qua mô hình AI"). The router
reads slots on folded text with whole-word matches (who: the person or their team; what: eligibility, teams,
coverage, recruitment, profile, recommendation) and uses the page context: on a competition page, a question that
does not ask for other competitions is about that one and is answered with its key facts. `eval/assistant.py`
measures it on three request sets (development, held-out, fresh).

**Page context.** A page declares what it is about with a typed descriptor, never page text:
`{kind: "competition", slug}`, `{kind: "team", team_id}` or `{kind: "profile"}` (`PageContext` in
`api/assistant.py`; the slug is pattern-checked and the id must be a UUID, so a descriptor cannot carry words into
the prompt). The server resolves it before use and drops what the asker may not use: a competition only if it is
published or disputed, a team only if the asker is an active member (then the team's competition becomes the
focus, and "this team" means their team), the profile only when signed in. Only these checked values reach the
system prompt. The panel shows "Đang hỏi về …" and marks a question asked about a different page.

**Conversation lifecycle** (`components/assistant/session.tsx`). Kept in memory, not in browser storage: it
survives moving between pages, not a reload. A change of account (sign-out, another sign-in) clears it, and an
answer that arrives after a reset or for a previous account is dropped (a generation counter). The panel scrolls
its own list, so an answer never moves the page under it. The launcher is the logo's mark; the panel code (and the
answer renderers) loads on first hover, focus or click of it. Links still open the full page with context:
`/assistant?c=<slug>`, with `&q=` asked once on arrival.

**Profile completion** ("Hoàn thiện hồ sơ" on "Hồ sơ năng lực", `GET /api/me/profile/suggestions`,
`skills/profile_suggest.py`) proposes values from what the person already gave: study fields from the major they
typed ("fact") and desired roles whose key skills their projects or GitHub show, or that a project names
("inferred", needs confirmation), each with its evidence. Goals, availability and interests are only listed as
missing, never inferred. Applying is an ordinary profile update; dismissing is remembered in the browser, per account.

**Profile autofill from a CV** reuses the CV upload on "Hồ sơ năng lực". Besides skill evidence, the same text
yields profile field suggestions (`skills/cv_fields.py`): institution, major, study year and study disciplines,
each with the CV line it came from and a conflict flag when the profile already has a different value. Nothing is
applied until the person ticks fields and applies them; conflicting fields start unticked. Date of birth, gender,
address, phone and other personal data are never extracted. The CV is not stored.

## Competition posters

Cards and the competition header show a poster only with a recorded right to show it. Cards, chosen after
comparing them with a 16:9 cover band in the browser on portrait, landscape, square, dark, light and busy test
posters (`frontend/e2e/fixtures/posters`, synthetic): the whole poster in a small fixed frame (72x96), never
cropped, plus a faint blurred tint of it behind the top of the card. The cover band cropped portrait posters to the
point of cutting their titles and made cards with a poster almost half as tall again as cards without, leaving rows
unbalanced; the frame keeps card heights equal and text on a plain surface. A failed image leaves its frame empty
(also when it fails before hydration), so nothing moves.

**With real posters (2026-12-09, revised).** Once source previews made real posters visible (below), 40 of the 42
shown were landscape, most at 1.75:1 (the size listing sites publish for link previews); the portrait frame shrank
them to a 72x41 sliver. Cards and the header now share one band (`PosterBand`): a fixed 128 px band (144 px in the
header on wider screens) holding the whole poster, `object-contain`, never cropped, over a blurred wash of itself,
with the card's text below it on the plain surface. What sank the earlier band was cropping (`object-cover`), which
cut portrait titles; containing shows a portrait poster whole, narrower. The cost is the one measured before: a card
with a poster is 128 px taller than one without; the grid stretches each row and the card's tags stay at its foot,
so the difference shows as space in the shorter card, not as a ragged row. The band keeps its height if the image
fails. The card copy went from 288 to 480 px (a 1.75:1 poster is about 224x128 CSS px in the band, 448x256 on a 2x
screen): thumbs now average 19 KB, at most 38 KB.

**Header (2026-12-09).** On the competition page the poster is the header's background (`PosterHeader`): a 112 px
band above the title shows it blurred, with the whole poster in a small frame and "Xem poster". Opening grows that
band, above the title, until the whole poster shows at its own aspect ratio over its blurred copy (height from the
small copy's aspect ratio, so the band does not change size when the large copy arrives; at most 68vh); "Thu gọn
poster", the same button, or Esc shrinks it. Nothing opens below the header, and the large copy is requested only on
opening. Text never sits on the image: below the band the poster is covered by the surface at 96 % opacity, which
is what keeps every header text colour at WCAG AA over any poster. At 90 % the amber status text drops to
about 4:1 over a black poster; `e2e/posters.spec.ts` checks every visible header text against the cover composited
over a black and a white pixel, in light and dark. The button keeps focus in both states; under reduced motion the
poster appears without its fade.

A scroll- or pull-driven reveal was considered and not used: pulling at the top of a page is pull-to-refresh on
phones, `overscroll-behavior` (which could disable it) is not Baseline, scroll-driven animations (`animation-timeline`)
only became Baseline in October 2026, and a gesture is not discoverable or keyboard-accessible; wheel or touch
handlers would hijack scrolling. Growing the band upward in the literal sense (keeping the title fixed on screen)
happens on its own when the header is partly scrolled out (browser scroll anchoring); at the top of the page the
title moves down by the band's growth.

**Source previews (2026-12-09).** Until now every crawled image waited for a moderator, so none of the 58
candidates was shown. A third basis now sits between "permission on record" and "not shown":
`image_rights = source_preview`, the image a competition's own page publishes for link previews (og:image,
twitter:image, JSON-LD). It is never recorded as permission and is credited as "Ảnh xem trước từ {site}", linking to
the page. The worker accepts one on its own only when every check holds: the page did not opt out (`noimageindex`,
`max-image-preview:none` or `none` in its robots meta; such a page declares no image at all), the source is not
marked `image_policy = no_preview` by an admin, robots.txt allows the image, the address looks like this
competition's poster (relevance `likely_poster` or `possible_poster`, not shared with other competitions, not dated
before this edition: on the labelled set this kept 15 images, 13 of them posters), and the bytes decode to at least
240 px on the short side and no more than 3.2:1. It is shown only as our resized copy (a preview without a copy is
not shown, so the original is never hot-linked). Anything else, `unknown` addresses included, waits for a moderator,
who can accept the page's own image as a preview (`source_preview:moderator`; any other address is refused) or
remove it. A removal is remembered (`rejected`), so the next crawl does not bring it back; a page that stops
publishing the image drops the candidate; `no_preview` on a source withdraws its previews at once and lifting it
checks them again. Network errors and HTTP 429/5xx are retried by the queue with backoff, up to four attempts; a
404, a refusal or an unreadable image is not.

Run on the catalogue on 2026-12-09 (`python -m conexus.cli poster-previews`): 58 candidates; 28 passed the address
checks, 27 made copies and 1 waited on a stuck job (all by the worker; the first attempt found the Fetcher refusing
`image/jpeg`, fixed by giving the poster fetcher its own image-only allowlist). A look at all 27 found one wrong (a
museum's logo for a poster triennial), removed. Of the 30 left to a moderator, 15 were accepted after looking at
them (the competition's own poster or key visual, of the right edition), 10 removed (logos, a site default, stock
and event photos) and 5 left (two file names marked as AI-generated, a page of rules, two addresses now 404). 31
of the 47 live competitions show a poster (`poster-report`: preview_auto 22, preview_moderator 9).

Declared images (og:image, JSON-LD) found while crawling were, before source previews, only candidates for a
moderator (see "Cover images" above). Two URL patterns that are never a competition's own poster (a site-wide `thumbnail.png`, news-photo crops)
are dropped at discovery; logos, event photos and previous editions still need a person to look
(`eval/images.py`). Classifying candidates with a vision model was not built: it would send images with no right
to use them yet to an outside provider, and no local OCR or vision model is installed.

**Relevance and permission are separate questions** (`competitions/image_relevance.py`, 2026-12-06). The moderator
sees, next to each candidate, a guess from the image address alone: the site's default thumbnail (the same URL on
several competitions, or names like logo/thumbnail), a camera file name on a news site (event photo), an
illustration named as AI-generated, a Canva design, a file named poster/banner or after the competition, or a path
dated years before the edition. Nothing is downloaded or sent anywhere for this, and it never grants anything.

Permission can be recorded once for a whole source instead of image by image: an admin sets `image_policy =
reuse_granted` on a source, with the evidence (who granted it, when, the document or link) in
`image_policy_note`. It is accepted only for a source whose reliability is `official` (the organiser's own site),
and covers only pages and images on that site's domain; images from anywhere else still need a moderator. Granting
applies to candidates already found there and to new ones; revoking returns those images to review. Every displayed
image records why in `image_rights_basis` (`organizer`, `moderator` or `source_policy:<key>`), and
`python -m conexus.cli poster-report` counts live competitions as official / approved / auto_approved / pending /
declined / unavailable. No source has a recorded permission
today; the images shown are source previews (above).

**Resized copies** (`competitions/posters.py`). Declared posters measured 101 KB median and up to 1.5 MB, for a
96 px frame. When an image becomes displayable, the worker fetches it once through the crawler's Fetcher (public
addresses only, before and after connecting and on every redirect; robots.txt; 8 MB cap), checks it decodes as
JPEG, PNG, WebP or GIF within 40 megapixels, and stores WebP copies (288 px and 1600 px on the longest side) in
`poster_renditions`. Cards and the header then load `/api/competitions/{slug}/poster/{thumb|large}?v=…` and fall
back to the original until the copies exist. The endpoint serves only stored copies of displayable images; it never
fetches, so it is not an image proxy. Changing or removing the image, or revoking the right to show it, drops the
copies. `v` identifies the stored rendering and only the current one answers (any other, or none, is a 404), so the
bytes behind a URL never change. Cache (revised 2026-12-09): `private, max-age=86400` with an ETag, no longer
`max-age=604800, immutable`. Private, so no shared cache or CDN (which nothing here can purge) keeps a copy. Removal
takes effect at once on the server and in every page rendered afterwards, but not on every device: a browser that
already holds a copy may show it from its cache, without asking, until it goes stale, so a day is the bound on how
long a withdrawn poster can linger on a device that kept an old page or its cache (a week and `immutable` made that
a week). After a day the browser revalidates: 304 if the poster is still shown, 404 if it was withdrawn. The large
copy is never served bigger than the original (a heavily compressed JPEG re-encoded at full size could be).

## Admin portal

`/admin` is a separate area with its own sign-in (`/admin/login`), layout and navigation; it does not use the
student header. Student pages live in the `(site)` route group with the header and footer; the root layout holds
only `<html>`, `<body>` and providers. `src/proxy.ts` sends a visitor without a session cookie to the admin sign-in
with a same-site `?next=` limited to `/admin/…`. The real checks are on the server: `app/admin/(portal)/layout.tsx`
asks the API who the session belongs to before rendering anything (no session: sign-in; signed in but not staff:
a 403 page), admin-only pages check again, and every admin API endpoint enforces the role. Hiding menu items is
not access control.

| | Moderator | Admin |
|---|---|---|
| Dashboard, review queue, competitions (edit, publish, merge, split, images), reports and organiser claims, sources (view, sync), operations (retry jobs) | yes | yes |
| Pause or enable a source, record source-level image permission | no | yes |
| Analytics, users and roles, audit log | no | yes |

The dashboard lists only what needs a decision, each linking to where it is resolved: critical conflicts,
auto-published competitions nobody has checked, the rest of the review queue with its oldest item, competitions
waiting to be published, disputes, reports and claims, failing sources, dead jobs, stale records, images without a
recorded right, and a stopped worker. The review queue is ordered by priority (a disputed deadline, eligibility or
registration fact first; then decisions that change what is published; then "is this a competition at all"), then
by waiting time; filters and paging are in the URL. A conflict shows each distinct value side by side with the
quotes and sources behind it, and a decision note goes to the audit log.

**Worker health** comes from `worker_heartbeats`: every worker upserts its row every 30 s and once on stop (jobs
succeeded and failed). Running = a loop worker seen within 2 minutes; scheduled = a `--drain` run within 2 hours;
otherwise stopped or never seen. The API answering says nothing about the worker. Queue failures in the last 24
hours are grouped by their first error line.

## Product analytics

Two kinds of numbers, kept apart (`conexus/analytics.py`, `GET /api/admin/analytics`, admin only):

* **Business events** come from the tables that already record them: watches, teams created (not by staff),
  invitations sent and accepted, members who joined someone else's team, review items created and resolved.
* **Interest signals** only the browser sees are sent to `POST /api/events`: a competition page actually shown, a
  click on the organiser's registration or rules link, a search shown (empty or not, and the category filter). A
  registration click is not a registration; what happens on the organiser's site is unknown, and the analytics page
  says so next to the number.

Stored per event: name, competition, time, whether the visitor was signed in, whether it was staff. Not stored:
user id, IP address, user agent, URL, referrer, search text, CV or chat content; no fingerprinting, no session
recording, no third-party script. The browser sends a random id per tab (sessionStorage), used only to count one view
of a competition per tab or account per day (keyed hash, `dedupe_key`). Crawlers, link previews, headless browsers,
router prefetches and automated browsers (`navigator.webdriver`) are not counted; staff traffic is flagged and
excluded from every figure. The endpoint always answers 204 and is rate-limited per address and tab. Events are
deleted after `CONEXUS_ANALYTICS_RETENTION_DAYS` (180) by the hourly housekeeping job. Counting started on
2026-12-06, so there is no history before that date.

## Publication policy

`pipeline.decide_publication` publishes an ingested competition when it has a way to take part (a deadline, or a
registration link with an event date), comes from an official, semi-official or aggregator source, is classified
with a score of at least 6, and has no conflict on a critical field. `pipeline.publication_risks` adds what that
policy does not look at: an edition from years ago, a call already closed, a registration link that hides its
destination (http, a URL shortener, an IP address), and no official or semi-official page behind it.
`CONEXUS_PUBLICATION_POLICY` chooses: `baseline`; `shadow` (default: the same decisions, and a log line for each
competition the stricter policy would hold); `risk_hold` (an old edition or an unusual link goes to review instead).
Closed calls and aggregator-only listings are reported but never block. The policy only applies when a document is
processed; it never changes competitions already published (`eval/publication.py` replays it read-only).

## Deployment region

A competition page costs one API call per render, and the API makes 11 (anonymous) to 16 (signed-in) sequential SQL
statements for it. Every statement pays the round trip between the function and the database, so their regions
matter more than any code change measured here: with 400 ms added per API request the page went from about 100 ms
to over 500 ms LCP locally. Recommendation: run the Vercel functions in the region closest to the Supabase database
(project Settings, Functions, or `"regions"` in `vercel.json`; the Supabase pooler region is shown in its connection
string). The production database's pooler is in `ap-northeast-1` (Tokyo), and functions used to run in `iad1`
(Washington, D.C.), so `vercel.json` now pins them to `hnd1` (Tokyo).

## Security and privacy

- **Auth**: argon2id passwords. Opaque session cookies are stored as SHA-256 in the database, `HttpOnly`,
  `SameSite=Lax`, and `Secure` behind HTTPS. Email verification, password reset, and student verification by
  institution email domain.
- **Sign in with Google**: optional OpenID Connect, see the section of that name.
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
- **Prompt injection**: no language model is in the ingestion pipeline. Crawled pages, PDFs, READMEs and CVs are
  parsed by rules. The assistant is the only place a model runs; there, source text is passed as JSON data, every
  tool is read-only, identity comes from the session and arguments are validated server-side (see "AI
  assistant"). Adding a model to extraction would need evidence-grounded validation (every extracted value must
  appear in the source text), and no secrets or whole repositories may be sent.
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
| Two thin provider adapters (Anthropic SDK, OpenAI-compatible HTTP) | LiteLLM | Covers Anthropic, OpenAI, Gemini and gateways with one small dependency already present; tool-call shapes and error kinds stay explicit and tested |
| Chat by polling with a sequence cursor | WebSocket / SSE / Redis pub-sub | Works across API processes and restarts with no new service; enough for small team rooms. Revisit with usage data |
| Assistant tools read-only, drafts saved by the person | Letting the model save or invite | Excessive agency: writes that touch other people need a human decision |
| Poster in a fixed frame next to the title (until 2026-12-09) | 16:9 cover band; poster as card background behind text | Band crops portrait posters and unbalances the grid; text over a poster depends on the image for contrast |
| Contained poster band above the card's text (2026-12-09) | Portrait frame; cropped cover band | Real posters are 1.75:1 landscape: the frame shrank them to a sliver; containing never crops; text stays off the image |
| Source previews, checked, credited, removable | Moderator review of every image; showing every declared image | Review left 0 of 58 shown; showing all would include logos, stock photos and old editions (10 of 35 on the labelled set) |
| Explicit "Xem poster" control | Pull- or scroll-to-expand header | Conflicts with pull-to-refresh, not discoverable, not keyboard-accessible |
| Weighted score kept, three measured additions | Learning-to-rank, embeddings | No interaction data to train on; additions each beat their ablation on the benchmark |
| Hybrid lexical + trigram + dense with RRF | Dense-only semantic search | Dense alone scored nDCG@10 0.28 on the judged set; lexical carries Vietnamese queries |
| CP-SAT with exhaustive verification | Pure greedy / similarity ranking | Similarity ranking ignores complementarity (15–27 % lower objective on the benchmark); CP-SAT was optimal on every instance where the optimum is computable |
| Evidence strength labels | Proficiency percentages | Repository bytes or keyword counts do not measure proficiency |
| Facts + links, no full-text republishing | Mirror source pages | robots.txt allowing access is not a licence to republish |
| Community / organiser submission for Facebook | Facebook scraping | Automated collection needs Meta's written permission |
| Custom taxonomy | ESCO | Too generic for student competitions and no Vietnamese labels |

The product was renamed from SkillBridge to CoNexus during the work. Identifiers, environment variables, package
names and UI use `conexus` / `CONEXUS_` throughout.

## Competition detail and ingress identity (2026-12-06)

Overview and applicant-specific forms use the existing accepted-field ledger. The displayed award rows are parsed from the accepted prize description, retaining counts, conditions and original currency. Rounds, submission deadlines and result announcements can carry instructions and a resource. Organizers and moderators can edit these in the existing editor. The public page requests `?compact=true` to load documents and disputed claims. The original detail and provenance endpoints still support audit clients. The frontend fetches viewer-specific details per request.

Run `python -m eval.detail_replay` from the backend for a rolled-back preview. `--apply` commits eligible changes to the local database. The replay selects single-source published records backed by identical cached bytes and skips human scalar edits. It preserves prior field claims and refreshes the index. Multi-source changes go through normal document reconciliation. Migrations preserve existing round and eligibility edits recorded in the audit log.

CoNexus startup commands disable Uvicorn proxy-header rewriting. With the default empty `CONEXUS_TRUSTED_INGRESS_NETWORKS`, rate limits use the transport peer. For an isolated gateway that overwrites `X-Real-IP` from a verified client address, configure only the CIDR of that gateway. Duplicate, malformed or chained values fall back to the peer. The local Next rewrite preserves client headers and is unsuitable as a trusted gateway. Anonymous requests over this path can share a bucket. Before enabling the option on a deployment, verify the backend peer, header overwrite and direct-backend isolation on that deployment. Vercel documents header handling at its own ingress. [Vercel request headers](https://vercel.com/docs/headers/request-headers#x-real-ip)

**Detail page layout (2026-12-07).** Overview, then eligibility, then the timeline. Eligibility lists conditions for
everyone, then "Thuộc một trong các nhóm sau" with one block per audience, then team rules and exclusions apart; a
signed-in student sees the verdict and the group it was decided on, with links to add missing profile facts. The
registration forms sit in the "Mở đăng ký" milestone (the deadline milestone when no opening date is known) inside a
native-button disclosure; the header's "Chọn biểu mẫu đăng ký" scrolls there, opens it and moves focus, and a link
to `#registration-forms` does the same. Each milestone shows its activities, what to submit, its resources and a
past / upcoming / tentative / rescheduled state computed in Vietnam time. The prize breakdown is a list of tiers with
count, value and benefits. Sources stay in one disclosure with "Kiểm tra lần cuối" and "Báo thông tin sai".

## Detail page, eligibility and search (2026-12-08)

**Eligibility verdict.** Every surface (competition page, assistant cards, recommendations, team composer, team page)
shows one of three verdicts with the same words: "Đủ điều kiện", "Không đủ điều kiện", "Chưa đủ thông tin"
(`frontend/src/components/eligibility-verdict.tsx`, `VERDICT`). Signed out, loading and a failed request are page
states, never a verdict. `check_person` decides it:

- Alternative audiences are OR groups, conditions inside a group are AND, common conditions apply to every group. One
  failed group does not make a person ineligible while another group is still open.
- Team-level conditions (size, cross-university, `scope: team`) never decide a person's verdict; they are shown apart
  and checked on the team.
- An exclusion ("không áp dụng cho …") is inverted when it is structured (meeting the excluded condition fails), and
  stays "Chưa đủ thông tin" when it is only text ("Cần tự xác nhận bạn không thuộc trường hợp này"). It applies to
  every group.
- A competition whose eligibility fields are in conflict between sources (`field_values.state = 'conflict'`) is
  "Chưa đủ thông tin" with that reason first, whatever the profile says (`disputed_competitions`).
- A missing profile fact or a condition rules cannot read keeps the verdict open; it never becomes eligible.

The panel states the verdict and one line of why (the group decided on, the failed requirement, or what is missing
with a link to the profile), and puts every condition, team rule, exclusion and the organiser's wording in one
"Xem chi tiết điều kiện" disclosure. Recommendation cards say in a few words what to check.

**Overview.** The main column starts with "Tổng quan": the introduction, then prizes, then "Yêu cầu bài thi"
(deliverables and judging criteria that apply to every round; a round's own requirements stay in its milestone). The
aside holds "Thông tin chính" (key facts) and eligibility. Nothing is shown that the sources do not state: prize tiers
come from the record, and consecutive tiers with the same benefits are written once. A short activity note with no
deliverable is not treated as a requirement. The timeline keeps its rules (no "Đã qua" label, "Sắp tới" on the next
milestone only, "Dự kiến" and "Đã dời lịch"). On a phone the primary action has its own row and the secondary ones
share the next.

**Instant search.** The search box on Discover searches as the visitor types (`useLiveQuery` in
`frontend/src/components/discovery-controls.tsx`): 300 ms after the last keystroke (1000 ms while an IME is
composing, so Vietnamese Telex input is not cut mid-word) the query is written to the URL and the server-rendered
results update; Enter searches at once. The first update of a typing run pushes a history entry, the rest replace
it, and a run ends after 1.5 s of quiet or on Enter, so Back returns to the previous search, not the previous
letter. Back and forward put the URL's query back in the box. Filters and the category stay; the page resets to 1.
Responses that arrive after a newer query are ignored. While results load the list dims slightly after 200 ms
without blocking input. Analytics records a search only when its results stay on screen for 1.5 s (whether it was empty and the category, never the text), so intermediate results while typing are not counted. Measured on the dev
corpus: one request per typing run, 356–444 ms from the last key to results, search API p50 130 ms and p95 155 ms
(n=42); query embedding takes about 5 ms, so no cache was added.

## Discover, navigation and honest gaps (2026-12-09)

**Suggestions are not repeated below.** For a signed-in student browsing Discover without a query or filter,
`GET /api/competitions?suggest=true` returns up to three suggestions ("Gợi ý cho bạn") and the list in one response;
the list leaves those competitions out in SQL, before counting and paging, so every page is full, the total ("N cuộc
thi khác") describes what is shown and the category counts keep the whole scope. With a query or filter, signed out,
personalisation off, or a recommender error, there are no suggestions and nothing is left out.

**Opening a competition.** No loading boundary (it slowed cold loads and shifted layout, evaluation section 12). The
card's link (`components/intent-link.tsx`) prefetches the whole page once the user shows intent: the pointer rests
on it for 80 ms, it holds keyboard focus for as long, or a finger touches it; a pass over the grid prefetches
nothing extra. The prefetch carries the viewer's own cookie, lives in this browser's router cache for at most five
minutes and is dropped by `router.refresh()` (sign-in, sign-out, the page's own actions). On click the card shows a
thin bar and a brand border at once; if the page is still pending after 0.45 s, "Đang mở cuộc thi…" appears under
the header with the animated mark (`LoaderMark`: the five nodes light in turn; a still mark under reduced motion).
It has no minimum duration and disappears the moment the page is ready, fails or another navigation replaces it.
Measured in evaluation section 17.

**Empty search.** When a search or filter over open competitions finds nothing, the API also says how many match in
any status (`inactive_total`, computed only for an empty result), so the page can say "nothing like this is open
now" and offer those, instead of implying nothing like it exists. A failed request is a separate error state.

**Facts the profile does not hold.** The profile does not ask for a date of birth, so an age limit is the student's
own check ("Cần tự đối chiếu"), never "complete your profile", and neither the assistant nor the profile gaps ask
for one. A competition only for school pupils or postgraduates stays "Chưa đủ thông tin" for a declared student
until the study year says which, instead of counting the student as eligible.

**Card deadlines.** The tile shows the deadline's day and month and the status label where registration stands; the
line under them says what neither can: the time and days left while open, the opening date before it opens, how
long ago it closed (the year beyond a year), or when the event ended. The full deadline is read to screen readers.

## Motion (2026-12-09)

The logo is five nodes joined by lines; the motion says the same three things and nothing else (`src/lib/motion.ts`,
tokens `--motion-*` in `globals.css`):

- **Connection.** An object the person chose keeps its identity as it moves to where it leads: the poster on a
  Discover card moves into the competition page's header (React `<ViewTransition>` with a shared name, the browser's
  View Transitions API; no library). Only the poster moves; the default crossfade of the page is off, so content is
  never held back for an animation. It plays only when the page renders in the same commit as the navigation
  (prefetched on intent); otherwise nothing animates and nothing waits. Browser Back swaps at once (React commits a
  popstate synchronously). 280 ms, a symmetric ease; none under reduced motion (checked in `e2e/posters.spec.ts`).
  Its price is about two frames before the new page shows (32-50 ms measured, evaluation section 18); kept because
  it is the one motion that tells the student "this is the competition you picked", and feedback is not delayed.
- **Continuity.** What stays the same does not move or flash: the site header, the poster band's height in every
  state, the result list while a search refines (earlier work).
- **Response.** A press shows in the first frame: buttons drop 1 px (`translate`, compositor-only, 90 ms); a click
  on a card shows its bar and border at once; watching a competition flips immediately and is undone with the error
  if the server refuses (`e2e/motion.spec.ts`). A wait is shown only when it is long: the mark's nodes after 0.45 s,
  never a minimum duration.

Considered and not used: directional slides between pages (every navigation would move all content, adding motion
and latency that carry no information here); a crossfade of the whole page (holds the new content at partial opacity
for about 250 ms); Motion for React (a new dependency for what the platform and React now do); staggered list entrances
(delay the content they decorate); a `loading.tsx` skeleton (measured slower earlier, evaluation section 12). The
loader keeps its one form, the mark, for page waits; buttons that wait on the server show a spinner in place.

## Sign in with Google (2026-12-08)

Optional, enabled when the API has `CONEXUS_GOOGLE_OAUTH_CLIENT_ID` and `CONEXUS_GOOGLE_OAUTH_CLIENT_SECRET`
(`GET /api/auth/providers` tells the web app whether to show the button; it never returns the settings). It ends in
the same opaque session cookie as password sign-in, so the rest of the app does not know how a user signed in.
Code: `backend/conexus/services/google_signin.py`, routes in `api/auth.py`, tests in `tests/test_google_signin.py`.

**Flow.** Authorization code flow with PKCE (S256), server side:

1. `GET /api/auth/google/start?next=&intent=login|link` stores an `oauth_flows` row (hash of a random `state`,
   `nonce`, the PKCE verifier encrypted with the token key, the intent, the starting user for a link, a sanitised
   return path, 10-minute expiry), sets the raw `state` in an `HttpOnly`, `SameSite=Lax` cookie scoped to the callback
   path, and redirects to Google with scopes `openid email profile` and `prompt=select_account`.
2. `GET /api/auth/google/callback` requires the `state` parameter to equal the cookie (constant-time) and consumes
   the row in one `UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING`, so a replay, a forged state or a
   callback in another browser finds nothing. The row is stored server-side so any API instance can finish the flow.
3. The code is exchanged server-to-server with the client secret and verifier. The ID token's RS256 signature is
   checked against Google's JWKS (cached an hour), then `iss` (either Google issuer form), `aud`, `exp`/`iat` with 60 s
   leeway, `nonce`, and `azp` when present. Access and refresh tokens are discarded; nothing from Google is logged
   (access logs show callbacks without their query string).
4. Every outcome redirects the browser to a page that explains it (`/login?google=<code>`, or the Settings "Đăng nhập"
   section for a link), never to a JSON error.

**Accounts.** A Google account is identified by `sub` in `user_identities` (unique per provider and subject, and one
Google account per user). E-mail is never the key:

- First sign-in with a new `sub` creates a student account without a password, but only when Google says the e-mail is
  verified. The CoNexus e-mail counts as verified only where Google is authoritative for it (gmail.com, or a Workspace
  account with `hd`). Student status is never inferred; it keeps its own verification.
- If the e-mail already belongs to a CoNexus account, sign-in is refused with `account_exists` and the page explains
  how to link. Proving control of a Google account with the same address does not prove control of that CoNexus
  account (the address may be unverified there, or reassigned), so there is no automatic merge.
- Linking happens only from Settings by a signed-in user; the callback must be finished by the same user who started
  it. A Google account linked elsewhere is refused (`taken`).
- Google sign-in never sets a role. Moderator and admin accounts keep password sign-in only (`staff`); suspended
  accounts are refused (`inactive`).
- A concurrent first sign-in with the same Google account resolves to the one account that won (unique constraint).

**Passwordless accounts.** `users.password_hash` is nullable. Password sign-in on such an account fails like a wrong
password (a dummy hash is checked to keep timing the same). Google cannot be unlinked while it is the only way in;
"Quên mật khẩu" sets a password through the e-mail. Deleting the account asks for the e-mail typed back and a session
created within 15 minutes, otherwise `reauth_required` (sign in with Google again). Export lists linked identities
without secrets; deletion cascades them. Expired `oauth_flows` rows are removed by housekeeping.

**Verification status.** The flow is tested end to end against a fake Google (a locally generated RSA key signs the
ID tokens and the token endpoint is stubbed): success, sign-up, linking, collisions, unverified e-mail, bad signature,
issuer, audience, expiry, `azp`, nonce, missing or forged state, replay, login CSRF, expired attempt, cancellation,
provider errors and timeouts, suspended and staff accounts, the race, open redirects and the passwordless lifecycle.
It has **not** been run against Google itself, because no OAuth client exists for this project yet. After the owner
configures one, check once by hand: sign-up, sign-in, link and unlink, and a cancelled consent screen.

**Rejected.** Matching accounts by e-mail (account takeover risk above). Google Identity Services one-tap with a
JavaScript ID-token callback (adds a third-party script to every page and a second verification path; the redirect
flow needs none). Storing Google refresh tokens (no Google API is called after sign-in).

