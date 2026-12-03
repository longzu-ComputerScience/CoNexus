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

## 8. Assistant

`eval/assistant.py` runs 15 representative requests (`eval/gold/assistant.yaml`, written for this purpose, not
collected from users) against the development database and checks which tool answered each one.

| Path | Tool chosen correctly | Answer grounded in tool data (cards) | Tool errors | p50 / p95 ms |
|---|---|---|---|---|
| Direct (no model, keyword routing) | 12 / 15 (0.80) | 14 / 15 | 2 | 45 / 869 |
| Model (tool calling) | not run: no provider key on this machine | | | |

The three direct-path misses are questions about the competition being viewed ("Hạn đăng ký… khi nào?", "Giải
thưởng bao nhiêu?", "…có cho sinh viên năm nhất tham gia không?"), which the keyword router sends to search. The
router was not tuned on these tasks afterwards, so the figure stays an honest baseline for the fallback. The two
tool errors are expected: the fixture user already has a team, and `find_teams` declines for people who have one.
The p95 is the first call that loads the embedding model.

The model path has unit tests with a scripted provider and mocked HTTP transports, but **no live provider call
was made**, so there is no measured accuracy, latency, token use or cost for it yet. To measure it, set
`CONEXUS_LLM_PROVIDER`, `CONEXUS_LLM_MODEL` and the key, then run `python -m eval.assistant`; results go to
`eval/results/assistant.json` next to the direct-path numbers.

**Recommendations.** `tests/test_recommendation.py` checks the ordering on fixtures built for it: an eligible
competition ranks above "needs checking" ones even when one of those has a much larger prize (and so a higher raw
score), an ineligible one is left out, the reason for "needs checking" is stated, and "personalisation off"
returns nothing. There is no graded relevance benchmark for personalised recommendations yet, so no nDCG is
reported for them; the search numbers in section 4 measure search, not recommendation.

## 9. Functional tests

| Suite | Command | Result (2026-12-03) |
|---|---|---|
| Backend unit and API tests | `uv run pytest` | 112 passed (90 before the assistant update, 83 before the 2026-12-03 product update). New in the assistant update: empty rule lists are unknown, eligibility-first recommendations and "personalisation off", the assistant loop with a scripted provider, unknown tools and smuggled ids refused, injected source text stays data, provider fallback order and bounded rounds, OpenAI and Anthropic adapter parsing and error mapping (mocked transports), recruitment drafts for leaders only, role coverage access, role notes kept, team chat access, history from joining, idempotent sends and revocation, message reports, accepting an old invitation after a block or a disband, members-only teams never recommended to outsiders, CV field suggestions. Covers extraction, matching optimality vs exhaustive, API security (IDOR, privacy, CSRF, rate limits), 4-way concurrent acceptance for 1 seat, and the ingestion pipeline |
| Lint | `ruff check`, `ruff format --check`, `eslint`, `tsc --noEmit` | clean |
| End-to-end (Playwright, Edge) | `PW_CHANNEL=msedge npm run test:e2e` | 16 passed in 1.1 min, with the API started with `CONEXUS_RATE_LIMITS_ENABLED=false` as `playwright.config.ts` says (13 before the assistant update; new: the assistant answering from the database with real links and an axe scan, eligibility from a competition page, and two signed-in browsers chatting in one team room until one leaves). Earlier: the phone test goes through the filter sheet. Desktop: search and provenance, empty results, filters, axe WCAG 2.2 AA scans on 5 pages, registration → onboarding without GitHub, compose → optimise → invite → accept, protected pages. Pixel 7: menu, filters, signed-in pages without horizontal overflow |
