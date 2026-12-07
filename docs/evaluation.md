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

## 12. Navigation to a competition page (2026-12-06)

`npm run e2e -- --perf` (`scripts/perf.mjs`): production build, isolated stack, Edge, medians of repeated runs, local
database. "+400 ms" adds that delay to every API request (`CONEXUS_PERF_ADDED_LATENCY_MS`) to stand in for a
distant database. Feedback = time from the click on a card to a visible change (URL or a pending indicator);
content = the competition facts on screen. Results: `backend/eval/results/web-perf.2026-12-06.json`.

| Variant | Cold LCP | CLS | Click → feedback | Click → content |
|---|---|---|---|---|
| Before | 104 ms | 0 | 98 ms | 107 ms |
| `loading.tsx` skeleton | 384 ms | 0.046 | 55 ms | 375 ms |
| `loading.tsx`, +400 ms | 800 ms | 0.046 | 51 ms | 884 ms |
| Pending bar on the clicked card (kept) | 100 ms | 0 | 30 ms | 119 ms |
| Pending bar, +400 ms | 524 ms | 0 | 27 ms | 852 ms |

The skeleton made the first paint of a cold load slower and shifted layout, so it was not kept; the pending bar on
the clicked link gives feedback in about 30 ms without either cost (JS 324 KB vs 327 KB before). The API makes one
call per render (metadata and page share it), 11 SQL statements anonymous and 16 signed in, all distinct (no N+1).
With a remote database the statement round trips dominate, hence the region recommendation in architecture.md.

## 13. Evidence-grounded LLM extraction (experiment, not integrated)

`eval/llm_extract.py`, model `gemini:gemini-3.5-flash-lite`, on the labelled competition pages of section 2 (6 fields each). The
model must give a verbatim quote for every value; a value is dropped unless the quote is on the page and states it
(day and month of a date, digits of a time or size, a mode or fee keyword). The prompt was written and frozen on the
dev file, then the held-out file was run once. Hybrid = the rules' value when they found one, else the LLM's
verified value.

| | Dev precision | Dev recall | Dev wrong or invented | Held-out precision | Held-out recall | Held-out wrong or invented |
|---|---|---|---|---|---|---|
| Rules (pipeline) | 0.98 | 0.875 | 1 | 0.875 | 0.808 | 3 |
| LLM with quote check | 0.897 | 0.625 | 4 | 0.947 | 0.692 | 1 |
| Hybrid | 0.912 | 0.929 | 5 | 0.885 | 0.885 | 3 |

20 dev and 9 held-out pages were scored (2 held-out pages could not be fetched or answered).
Quote checks dropped 4 dev values and 1 held-out values. Tokens: 30317 in / 2819 out (dev),
12425 / 1219 (held-out); p50 latency 1413 ms per page. Every "invented" deadline on dev was the end of an
online quiz's participation window with a real quote ("đến hết 24h00 ngày 10/12/2026"); the labels say a
participation window is not a registration deadline, so this is a disagreement on the definition rather than a made-up
value. The rules were written while this dev set was visible, which favours them on dev. Conclusion: the quote check
works (no unsupported value survived it), and the hybrid raised recall on both files, but 32 pages are too few to
change the pipeline; the next step would be to store LLM values as candidates for review, not as accepted facts.

## 14. Auto-publication replay (shadow, read-only)

`eval/publication.py` over the 51 ingested competitions on 2026-12-06: 34 were published without a moderator having
checked them; 2 of those later had a moderator correction or a field conflict. Risks the baseline does not look at:
aggregator listing only 30, registration already closed 18, an edition from years ago 5. The stricter policy
(`risk_hold`) would have held 5: all five are 2016–2018 contests that ended long ago (5 of 5 correct holds on this
sample, which is far too small to estimate a rate). It is therefore off by default (`shadow` logs instead), and the
five already published were left for an admin to archive. Holding every aggregator-only listing would have held all
34, which is why that risk is reported but does not block.

## 15. Data audit (2026-12-06)

`eval/data_audit.py` (results: `data_audit.2026-12-06.json`), 36 live competitions: registration deadline 32,
target participants 29, organiser 28, fee 23, structured eligibility rules 19, participation mode 19, registration
link 18 (present, not checked for reachability), prize 13, team size 9, official page 4, rules document 1,
deliverables 0, judging criteria 0. 18 of the 36 are closed or ended. 32 come from aggregator pages only. Every record
was re-checked within 14 days; no duplicate editions were found. Images: 33 candidates pending, 3 with none, 0 shown;
by the address-only assessment, 3 likely posters, 13 possible posters, 3 AI-generated illustrations, 1 event photo,
1 site default, 12 without a signal.

Search and matching were re-run on 2026-12-06 without code changes to them: search MRR 0.887 and nDCG@10 0.801 (0.903
and 0.807 when last committed; the ranking prefers open calls, so results move with the date and with corrected
records); matching quality unchanged.

## 11. Functional tests

### Competition Intelligence, 06/12/2026

Đối chiếu hai lần audit trên PostgreSQL local trong cùng ngày. Cột sau gồm 36 hồ sơ đã công bố và một hồ sơ có tranh chấp đang hiển thị. Có thêm một cuộc thi, nên mẫu số thay đổi. Các chỉ số đếm hồ sơ có dữ liệu. Độ chính xác cần được đo riêng.

| Dữ liệu hiển thị | Trước (36) | Sau (37) |
|---|---:|---:|
| Nguồn chính thức hoặc bán chính thức tốt nhất | 4 | 5 |
| Chỉ có nguồn tổng hợp | 32 | 32 |
| Hạn đăng ký / đối tượng tham gia | 32 / 29 | 33 / 30 |
| Có quy tắc điều kiện đã cấu trúc | 19 | 22 |
| Đường dẫn thể lệ | 1 | 5 |
| Mô tả giải thưởng | 13 | 16 |
| Sản phẩm phải nộp / tiêu chí chấm | 0 / 0 | 1 / 0 |
| Hết hạn hoặc kết thúc | 18 | 19 |

Các chỉ số mới gồm 15/37 hồ sơ có hạng giải được nhận diện, 8/37 có tổng quan trích từ nguồn, 2/37 có hướng dẫn gắn với vòng và 19/37 có đường đăng ký chung hoặc theo nhóm đối tượng. Trường URL đăng ký chung riêng lẻ có 18/37. Audit đếm sự hiện diện của đường dẫn. 33 hồ sơ có ứng viên ảnh đang chờ xét, 4 hồ sơ thiếu ảnh, 0 poster đủ quyền hiển thị. [Audit trước](../backend/eval/results/data_audit.2026-12-06.json) · [Audit sau](../backend/eval/results/data_audit.detail.json)

| Câu hỏi kiểm chứng | Phương pháp và kết quả |
|---|---|
| Bổ sung cách đọc thể lệ có làm hỏng các trường đã đánh giá? | Đọc lại 40 tài liệu held-out đã cache, gồm 11 trường hợp dương tính. Đọc thành công cả 40. Độ chính xác các trường cũ bằng lần chạy trước. Với quyết định nhận bài, precision 0,833 và recall 0,909 trên mẫu. Các trường tổng quan, giải và hướng dẫn vòng mới có kiểm tra từng trường hợp thực trên tập phát triển. Chưa có nhãn held-out riêng để ước lượng precision cho chúng. [Kết quả](../backend/eval/results/documents.detail-heldout.json) |
| Thể lệ chính thức bổ sung có làm thay đổi chất lượng tìm kiếm? | So sánh trước/sau khi thêm một PDF vào hồ sơ Asian Hackathon, cùng 37 slug, 36 truy vấn, ngày xếp hạng 30/11/2026 và mô hình embedding local. Hybrid MRR 0,962 và nDCG@10 0,834 ở cả hai lần. Việc làm mới vector cho các hồ sơ cũ diễn ra sau cặp phép đo này. [Trước](../backend/eval/results/search.detail-before-rulebook.json) · [Sau](../backend/eval/results/search.detail-after-rulebook.json) |
| Trợ lý trả lời đúng dữ kiện người dùng cần hay chỉ chọn đúng công cụ? | 11/11 ca phát triển đạt ở chế độ trực tiếp, gồm kiểm tra nội dung câu trả lời trên ba hồ sơ, hai liên kết cần so sánh, thiếu một hồ sơ và câu hỏi tiếp nối. Chạy bằng `python -m eval.detail_answers`. Chưa đo Gemini live hoặc chất lượng hội thoại mở trong đợt này. [Các ca và kết quả](../backend/eval/results/assistant.detail-direct.json) |
| Có đủ cơ sở để tự động giữ bài hoặc chấp nhận dữ kiện do mô hình đề xuất? | Replay đánh dấu 5/35 hồ sơ từng tự công bố là ấn bản cũ. Hàng đợi có 6 xung đột trường, trước đó có 4. Giữ chế độ shadow và dùng dữ kiện có bằng chứng. Chưa đo số phút kiểm duyệt hay tỷ lệ giữ nhầm trên mẫu độc lập. [Replay](../backend/eval/results/publication.detail.json) |
| OCR có đọc tốt nội dung tiếng Việt với công cụ sẵn có? | Windows OCR local chỉ có gói en-US. Trên ba dòng chữ thử nghiệm tương phản cao, nhận đúng 3/3 ngày và khớp nguyên văn 1/3 dòng. Hai dòng tiếng Việt sai dấu. Chưa đủ cơ sở bật OCR cho poster thực. |

**Hiệu năng.** Trên riêng Startup Challenge, 20 lần gọi ấm cho mỗi biến thể của cùng API. Phản hồi đầy đủ 41.921 byte, p50/p95 42,8/60,1 ms. Phản hồi mà trang công khai sử dụng 7.064 byte, p50/p95 29,1/39,4 ms. Phép đo toàn trang riêng trên bản build local, Edge, năm slug, ghi nhận một lần gọi detail mỗi lần render. API đầy đủ có trung vị 10 câu SQL khi ẩn danh, 15 khi đăng nhập. Trên 10 lượt chuyển trang, p50 phản hồi click 51,7 ms, p50/p95 hiện nội dung 152,5/211,7 ms. Cold LCP ẩn danh p50/p95 116/248 ms, CLS 0. Khi đăng nhập, CLS p95 là 0,035. Các trung vị điều hướng tăng so với lần đo lịch sử (30 và 119 ms). Chưa đo độ trễ production hoặc mạng di động thực. [Chi tiết phép đo](../backend/eval/results/web-perf.detail.json)

**Kiểm thử.** 183 bài backend, 20/20 bài E2E trên stack cô lập, frontend lint, typecheck, build production local và phạm vi Ruff của CI đều đạt. Ba trang thực đã được mở ở 1365×900 và 390×844. Hai biểu mẫu của Startup Challenge và bốn hạng giải InnoStartup hiển thị trên điện thoại, cả ba trang vừa chiều ngang. Đây là walkthrough của nhóm phát triển. Chưa tổ chức thử nghiệm với sinh viên độc lập.

### Kiểm chứng bổ sung hồ sơ dự thi

So sánh cùng 17 câu phát triển trên bốn hồ sơ local trước và sau khi cập nhật bộ trích xuất và bộ trả lời trực tiếp. Bản `425f2b0` với dữ liệu trước khi đọc lại PDF đạt 12/17. Bản cập nhật đạt 17/17. Sáu câu thêm kiểm tra giải và hồ sơ CTU, hai yêu cầu ở sơ khảo Asian Hackathon, biểu mẫu riêng, lịch dự kiến và trường hợp thiếu mốc. Đây là kết quả chung của cả dữ liệu và routing. Chạy lại bản mới bằng `python -m eval.detail_answers` trong backend. Chưa đo Gemini live hoặc dùng bộ câu hỏi này làm held-out. [Trước](../backend/eval/results/assistant.detail-dossier-before.json) · [Sau](../backend/eval/results/assistant.detail-dossier.json)

Đã chạy xem trước rồi cho worker xử lý lại hai tài liệu theo quy trình ingestion. Cả hai job thành công ngay lần đầu, không tạo hồ sơ mới. Số cuộc thi có yêu cầu bài dự thi tăng từ 1/37 lên 2/37. Lần chạy held-out gồm 40 tài liệu cho kết quả giống lần trước ở các trường cũ, không có lỗi tải. Bộ này chưa có nhãn riêng để đo chất lượng hồ sơ dự thi. Backend đạt 189 bài, E2E cô lập đạt 20/20 trên build production local. Lint và typecheck đạt. Hai trang local ở 390×844 giữ đúng số dòng nội dung và vừa chiều ngang.

### Protocol for independent catalog evaluation

Freeze the ingestion code before looking up evaluation editions. Select the first eligible distinct public calls from three independent organizer channels (Vietnamese university, international creative competition, and technical competition), up to two per channel. Select by publication order where a feed has dates and by organizer listing order otherwise. Keep discovery misses, redirects and fetch or parse failures in the denominator. Exclude editions in the initial catalog, the existing development examples and the previous assistant benchmarks. For each selected edition, record a source and label the available facts before submitting it to the pipeline. Mark unavailable or inapplicable fields separately. Run normal classification and resolution with no forced matching and no provider calls.

For each label, score exact or semantically equivalent, missing, contradicted, or unverified. Split coverage from grounded correctness. Score overview, eligibility, milestones, form, prizes, dossier, requirements per round, judging and date semantics separately. Record publication and duplicate outcomes, seconds spent checking documents, elapsed processing time, retries and explicit provider cost. Probe the read-only assistant with fact questions on the resulting records, including an unavailable fact, and count unsupported answers. Record any evidence gaps and the sample size. Keep this result fixed if later changes use these records for development.

### Kiểm chứng độc lập trên catalog mới

Chọn năm URL, gồm một trường đại học, hai đơn vị tổ chức cuộc thi ảnh và hai trang thử thách kỹ thuật. Ghi nhãn trước khi nạp và xử lý lần đầu bằng `python -m eval.catalog_unseen --out catalog.unseen.json`. Mỗi job dùng worker handler chuẩn, cache tải tắt, database PostgreSQL local riêng. Không ép ghép hồ sơ, không áp dụng vào catalog đang phục vụ. Đây là phép đo mẫu nhỏ do cùng nhóm phát triển gán nhãn, trước bản bổ sung bộ đọc cửa sổ nộp online của Toyama. [Nhãn cố định](../backend/eval/gold/catalog_unseen.json) · [Kết quả gốc](../backend/eval/results/catalog.unseen.json)

- **Đầu vào và xuất bản.** Đọc được bốn URL. Hackster lỗi HTTP 403 và vẫn tính trong năm ca. Có hai hồ sơ mới, một công khai (Sony Youth), một chờ duyệt (USSH). World Press Photo và Hack Club dừng ở hàng đợi. Chưa quan sát hồ sơ trùng trong năm đầu vào, cỡ mẫu chưa đủ ước lượng tỷ lệ trùng. Thời gian một job 5,20–11,55 giây, mỗi job một lần gọi. Có ba hồ sơ hoặc tài liệu cần rà soát, chưa bấm giờ công việc của người duyệt.
- **Dữ kiện.** 19 nhãn có giá trị nguồn, ba nhãn kiểm tra thiếu dữ kiện. So khớp chuỗi cho ra 3 khớp, 14 thiếu và 2 cần kiểm tra. Đối chiếu lại phát hiện một ca khớp chuỗi vẫn sai ngữ nghĩa. USSH đọc nhầm mốc chấm hồ sơ tháng 11 vào ngày bán kết tháng 12. Còn 2/19 nhãn có dữ kiện đạt sau kiểm tra, 14 thiếu, 3 sai hoặc thiếu một phần giá trị kỳ vọng. Một ca Sony đọc lẫn bảng giải vào điều kiện đối tượng, một ca giữ giờ GMT như giờ Việt Nam. Ba kiểm tra thiếu dữ kiện không có giá trị phát sinh. Các nhóm như giải theo hạng, bài nộp từng vòng và reconciliation từ thông báo đổi lịch vẫn thiếu ca dương tính độc lập đủ mạnh.
- **Trợ lý.** 4 câu hỏi được chấm. Ba hồ sơ chưa công khai, một câu trên Sony chạy được nhưng không có nội dung đạt. Trong ca chạy được không quan sát thấy dữ kiện bịa. Chưa thể suy ra tỷ lệ trả lời chính xác hay tỷ lệ bịa trên catalog. Chi phí suy luận bằng 0 vì dùng chế độ trực tiếp. Kết quả 17/17 trên bộ phát triển vẫn đạt, được ghi riêng.

**Hiệu năng và giao diện.** 20 GET ấm cho mỗi biến thể trên ba trang local. P95 API compact 24,1–32,2 ms, API đầy đủ 30,5–49,3 ms. Đã mở CTU, PHODAR, Toyama, New Media Writing và Ideas4Wood ở 390 px và 1365 px, không thấy tràn ngang. [Số đo](../backend/eval/results/catalog.perf.json)

**Regression.** Backend 201 bài đạt, gồm xác minh đúng ấn bản, giữ chỉnh sửa của người kiểm duyệt, nhận diện biểu mẫu và đọc múi giờ ở cửa sổ nộp trực tuyến. Một lần PHODAR ban đầu đọc năm 2027 thành một phần ngày tháng và ghi hạn sai. Worker đã sửa thành 01/01/2027 và đánh dấu giá trị sai là đã thay thế. Hai bài queue từng chạy lỗi vì job tức thời dùng giờ máy ứng dụng khi tạo và giờ PostgreSQL khi claim. Cả hai bước nay dùng giờ PostgreSQL cho job tức thời, với một test mô phỏng lệch đồng hồ. Frontend lint, typecheck, build production local và 20 E2E cô lập đạt. [Lịch sử claim và kết quả worker](../backend/eval/results/catalog.jobs.json)

### Historical functional suites

| Suite | Command | Result (2026-12-03) |
|---|---|---|
| 2026-12-06 | `pytest`, `npm run e2e` (isolated stack), ruff, eslint, tsc | Backend 169 passed (new: admin dashboard/operations/analytics access by role, event dedupe, bot and prefetch drop, staff flagged, no search text kept, worker heartbeat states, retention, review priority order, image relevance, source-level image permission scope and evidence, grant and revoke, publication risks and policy modes). End-to-end 20 passed (new: admin sign-in keeps the requested page, separate shell, axe scan of the dashboard, analytics definitions, sign-out; a student gets the 403 page and a 403 from the API). Lint and types clean |
| Backend, 2026-12-05 update | `uv run pytest` | 146 passed. New: the job lifecycle (dedupe while active, SKIP LOCKED claims from two sessions, backoff then dead, permanent failure, unknown kind, operator retry, stale locks requeued or buried, once-per-hour periodic jobs, pruning, `--drain`), pooler settings checked against `pg_prepared_statements`, e-mail delivered once after the response with the worker as retry path and links redacted, the GitHub OAuth callback outcomes. The harness now ignores `backend/.env` (a configured LLM had made one test fail on the developer machine) and refuses non-local database hosts |
| Backend unit and API tests | `uv run pytest` | 127 passed (112 before the completion update, 90 before the assistant update, 83 before the 2026-12-03 product update). New in the assistant update: empty rule lists are unknown, eligibility-first recommendations and "personalisation off", the assistant loop with a scripted provider, unknown tools and smuggled ids refused, injected source text stays data, provider fallback order and bounded rounds, OpenAI and Anthropic adapter parsing and error mapping (mocked transports), recruitment drafts for leaders only, role coverage access, role notes kept, team chat access, history from joining, idempotent sends and revocation, message reports, accepting an old invitation after a block or a disband, members-only teams never recommended to outsiders, CV field suggestions. New in the completion update: eligibility requirement and gap per rule and a verdict basis that is "verified" only when every met condition is, place fit and cold start in recommendations, context routing in the assistant, tool-less text generation, recruitment drafts per role with leader-typed preferences and conflict-safe saving, profile suggestions from own evidence, chat through join requests, removal and rejoining, poster rendering and serving. Covers extraction, matching optimality vs exhaustive, API security (IDOR, privacy, CSRF, rate limits), 4-way concurrent acceptance for 1 seat, and the ingestion pipeline |
| Lint | `ruff check`, `ruff format --check`, `eslint`, `tsc --noEmit` | clean |
| End-to-end, 2026-12-05 | same | 16 of 18 passed on the developer stack. Not regressions: the recruitment test expects the fixed template, but that stack had Gemini configured, so the draft was a model rewrite (its one extra sentence came from the team's work mode, a given fact); the journeys test's clean-up could not leave a team the fixture owner now leads after a demo recording. Run against a stack without an LLM provider and with fresh fixtures |
| End-to-end (Playwright, Edge) | `PW_CHANNEL=msedge npm run test:e2e` | 18 passed in 1.3 min (16 before the completion update; new: poster frame, header expand and collapse, reduced motion and a broken image; a role recruitment note drafted, edited, saved and kept through a roles edit), with the API started with `CONEXUS_RATE_LIMITS_ENABLED=false` as `playwright.config.ts` says (13 before the assistant update; new: the assistant answering from the database with real links and an axe scan, eligibility from a competition page, and two signed-in browsers chatting in one team room until one leaves). Earlier: the phone test goes through the filter sheet. Desktop: search and provenance, empty results, filters, axe WCAG 2.2 AA scans on 5 pages, registration → onboarding without GitHub, compose → optimise → invite → accept, protected pages. Pixel 7: menu, filters, signed-in pages without horizontal overflow |

### Đánh giá ngữ nghĩa ngày 07/12/2026

Mốc đối chứng là code sản phẩm tại `41c4537`. Năm URL cũ là tập phát triển. Mỗi cặp chạy dùng cùng SHA-256 khi tải thành công, database riêng, cùng nhãn và cùng nguồn được phép. Lỗi tải vẫn tính ở đầu cuối. Chấm lại theo quan hệ giữa chủ thể, hành động và thời điểm, không chỉ tìm chuỗi. Với overview, kiểm tra từng ý nêu mục tiêu, chủ đề hoặc hoạt động từ nguồn. Chỉ chấp nhận thay đổi khi sửa được lỗi đã gán nhãn, giữ nguyên các ca đúng và không sinh lỗi nghiêm trọng mới trên tập so sánh. Một lỗi bỏ điều kiện phủ định, ngoại lệ hoặc sai ngày vì lẫn hoạt động là đủ để loại phương án tương ứng. Chọn ấn bản độc lập và cố định nhãn sau khi chốt code sản phẩm. Tỷ lệ trên mẫu nhỏ chỉ mô tả mẫu.

Đơn vị trong bảng là **số dữ kiện khẳng định đúng trên số dữ kiện nguồn kỳ vọng**. Một hồ sơ chờ duyệt vẫn có thể có dữ kiện đúng trong hệ thống. Cột công khai bên dưới được kiểm riêng qua API. Nhãn do một người chấm, một số nhãn gồm nhiều thành phần bắt buộc. Các kỳ vọng “nguồn chưa nêu” được tính riêng. Bộ chấm tự động tìm các đoạn bắt buộc trong giá trị, nên cần đọc lại phạm vi điều kiện và vai trò ngày.

| Tập và thời điểm sử dụng | Đối chứng | Phương án thử | Giải thích |
|---|---:|---:|---|
| 5 nguồn đã biết | 2/19 | 10/19 | 4/5 lấy được nội dung. USSH có 3 dữ kiện đúng, World Press Photo 4, Sony 3. 7/19 truy cập được qua API công khai. 3 kiểm tra trường cần để trống đều đạt. |
| 6 nguồn độc lập sau phiên bản đầu | 1/22 | 1/22 | Đọc được AGU và PDF Quy Nhơn, đúng 1/11 dữ kiện trên hai tài liệu. 2 nguồn bị giới hạn robots, 2 trả 403. Hai nhãn âm FTU chưa kiểm được. |
| 4 nguồn bổ sung trước khi thay phương pháp | 1/13 | 1/13 | 2 HTTP 200, nhưng UIT chuyển đến trang chủ. Chỉ đọc được ấn bản UIA. Hai trường khớp chuỗi, một trường đối tượng lẫn lịch thi. Không có hồ sơ công khai. |
| Chạy lại hai nhóm trên sau khi dùng chúng để sửa | 1/22 và 1/13 | 3/22 và 2/13 | Kết quả phát triển với tùy chọn nhận đề xuất từ section. Sửa giới hạn mục ở UIA, đọc thêm hồ sơ nộp AGU và đối tượng Quy Nhơn. PDF Quy Nhơn bị giữ duyệt do tên lấy từ metadata tệp văn phòng. |
| **4 ấn bản mới sau khi chốt phiên bản cuối** | **1/16** | **1/16** | Cả cấu hình mặc định và cấu hình nhận section đều chỉ lấy đúng liên kết thể lệ Imagine Cup. Dữ kiện khẳng định công khai **0/16** ở cả hai bản. |

[Năm nguồn, trước](../backend/eval/results/semantic.dev.before.json) · [Năm nguồn, sau](../backend/eval/results/semantic.dev.v2.json) · [Nhãn nhóm sáu](../backend/eval/gold/semantic_holdout.json) · [Kết quả lần đầu](../backend/eval/results/semantic.independent.after.json) · [Nhãn nhóm bốn bổ sung](../backend/eval/gold/semantic_extension.json) · [Kết quả lần đầu](../backend/eval/results/semantic.extension.after.json) · [Nhãn cuối](../backend/eval/gold/semantic_final.json) · [Baseline cuối](../backend/eval/results/semantic.final.before.json) · [Ứng viên cuối](../backend/eval/results/semantic.final.after.json) · [Mặc định cuối](../backend/eval/results/semantic.final.default.json)

**Phân rã trên bốn ấn bản cuối**

| Tầng | Quan sát |
|---|---|
| Discovery và fetch | URL đầu vào do người đánh giá cung cấp. Chưa đo recall tìm nguồn. Một nguồn chặn robots, một nguồn lỗi DNS ở lần thử đầu. Job DNS còn lịch retry lúc kết thúc lượt đo. 10/16 dữ kiện nằm trong hai nguồn này. |
| Parse và extract | Hai trang đọc được. Trong sáu nhãn khẳng định trên Imagine Cup, thiếu overview, mở đăng ký, hạn, lịch vòng và giải thưởng. Thể lệ đúng. Trang Commonwealth đã đóng không phát sinh link đăng ký sai. |
| Phân loại và ghép ấn bản | Nhận ra một lời mời tham gia trên một trang loại này đọc được. Thông báo đóng cuộc thi được đưa vào hàng chờ với loại chưa xác định. Tạo một hồ sơ Imagine Cup, đã lập chỉ mục và chờ duyệt. Không có cặp tài liệu cùng ấn bản trong tập cuối để đo reconciliation hoặc tỷ lệ ghép sai. |
| Dữ kiện | Trên các nhãn khẳng định đã chấm, precision 1/1, recall 1/16, F1 khoảng 0,118. Khi có thông tin đầu vào, recall là 1/6. Các giá trị ngoài bộ nhãn chưa được chấm toàn bộ. Một liên kết đúng không đủ ước lượng rủi ro sai nghiêm trọng cho catalog. |
| Publication và Assistant | 0/4 nguồn tạo hồ sơ công khai, nên precision công bố chưa xác định. 0/3 câu có hồ sơ công khai để trả lời. Khi cung cấp riêng dữ kiện đã đối chiếu cho bộ định tuyến và phần sinh văn bản trực tiếp, 2/3 đạt. Câu hỏi đối tượng Tây Nguyên vẫn trả văn bản rỗng. Phép thử này chưa kiểm khối giao diện. |

Ở tập năm nguồn cũ, bộ phân loại thiếu tín hiệu mở/nộp bài tiếng Anh, tên trang trùng tên website làm mất tiêu đề Hack Club, và bằng chứng nguyên văn của Sony chứa cả phần giải thưởng tiếp sau đối tượng. Quyết định xuất bản dựa trên mức tin của nguồn không phát hiện việc lệch phạm vi. USSH nhầm lịch một hoạt động phụ trong ngoặc với lịch vòng chính. Việc giữ phạm vi của mục và đọc vai trò thời gian sửa các lỗi đã đối chiếu. Tập cuối vẫn thiếu phần tổng hợp khi nội dung giới thiệu, lịch và quyền lợi nằm rải trên trang. Chưa có cơ sở bật tự động xuất bản các đoạn overview, hồ sơ nộp hoặc tiêu chí chấm chỉ nhờ một heading.

**Phương pháp và quyết định.** So sánh rules của `41c4537`, rules có biên mục/thời gian và phương án cho phép nhận các mục ngắn đủ ranh giới. Mặc định lưu đề xuất mới ở `SourceDocument.extraction.section_candidates`. Kiểm tra đúng ấn bản, nguồn, hồ sơ được sửa tay và nội dung cập nhật vẫn thực hiện ở pipeline. Không chọn xóa điều kiện theo độ tương tự, vì từ “chỉ”, “hoặc” và ngưỡng 50% đổi phạm vi áp dụng. Chưa thử mô hình layout, embeddings để khử trùng hoặc Gemini trên các trường mới. Số liệu hybrid trước đây (precision 0,875 → 0,885, recall 0,808 → 0,885) thuộc chín trang và nhóm trường khác. Các heading có ích cho parser local, còn output đúng schema vẫn cần đối chiếu dữ kiện với nguồn. [Microsoft Document Intelligence](https://learn.microsoft.com/azure/ai-services/document-intelligence/prebuilt/layout) · [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output)

**Giao diện.** Ở bốn tổ hợp kích thước, theme và phiên đăng nhập trên Startup Challenge, phần điều kiện có một lần nêu đối tượng. Cả hai form nằm trong mốc mở đăng ký. Khi kích hoạt CTA bằng bàn phím, vị trí focus cách đỉnh khung nhìn 96 px. Sáu lượt mở ba trang khác không có tràn ngang hoặc anchor thiếu. E2E giữ năm điều kiện gần giống nhưng khác nghĩa. Catalog thật chỉ có một cuộc thi lưu `entry_forms` theo đối tượng, gồm hai form. Chưa có quan sát thực địa cho hồ sơ có đúng một `entry_forms` hoặc nhiều form thiếu cả hai ngày. [QA Startup](../backend/eval/results/semantic.visual.json) · [QA ba trang khác](../backend/eval/results/semantic.detail-layout.json) · [GOV.UK Details](https://design-system.service.gov.uk/components/details/)

**Tài nguyên.** Trên bốn tài liệu có SHA-256 trùng nhau, trung vị năm lần parse + extract ấm, tính bằng ms, lần lượt là USSH 31,14 → 32,95, World Press 49,07 → 39,68, Sony 139,09 → 112,26 và Hack Club 107,87 → 108,82. Đỉnh vùng nhớ Python đo riêng khoảng 0,21–1,72 MiB ở cả hai bản. Chưa đo RSS, bộ nhớ native và độ trễ trên production. P95 của 20 GET ấm mỗi trang trên ba trang local là 15,7–27,2 ms cho compact (4.209–7.436 byte) và 21,4–32,1 ms cho đầy đủ. Không có phép đo trước/sau payload trên cùng trạng thái dữ liệu. Các lượt đánh giá ngữ nghĩa dùng 0 token nhà cung cấp. [Timing gốc](../backend/eval/results/semantic.timing.before.json) · [Timing cuối](../backend/eval/results/semantic.timing.after.json) · [API local](../backend/eval/results/semantic.web-perf.json) · [Oracle](../backend/eval/results/semantic.oracle.json) · [Assistant hồi quy](../backend/eval/results/semantic.assistant.json)

Từ thư mục `backend` với PostgreSQL local, các lệnh sau tạo database đánh giá dùng một lần. Chọn thư mục cache riêng ở ngoài repository. Lệnh thứ hai đọc lại đúng các byte hoặc lỗi tải đã ghi trong lệnh đầu. Muốn tái hiện đối chứng lịch sử, chạy cùng harness với package `conexus` và migrations từ `41c4537`. Nguồn trực tuyến có thể đổi, bản lưu công khai chỉ chứa hash, nhãn và trích đoạn cần để kiểm.

```powershell
$cache = Join-Path $env:TEMP 'conexus-semantic-reproduction'
python -m eval.catalog_unseen --gold semantic_final.json --cache-dir $cache --out local.final.json
python -m eval.catalog_unseen --gold semantic_final.json --cache-dir $cache --paired-with eval/results/local.final.json --accept-sections --out local.candidate.json
python -m conexus.cli catalog-gaps --limit 6
```
