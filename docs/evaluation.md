# Evaluation

All numbers below were produced on 2026-11-30 by the scripts in `backend/eval/`. Their raw output is in
`backend/eval/results/`. Read them with three caveats:

- **Labels are developer-made.** One annotator, no inter-annotator agreement. Gold files state their provenance
  in their headers.
- **Dev vs held-out.** Several rules were improved after looking at the first ("dev") sample. Dev numbers after
  those changes are optimistic. Where a fresh held-out set exists, it is the number to trust.
- **Synthetic where stated.** The matching benchmark uses generated people; skill sentences are written by the
  developer. No real-user outcome data exists yet.

Reproduce from `backend/`:

```bash
uv run python -m eval.documents                      # dev sample       (needs network or CONEXUS_FETCH_CACHE_DIR)
uv run python -m eval.documents --gold documents_heldout.yaml --out documents.heldout.json
uv run python -m eval.resolution                     # offline
uv run python -m eval.skills                         # offline; add --gold skills_heldout.yaml --out skills.heldout.json
uv run python -m eval.matching                       # offline, synthetic, ~10 min
uv run python -m eval.search                         # needs the ingested corpus in the database
uv run python -m eval.latency                        # needs a running API with dev fixtures
node ../frontend/scripts/web-vitals.mjs http://127.0.0.1:3011 eval/results/web-vitals.json   # production build
```

## 1. Document classification (is this page a call to enter a competition?)

**Data.** 60 pages drawn at random from the 188 crawled documents, stratified on the classifier's prediction:
30 of the 75 pages marked positive or uncertain, and 30 of the 113 marked negative. Recall is re-weighted by
stratum size. The held-out set is 40 further pages (20 + 20) drawn from the remaining documents **after** the
rule changes.

Outcomes: *accept* means the page becomes a competition listing; *review* means it goes to the moderation queue;
*update* means it is attached to an existing competition; *reject* means it is skipped.

| Set | Precision (accept) | Recall (accept, weighted) | F1 | Calls not lost (accept + review + update) | Sent to review |
|---|---|---|---|---|---|
| Dev, rules before changes | 0.90 | 0.88 | 0.89 | 0.93 | 13 % |
| Dev, after changes (tuned on it) | 1.00 | 0.95 | 0.97 | 1.00 | 12 % |
| **Held-out, after changes** | **0.83** | **0.91** | **0.87** | **1.00** | 12 % |

The rule changes came from the dev errors:

- an audience-ticket rule ("Gala chung kết", "vé", "final night")
- results cues ("finalists", "công bố top")
- more call-to-action cues ("tiếp nhận tác phẩm", "hạn cuối")
- updates counted separately from new calls

Remaining held-out errors are both false accepts:

- a registration page for *attending* a regional final ("mở đơn đăng ký tham gia chung kết")
- a progress report on a 2017 contest

## 2. Field extraction (competition pages only)

**Data.** 20 competition pages in the dev sample and 11 in the held-out set, each with gold deadline (date, plus
time if stated), team-size bounds, mode and fee. The gold is null when the page does not state a value, so
inventing one counts as an error.

| Field | Dev before: acc / P / R | Dev after (tuned) | **Held-out after** | Held-out invented |
|---|---|---|---|---|
| Deadline date | 0.85 / 0.86 / 0.80 | 0.95 / 1.00 / 0.93 | **0.82 / 0.88 / 0.88** | 1 |
| Deadline time | 0.85 / – / 0.00 | 1.00 / 1.00 / 1.00 | **0.91 / 1.00 / 0.67** | 0 |
| Team min | 0.70 / 1.00 / 0.25 | 0.85 / 1.00 / 0.63 | **0.82 / 1.00 / 0.60** | 0 |
| Team max | 0.75 / 1.00 / 0.50 | 0.90 / 1.00 / 0.80 | **1.00 / 1.00 / 1.00** | 0 |
| Mode (online/offline/hybrid) | 0.70 / 0.57 / 0.73 | 0.95 / 0.91 / 0.91 | **0.64 / 0.60 / 0.50** | 1 |
| Fee (free/paid) | 1.00 / 1.00 / 1.00 | 1.00 / 1.00 / 1.00 | **1.00 / 1.00 / 1.00** | 0 |

Reading the table:

- **No invented times in any set:** 23:59 is never assumed.
- **Mode is the weakest field.** Pages rarely state it, and "trực tiếp" means both "in person" and "directly".
  Mode is shown with its evidence sentence, and moderators can correct it.
- **The dev "before" errors led to these extraction changes:**
  - PDF line re-flow and letterhead-aware titles
  - `16g30`-style times
  - "bắt đầu" as an opening cue
  - en-dash ranges
  - "cá nhân hoặc nhóm" read across a line break
  - mode taken only from sentences about the rounds
- After the held-out run, one more rule was added: for equal dates, prefer the mention that states a time. A later change derived from the dev sample (a labelled venue that names a hall counts as offline) was
  also added. Re-running the held-out set with the final rules gives deadline-time recall 1.00 and otherwise the same
  figures (`documents.heldout.current.json`). The table keeps the earlier, untouched figure.

## 3. Entity resolution (are two records the same competition edition?)

**Data.** 67 records and 2,211 pairs, 16 of them positive. 52 records come from the real corpus with the fields
the extractor produced. 15 are constructed hard cases modelled on real competitions:

- previous or next editions ("lần 3/4", "13th/14th", "mùa 10/11")
- re-posts with organiser suffixes
- the same generic name from different organisers ("Khởi nghiệp sinh viên 2026")
- English titles of Vietnamese competitions

| Method | Precision | Recall | F1 | True pairs sent to review | False pairs sent to review |
|---|---|---|---|---|---|
| Exact folded title | 0.75 | 0.19 | 0.30 | – | – |
| Fuzzy title (token sort ≥ 0.85) | 0.57 | 0.25 | 0.35 | – | – |
| Scorer, before changes | 0.61 | 0.69 | 0.65 | 1 | 2 |
| **Scorer, after changes (tuned on this set)** | **1.00** | **0.81** | **0.90** | 2 | 4 |

The changes:

- announcement wording and prize clauses removed from series keys
- subset title matching allowed only for names with ≥ 3 distinctive words, or when the organisers agree
- organisers compared on their distinctive words (overlap coefficient), with a conflict penalty for generic names
- edition ordinals compared
- Roman-numeral stripping no longer deletes "vì"

The only remaining miss that is not sent to review is a cross-language pair ("Chọn nghề, chọn tương lai" vs
"Choose a career, choose the future"), which lexical rules cannot solve. There is no held-out set for this
component, so treat 0.90 as an upper bound.

## 4. Search

**Data.** 36 developer-judged queries over the 31 searchable competitions, with graded relevance (2 = what was
asked, 1 = related). The queries cover Vietnamese with and without diacritics, English, an abbreviation,
constraint queries ("cuộc thi thiết kế miễn phí") and 5 queries with no right answer. Search runs with
`status=all`, so old editions remain judgeable.

| Method | Recall@5 | Recall@10 | MRR | nDCG@10 | No-answer queries that still return results | p50 / p95 ms |
|---|---|---|---|---|---|---|
| Full-text (lexical) | 0.73 | 0.78 | 0.90 | 0.81 | 2 / 5 | 9.9 / 19.6 |
| Trigram (fuzzy title) | 0.64 | 0.71 | 0.91 | 0.78 | 4 / 5 | 7.3 / 19.2 |
| Dense embeddings only | 0.25 | 0.25 | 0.39 | 0.28 | 2 / 5 | 14.3 / 21.0 |
| Hybrid without dense | 0.73 | 0.78 | 0.94 | 0.83 | 2 / 5 | 10.9 / 22.7 |
| **Hybrid (production)** | **0.75** | **0.80** | **0.97** | **0.84** | **2 / 5** | 21.7 / 43.8 |

Hybrid nDCG@10 by query type:

| Query type | nDCG@10 |
|---|---|
| Vietnamese | 0.87 |
| Without diacritics | 0.93 |
| English | 0.79 |
| Constraint | 0.62 |
| Abbreviation | 1.00 |

Latency here is in-process search time and includes query embedding.

Dense retrieval alone is weak on this corpus: relevant and irrelevant embedding distances overlap, and embeddings
of long pages are diluted. It still adds recall inside the hybrid. Two changes were tuned on this query set:

- the any-concept fallback must cover half of the concepts
- hits supported by a single weak signal are dropped

On the corpus at that time, together they cut no-answer false hits from 4/5 to 2/5 at a cost of 0.007 nDCG. One judgment was revised after
the first run, for consistency; this is logged in `search.yaml`.

## 5. Skill extraction from text

**Data.** 42 synthetic dev sentences and 22 held-out sentences, written after the dev-driven alias fixes. Both sets
include trap sentences ("Kết quả hoàn toàn phụ thuộc…", "Ai cũng có thể…", "R&D", "nhà đầu tư").

| Set | Matcher | Precision | Recall | F1 | False positives on trap sentences |
|---|---|---|---|---|---|
| Dev, before alias fixes | diacritic-aware | 0.84 | 0.90 | 0.87 | 0 |
| Dev, before alias fixes | naive fold-everything | 0.85 | 0.89 | 0.87 | 2 |
| Dev, after (tuned) | diacritic-aware | 0.98 | 1.00 | 0.99 | 0 |
| **Held-out** | **diacritic-aware** | **0.92** | **0.76** | **0.83** | **1** |
| Held-out | naive fold-everything | 0.88 | 0.76 | 0.82 | 2 |

Diacritic-awareness mostly prevents false positives in trap sentences. Recall is limited by taxonomy coverage,
since aliases like "crawl", "quay phim" and "viết blog" are missing; the matching algorithm is not the bottleneck.
The alias fixes on the dev set:

- removed over-generic aliases ("viết", "xây dựng", "sql" under databases)
- added Vietnamese phrasings
- added blocker phrases

## 6. Team matching (synthetic benchmark)

**Data.** 40 generated instances per pool size (seed 2026). Each instance has 3–4 roles taken from the taxonomy's
role templates, an owner who already holds one role, and k = 2–4 open slots. Candidates are drawn from role
templates with random evidence strengths, preferences, availability, and a 15 % share of unknown eligibility.
Every method is scored with the same objective, plus metrics that do not depend on it:

- coverage: importance-weighted, with taxonomy credit
- critical skills covered with credit ≥ 0.5
- the candidate's own preference for the role

| Pool | Method | Objective J | Coverage | Critical covered | Preference | Low-fit picks / team | Optimal (vs exhaustive) | p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| 20 | Random | 0.298 | 0.330 | 0.37 | 0.51 | 1.08 | 0 / 40 | 1.3 / 13 |
| 20 | Keyword overlap top-k | 0.461 | 0.475 | 0.56 | 0.61 | 0.58 | 2 / 40 | 1.4 / 13 |
| 20 | Profile similarity top-k | 0.486 | 0.496 | 0.59 | 0.61 | 0.40 | 4 / 40 | 1.4 / 13 |
| 20 | Greedy marginal gain | 0.603 | 0.616 | 0.80 | 0.66 | 0 | 37 / 40 | 1.8 / 2.8 |
| 20 | **CP-SAT** | **0.604** | 0.613 | 0.79 | 0.67 | 0 | **40 / 40** | 18.7 / 38 |
| 20 | Exhaustive | 0.604 | | | | | | 281 / 15,698 |
| 10 | CP-SAT / greedy / exhaustive | 0.548 | 0.561 | 0.65 | 0.64 | 0 | 40 / 40 both | 16 / 40, 0.7 / 1.4, 38 / 532 |
| 60 | Similarity top-k | 0.496 | 0.504 | 0.63 | 0.63 | 0.18 | n/a | 1.0 / 3.4 |
| 60 | Greedy | 0.675 | 0.703 | 0.84 | 0.68 | 0 | n/a | 4.5 / 6.2 |
| 60 | **CP-SAT** | **0.678** | 0.706 | 0.86 | 0.67 | 0 | n/a | 35.6 / 49.2 |

What the benchmark shows:

- Treating team formation as set optimisation beats ranking individuals. Keyword and similarity baselines lose
  15–27 % of the objective and 20–30 points of critical-skill coverage.
- Greedy is close to optimal and very fast; CP-SAT is exact here.
- Exhaustive search is unusable beyond about 20 candidates (p95 of 15.7 s).

Ablation (pool 20; solve with one term removed, score with the full model):

| Variant | Objective | Coverage | Critical covered | Preference |
|---|---|---|---|---|
| Full | 0.604 | 0.613 | 0.79 | 0.67 |
| Without reciprocity | 0.601 | 0.619 | 0.80 | **0.62** |
| Without availability | 0.602 | 0.613 | 0.79 | 0.66 |
| Without taxonomy credit | 0.549 | **0.578** | **0.71** | 0.63 |
| Coverage only | 0.575 | 0.625 | 0.81 | **0.58** |

- The reciprocity term buys candidate preference (+0.05) for almost no coverage.
- Taxonomy credit (child skills covering parents, related skills) is the largest single contributor to real
  coverage.
- These are properties of the generator. Whether real teams formed this way do better is **unverified**: that
  needs outcome data, such as acceptance rates and team completion.

## 7. Performance

**API** (`eval/latency.py`). One laptop with a single uvicorn worker. Requests were sequential after warm-up,
timed on the client over localhost. The corpus has 45 competitions and the pool has 8 fixture students.

| Endpoint | p50 ms | p95 ms |
|---|---|---|
| `GET /api/competitions` (browse) | 16.4 | 21.7 |
| `GET /api/competitions?q=…` (hybrid search, 3 queries) | 31–34 | 35–40 |
| `GET /api/competitions/{slug}` | 21.1 | 30.2 |
| `GET /api/skills?q=pyth` | 6.0 | 6.5 |
| `GET /api/teams/{id}/composer` | 59.9 | 113.2 |
| `POST …/composer/evaluate` | 60.4 | 77.7 |
| `POST …/composer/optimize` (CP-SAT, 3 alternatives) | 105.1 | 120.3 |

**Frontend, lab measurements** (`frontend/scripts/web-vitals.mjs`). Production build served by the standalone
Next.js server, Microsoft Edge (Chromium), median of 3 runs. *Mobile* means a Pixel 7 viewport with a 4× CPU
slowdown and about 1.6 Mbps at 150 ms RTT. INP is approximated by the slowest Event Timing entry of one scripted
interaction. These are **lab numbers, not field data**; there are no real-user measurements yet.

| Page | Desktop LCP | Mobile LCP | CLS (both) | Mobile TBT | Mobile INP≈ |
|---|---|---|---|---|---|
| Discovery `/` | 172 ms | 1.00 s | 0 | 302 ms | 72 ms |
| Search results | 168 ms | 0.88 s | 0 | 234 ms | – |
| Competition hub | 124 ms | 0.93 s | 0 | 160 ms | 152 ms |
| Data sources | 136 ms | 0.90 s | 0 | 86 ms | – |
| Login | 240 ms | 2.23 s | 0 | 82 ms | 24 ms |

All pages are inside the "good" Core Web Vitals thresholds (LCP ≤ 2.5 s, CLS ≤ 0.1, INP ≤ 200 ms) in this lab
setting. The mobile login LCP is the slowest and the closest to the limit.

**Re-measured after the 2026-12-03 product update** (card grid, filter sheet, category counts, cover image slot):
`eval/results/latency.2026-12-03.json` and `web-vitals.2026-12-03.json`. Same scripts and machine, but not the
same conditions. The corpus has 49 competitions (34 published), the API ran under `npm run dev:all`, and another
project's servers were running on the machine.

| Page (lab) | Desktop LCP | Mobile LCP | CLS | Mobile TBT | Mobile INP≈ |
|---|---|---|---|---|---|
| Discovery `/` | 164 ms | 0.99 s | 0 | 334 ms | 120 ms |
| Search results | 164 ms | 0.89 s | 0 | 250 ms | – |
| Competition hub | 148 ms | 0.92 s | 0 | 131 ms | 72 ms |
| Data sources | 100 ms | 0.89 s | 0 | 83 ms | – |
| Login | 136 ms | 2.22 s | 0 | 79 ms | 16 ms |

Everything stays "good". The discovery INP proxy rose from 72 to 120 ms. On phones the scripted interaction now
opens the filter sheet before toggling "Miễn phí", where it used to toggle an inline button, so the two numbers
measure different interactions. API p50 over HTTP was higher across the board (browse 33.1 ms, detail 27.1 ms,
searches 35–41 ms, optimize 98 ms). The detail endpoint, whose code did not change, slowed by a similar ratio,
which points to the measuring conditions. The one added cost was measured in-process, A/B on the same database:
the browse handler takes 8.6 ms without `category_counts` and 10.6 ms with it (p50, 60 runs).

**After the completion update** (same script, machine and day; `eval/results/web-vitals.2026-12-03-evening.json`;
no approved posters in the data, so no image is loaded on these pages):

| Page (lab, mobile) | LCP | CLS | TBT | INP≈ |
|---|---|---|---|---|
| Discovery `/` | 0.99 s → 0.98 s | 0 | 334 → 311 ms | 120 → 128 ms |
| Competition hub | 0.92 s → 0.94 s | 0 | 131 → 183 ms | 72 → 128 ms |
| Search results | 0.89 s → 0.92 s | 0 | 250 → 230 ms | – |
| Login | 2.22 s → 2.24 s | 0 | 79 → 89 ms | 16 → 16 ms |

The competition hub regressed on phones: about 50 ms more blocking time and a slower interaction proxy, from the
client components added to it (eligibility verdict, role section with its radar, poster header). It stays inside
the "good" thresholds in this lab setting, but it is a real cost; splitting the role section out of the first
bundle is the next thing to try. Desktop numbers are unchanged within noise (all LCP under 220 ms, TBT under 5 ms).

## 8. Assistant

`eval/assistant.py <set>` runs representative requests against the development database and checks which tool
answered each one. Three sets, all written for this purpose (not collected from users): `assistant` (development,
15), `assistant_heldout` (15, written before the router revision but seen while revising it) and `assistant_fresh`
(15, written after the revision and run once, untouched since).

| Path, router | Development | Held-out (seen) | Fresh (unseen) | p50 / p95 ms (fresh) |
|---|---|---|---|---|
| Direct, keyword router (first version) | 12 / 15 | 7 / 15 | not run | |
| Direct, slot router with page context (current) | 14 / 15 | 15 / 15 | **13 / 15** | 35 / 531 |
| Model (tool calling) | not run: no provider key on this machine | | | |

The fresh-set result is the one that speaks to generalisation. Root cause of the first version's misses: it ignored
the page context, so questions about the competition being viewed ("Lệ phí bao nhiêu?") became searches, and its
whole-phrase keywords broke on paraphrases; folding also made "đang" (currently) and "đăng" (post) the same word,
which sent "Đội nào đang tuyển…" to recruitment drafting. Remaining misses: "nộp hồ sơ dự thi" (an application
file, read as the person's profile), "nên tham gia cuộc thi nào" (not recognised as a request for
recommendations) and, on the development set, "có cho sinh viên năm nhất tham gia không", which the router answers
with the competition's facts (its conditions included) rather than the person's own check, a deliberate choice for
questions that do not mention the person. The p95 is the first call that loads the embedding model. Tool errors
on these sets are expected: the fixture user already has a team, and `find_teams` declines for people who have one.

The model path has unit tests with a scripted provider and mocked HTTP transports, but **no live provider call
was made**, so there is no measured accuracy, latency, token use or cost for it yet. To measure it, set
`CONEXUS_LLM_PROVIDER`, `CONEXUS_LLM_MODEL` and the key, then run `python -m eval.assistant <set>`.

## 9. Personalised recommendations

`eval/recommendation.py` builds a fixed synthetic corpus (24 competitions: different fields, online and in person
in three cities, conditions by year and city, conditions unstated) and 12 synthetic profiles (technology, AI/data,
business, design, finance, research, marketing, engineering, programming; complete, sparse and empty; online-only
and outside TP.HCM) inside a transaction that is rolled back. Relevance (2 strong, 1 plausible) was judged by one
annotator from each person's situation before the changes were written; profiles are split 6 development / 6 test.
Rankings are restricted to the benchmark competitions.

| Method | Test nDCG@5 | Test P@5 | Test R@10 | Coverage (test) | Dev nDCG@5 | Ineligible in top 10 |
|---|---|---|---|---|---|---|
| Category overlap (simple alternative) | 0.425 | 0.40 | 0.744 | 5/6 | 0.674 | 0 |
| Weighted score, eligibility tiers (before) | 0.743 | 0.50 | 0.833 | 5/6 | 0.724 | 0 |
| **Proposed (current)** | **0.915** | **0.70** | **0.967** | **6/6** | **0.767** | 0 |
| Proposed without mode/location fit | 0.888 | 0.633 | 0.967 | 6/6 | 0.746 | 0 |
| Proposed without major-derived fields | 0.823 | 0.633 | 0.967 | 6/6 | 0.767 | 0 |
| Proposed without cold-start candidates | 0.915 | 0.70 | 0.967 | 6/6 | 0.745 (5/6 covered) | 0 |

Each addition helps on at least one split: where it happens (both), the typed major (test, the sparse business
profile), cold start (development, the empty profile, which had no recommendation at all before). Latency per call
on the development database (24 benchmark plus about 20 real competitions): 15 ms p50, 36 ms p95, at most 12 SQL
statements, the same as before because rules and roles are now loaded in one query each for both versions.
Limits: synthetic people and competitions, one annotator, a small corpus; this compares methods on clear cases and
says nothing about real-user benefit. `tests/test_recommendation.py` covers the ordering, place fit, cold start and
"personalisation off".

## 10. Poster candidates and team chat

**Poster candidates** (`eval/images.py`, `eval/gold/image_candidates.yaml`). The 42 declared images collected by
2026-12-03 were labelled by looking at each once: 26 are the competition's own poster or banner; 16 are not (4
logos, 3 previous editions, 3 event photos, 3 news photos, 2 decorative photos, 1 site default image).

| Filter | Kept | Precision | Recall |
|---|---|---|---|
| Keep every declared image (before) | 42 | 0.619 | 1.00 |
| URL rules now in `ingestion/parse.py` | 39 | 0.667 | 1.00 |
| + large 3:2 camera photo (needs a download; not used) | 37 | 0.703 | 1.00 |

The rules were derived on this same set, so these are development figures. Image sizes on this set: 101 KB median,
553 KB p90, 1.5 MB max, which motivated the resized copies (WebP, 288 px for cards).

**Team chat cost** (`eval/chat.py`, in-process, 60 polls and sends on the fixture team): empty poll 15.4 ms p50 and
7 SQL statements before, 13.0 ms and 5 after dropping unread bookkeeping from cursor polls; send 23 ms, 10
statements. Per open chat tab the client makes 15 requests per minute while active, 5 after a quiet minute and
none while hidden. Delivery delay is at most one poll interval plus a request.

## 11. Functional tests

| Suite | Command | Result (2026-12-03) |
|---|---|---|
| Backend, 2026-12-05 update | `uv run pytest` | 146 passed. New: the job lifecycle (dedupe while active, SKIP LOCKED claims from two sessions, backoff then dead, permanent failure, unknown kind, operator retry, stale locks requeued or buried, once-per-hour periodic jobs, pruning, `--drain`), pooler settings checked against `pg_prepared_statements`, e-mail delivered once after the response with the worker as retry path and links redacted, the GitHub OAuth callback outcomes. The harness now ignores `backend/.env` (a configured LLM had made one test fail on the developer machine) and refuses non-local database hosts |
| Backend unit and API tests | `uv run pytest` | 127 passed (112 before the completion update, 90 before the assistant update, 83 before the 2026-12-03 product update). New in the assistant update: empty rule lists are unknown, eligibility-first recommendations and "personalisation off", the assistant loop with a scripted provider, unknown tools and smuggled ids refused, injected source text stays data, provider fallback order and bounded rounds, OpenAI and Anthropic adapter parsing and error mapping (mocked transports), recruitment drafts for leaders only, role coverage access, role notes kept, team chat access, history from joining, idempotent sends and revocation, message reports, accepting an old invitation after a block or a disband, members-only teams never recommended to outsiders, CV field suggestions. New in the completion update: eligibility requirement and gap per rule and a verdict basis that is "verified" only when every met condition is, place fit and cold start in recommendations, context routing in the assistant, tool-less text generation, recruitment drafts per role with leader-typed preferences and conflict-safe saving, profile suggestions from own evidence, chat through join requests, removal and rejoining, poster rendering and serving. Covers extraction, matching optimality vs exhaustive, API security (IDOR, privacy, CSRF, rate limits), 4-way concurrent acceptance for 1 seat, and the ingestion pipeline |
| Lint | `ruff check`, `ruff format --check`, `eslint`, `tsc --noEmit` | clean |
| End-to-end, 2026-12-05 | same | 16 of 18 passed on the developer stack. Not regressions: the recruitment test expects the fixed template, but that stack had Gemini configured, so the draft was a model rewrite (its one extra sentence came from the team's work mode, a given fact); the journeys test's clean-up could not leave a team the fixture owner now leads after a demo recording. Run against a stack without an LLM provider and with fresh fixtures |
| End-to-end (Playwright, Edge) | `PW_CHANNEL=msedge npm run test:e2e` | 18 passed in 1.3 min (16 before the completion update; new: poster frame, header expand and collapse, reduced motion and a broken image; a role recruitment note drafted, edited, saved and kept through a roles edit), with the API started with `CONEXUS_RATE_LIMITS_ENABLED=false` as `playwright.config.ts` says (13 before the assistant update; new: the assistant answering from the database with real links and an axe scan, eligibility from a competition page, and two signed-in browsers chatting in one team room until one leaves). Earlier: the phone test goes through the filter sheet. Desktop: search and provenance, empty results, filters, axe WCAG 2.2 AA scans on 5 pages, registration → onboarding without GitHub, compose → optimise → invite → accept, protected pages. Pixel 7: menu, filters, signed-in pages without horizontal overflow |
