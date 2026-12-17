# Evaluation

All numbers below were produced on 2026-11-30 by the scripts in `backend/eval/`. Their raw output is in
`backend/eval/results/`. Read them with three caveats:

- **Labels are developer-made.** One annotator, no inter-annotator agreement. Gold files state their provenance
  in their headers.
- **Dev vs held-out.** Several rules were improved after looking at the first ("dev") sample. Dev numbers after
  those changes are optimistic. Where a fresh held-out set exists, it is the number to trust.
- **Synthetic where stated.** The matching benchmark uses generated people; skill sentences are written by the
  developer. No real-user outcome data exists yet.

For document replay set `CONEXUS_FETCH_CACHE_DIR` to the private frozen corpus. A missing page
is an error. Document and resolution scores print to stdout by default. Use a new output name to save a
run. `eval.semantic_dossier --reuse` never calls a model. New inference in the semantic dossier and LLM
benchmarks requires explicit `--call-model` and an unused output path. See the
[December 14 rehearsal](ingestion-rollout.md) for sample boundaries and limitations.

Run these commands from `backend/`.

```bash
uv run python -m eval.documents                      # dev sample, frozen pages only
uv run python -m eval.documents --gold documents_heldout.yaml
uv run python -m eval.fields --split archive
uv run python -m eval.semantic_dossier --split heldout --reuse semantic_dossier.heldout.final.json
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

### 9.1 Looking back on the real catalogue (2026-12-17)

`eval/recommendation_catalog.py` ranks every published competition (71) as if registration were open, for 12 invented
people (5 development, 7 test) with hand-made labels. It asks whether the right past calls would have been found; no
closed competition is ever shown as a recommendation. Three of the people are one student with a full profile, with
only a major, and with interests and a follow history.

| Method | Test nDCG@5 | Test P@5 | Test R@10 | Candidates found (test) | Dev nDCG@5 | Dev P@5 | Dev R@10 |
|---|---|---|---|---|---|---|---|
| Weighted score (2026-12-03) | 0.677 | 0.600 | 0.532 | 0.594 | 0.799 | 0.80 | 0.720 |
| Before this change | 0.751 | 0.686 | 0.655 | 0.717 | 0.776 | 0.80 | 0.720 |
| **Current** | **0.785** | **0.771** | **0.732** | **0.873** | **0.858** | 0.80 | **0.742** |
| Without neighbouring fields | 0.751 | 0.686 | 0.655 | 0.717 | 0.846 | 0.76 | 0.670 |
| Without main work first | 0.785 | 0.771 | 0.732 | 0.873 | 0.778 | 0.80 | 0.742 |

On the synthetic benchmark above the same change moves test nDCG@5 from 0.915 to 0.934, recall@10 from 0.967 to 1.0,
and development nDCG@5 from 0.767 to 0.786. No ineligible competition reached a top ten in any variant. Latency stays
at about 30 to 50 ms p50 per call, with no language model and no new query.

What changed: a field next to the person's own counts a little (0.35 against 0.7), the first role of a competition is
its main work (others count 0.8), and a large prize or an open team is no longer a reason by itself.

What it costs: the marketing profile drops from 0.969 to 0.679 (its content contest lists finance first), lists carry
about four more weak entries at the end, and diversity of the first five falls slightly (0.62 to 0.51 on test).

Tried and not kept: halving the topic score when no role fits (test nDCG@5 0.751 to 0.720 together with follows), and
learning fields from followed competitions (no gain, one profile worse).

Why a technology student still sees few calls: of the nine labelled for the full AI profile, three were open that day.
The catalogue held 35 open competitions, most of them photography, writing and design. Ranking cannot fix that.
One annotator, small sets: the comparison shows direction, not benefit for real students.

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

## 16. Evidence-grounded competition reading (2026-12-07)

`eval/semantic_dossier.py` with the gold file `eval/gold/semantic_dossier.json`: 22 cached competition pages (dev 5,
validation 12, held-out 5; one more page could not be fetched, DNS failure) and three personas (year-3 student at
HCMUS in TP.HCM, year-1 at HUST in Hà Nội, year-2 at TDTU). Model `gemini-3.5-flash-lite`, one structured-output call
per page plus at most one repair call when the overview is rejected. Every claim must carry a quote that is on the
page; `ingestion/semantic.py` drops claims whose quote is missing, whose date (day and month together), amount or
number is not in the quote, whose institution is not named on the page, or whose link is not one of the page's own
links. The model never decides eligibility: it only proposes conditions, which the deterministic engine evaluates.

Methods: **rules** (pipeline as before), **lead overview** (first paragraph, extractive baseline), **hybrid** (rules
plus the validated reading under `DEFAULT_POLICY`). The prompt was changed on dev and validation only (v1 → v2:
how to use "other" conditions); the held-out labels were written before its single run, with prompt v2 frozen.
Adoption gates, set before the held-out run: zero false "eligible", no more false "ineligible" than the rules,
deadlines no worse than the rules, at least 70% of overviews publishable with no factual error on reading, no wrong
links.

| | Rules | Hybrid |
|---|---|---|
| Overview publishable, dev / validation / held-out | 2/5, 0/12, 1/5 | 5/5, 11/12, 5/5 |
| Overview coverage of labelled points (lead baseline 0.48 / 0.50 / 0.55) | 0.27, 0.02, 0.20 | 0.95, 0.79, 1.00 |
| Eligibility (persona × page) correct, validation | 16 of 36 | 27 of 36 |
| False eligible / false ineligible, validation | 0 / 2 | 0 / 0 |
| Eligibility correct, held-out | 7 of 15 (2 false eligible, 6 unknown for want of a source rule) | 15 of 15 |
| Deadline correct, held-out | 4 of 5 (1 wrong) | 4 of 5 (same wrong one, now a review item) |
| Round recall, validation / held-out | 0.40, 0.33 | 1.00, 1.00 |
| Registration link recall, validation / held-out | 0.00, 0.33 | 0.75, 0.67 |
| Prize tiers exactly right, validation | 0 of 6 | 5 of 6 |

Remaining "unknown" answers in the hybrid are conditions a profile cannot decide (alumni status, nationality,
"any field of study" wording); they are shown as "Cần tự đối chiếu" with the organiser's wording, not as failures.

What the held-out run found, reported as is:
- **Deadlines failed the gate as first configured** (`dates: "fill"`): on one page the reading supplied a deadline
  the rules did not have, from a participation window the labels leave unset. Following the gate, dates are no
  longer taken from the reading (`dates: "off"`): a reading-only deadline or a disagreement with the rules becomes a
  moderator review item (`deadline_suggestion`, `deadline_disagreement`). Re-scoring the stored answers under the
  final policy, with no new model calls (`--reuse`), gives the table above (`semantic_dossier.{split}.final.json`).
- One round date was attached to the wrong event (a topic-announcement date read as a regional final); the quote
  contains the date, so the validator cannot catch it.
- Two overview sentences are imprecise on manual reading (voting "through an online system" where the page says the
  fan page; "distant contestants" generalised from finalists in TP.HCM). No invented names, amounts or dates.

Corrections found later on the live catalog, re-checked on all three splits without changes to their scores:
day and month must now appear together in a quote, link markers (`[L2]`) are stripped before matching a quote, and
site-internal links (Cloudflare `/cdn-cgi/` e-mail protection) are not registration links.

Artifacts: `semantic_dossier.dev.v1.json`, `dev.v2`, `dev.v4`, `validation.json` (v1), `validation.v2`–`v4`,
`heldout.json` (the single held-out run), `*.final.json` (re-scored under the final validator and policy).
Cost of the benchmark runs: roughly 60 calls, about 0.2 M input and 0.15 M output tokens.

### On the local catalog through the worker

`catalog.enrich` (scheduled daily when `CONEXUS_SEMANTIC_READING=on`, or `python -m conexus.cli catalog-gaps`) chose
documents of live competitions, the worker re-read them through `document.process`, and `reconcile` kept every
moderator and organiser value. 26 documents were read (29 provider calls, 6 transient "unavailable" failures retried
after the 2-hour window; 62 k input and 43 k output tokens for the stored readings). 3 catalog runs and 136
document jobs succeeded, none failed. Coverage of the 38 visible competitions (`catalog.semantic.before.json` →
`catalog.semantic.after.json`): grounded overview 0 → 11 (any overview 8 → 16), milestones 8 → 15, round details
2 → 9, registration resource 19 → 23, deliverables 4 → 12, judging 1 → 3, prize breakdown 0 → 11, structured
eligibility 23 → 26, alternative audience groups 0 → 2. Deadlines unchanged at 34 (by policy).

Two problems surfaced on the live run and were fixed before the counts above were taken:
- The first readings filled 3 deadlines (under the earlier `fill` policy) and took 2 Cloudflare e-mail links as
  registration links; with those, 5 competitions moved from review to published. All five were returned to review
  through the admin API (audited), the values were withdrawn by re-validating the stored answers, and a link found
  only by the reading can no longer satisfy the auto-publication rule (`link_from_reading`).
- A rules PDF discovered through a competition's own link resolved to a new record with a letterhead title. That
  record (never public) was archived through the admin API, and a linked document must now resolve to the
  competition that links to it, or it goes to review (`linked_document_identity`).

Regression checks after the run (`search.2026-12-07.json`, `recommendation.2026-12-07.json`): search hybrid MRR
0.925 and nDCG@10 0.816 (0.887 and 0.801 on 2026-12-06); recommendations unchanged (dev nDCG@5 0.767, test 0.915,
no ineligible competition in any top 10).

## 17. Opening a competition: intent prefetch and a delayed status (2026-12-09)

Same method as section 12 (`npm run e2e -- --perf`, production build, isolated stack, Edge, medians of 10 runs),
before (`b758e9c`) and after, at 0 and +400 ms added to every API request. "After a 300 ms rest" is a new scenario
in `scripts/perf.mjs`: the pointer rests on the card for 300 ms before the click, as it does before most real
clicks (a scripted click alone moves and presses at once). Results: `backend/eval/results/web-perf.2026-12-09.json`.

| p50 (p95) | Cold LCP | CLS | Click → feedback | Click → content | After a 300 ms rest → content |
|---|---|---|---|---|---|
| Before | 140 (256) ms | 0 | 38 (57) ms | 124 (166) ms | 120 (155) ms |
| After | 140 (276) ms | 0 | 53 (63) ms | 125 (170) ms | 70 (95) ms |
| Before, +400 ms | 528 (644) ms | 0 | 43 (82) ms | 875 (918) ms | 859 (875) ms |
| After, +400 ms | 516 (668) ms | 0 | 39 (61) ms | 866 (891) ms | 249 (346) ms |

Resting on a card for 80 ms (or focusing it, or touching it) prefetches that one page in full, so with a distant
database the page is on screen about 610 ms sooner after the click; a scripted click with no rest is unchanged, as
expected. Feedback stays within one frame of before (two baseline runs gave 38 and 43 ms). Cold loads are unchanged
(no loading boundary), JS +1.1 KB compressed. A navigation still pending after 0.45 s shows "Đang mở cuộc thi…"
with the animated mark (`e2e/discovery.spec.ts` checks that it shows for a held request and is never painted on a
local navigation). Lab numbers on one machine.

## 18. Real posters, the poster band and motion (2026-12-09)

**Activation on the catalogue** (counts, not a sample; details in architecture.md, "Source previews"). 58 image
candidates, none shown before. The automatic check passed 28; the worker fetched and copied 27 (one waited on a job
left locked by a restart and ran after the stale-lock sweep). A look at each of the 27 found one wrong (a museum's
logo), removed. Of the 30 left to a person, 15 were accepted after looking at them, 10 removed, 5 left. Shown: 42
competitions, 31 of the 47 live ones. The first worker run found that the crawler's content-type allowlist refused
every `image/jpeg`, so no poster had ever been copied from a live server before; the tests had replaced the fetch.
Storage: 42 thumbs (480 px) average 19 KB, at most 38 KB; 42 large copies median 54 KB; 3.6 MB in all. 40 of the 42
are landscape (mean 1.87:1).

**Pages, before and after.** Same production build and data; "before" hides the source previews in the isolated
copy (`npm run e2e -- --perf --no-posters`), which is what students saw before. `scripts/perf.mjs` gained a Discover
cold-load scenario (laptop 1366x860 at 1x, phone 390x844 at 3x). Medians of 10 runs (p95 in brackets). Results:
`backend/eval/results/web-perf.2026-12-09-posters.json`.

| | Discover LCP, laptop | Discover LCP, phone | Discover images | Detail LCP | CLS | Click → content | After a rest → content |
|---|---|---|---|---|---|---|---|
| Before | 136 (192) ms | 132 (148) ms | 0 | 108 (244) ms | 0 | 128 (153) ms | 66 ms |
| After | 140 (208) ms | 132 (136) ms | 13 / 257 KB laptop, 2 / 47 KB phone | 116 (372) ms | 0 | 158 (277) ms | 86 ms |
| Before, +400 ms | 568 (628) ms | 540 (572) ms | 0 | 528 (688) ms | 0 | 867 (904) ms | 257 ms |
| After, +400 ms | 564 (984) ms | 552 (944) ms | same | 544 (980) ms | 0 | 870 (897) ms | 329 ms |

- The poster is now the largest element on Discover and on a detail page with one, so LCP waits for a small image:
  the medians move by 0-16 ms; the p95 grows when the API is slow (+400 ms also applies to the poster endpoint).
- CLS was 0.007-0.015 on the first measurement with posters: an image without a known size grew from a point as it
  loaded. The API now sends the thumb's size and the image gets its exact box first (container query units); CLS is
  0 again. Cards load the 480 px copy only; the large copy is requested only when a poster is opened.
- The poster move costs about two frames: from React starting the view transition to the new page in the DOM took
  32-50 ms (12 runs, temporary instrumented spec; the same with the page root left out of the transition). That is
  the rise in "after a rest → content". Click feedback is unaffected (it is painted before the navigation). The move
  plays only when the page renders in one commit; there is no artificial delay or minimum duration.
- JS: +1.0 KB compressed against section 17's build. Discover makes 13 more requests on a laptop (the posters).

**Back to Discover** (`e2e/motion.spec.ts`): same document, scroll within 40 px of where it was, the filter and page
kept, and no request for the list (served by the router cache). It needed no change.

**Watching a competition** flips at once and is undone with the error when the server refuses (tested with a held,
then failing, request).

## 19. Signed-in pages, reliability and the assistant panel (2026-12-10)

`npm run e2e -- --perf`, production build, isolated stack, Edge, local. `scripts/perf.mjs` gained cold loads of
signed-in pages: a new browser context per run (an empty cache, so script bytes are a first visit's), data ready =
the last `/api/` response (posters excluded). "Before" is the `origin/main` build (3fa8d46) measured on the same
corpus as the two "after" runs; the isolated database is rebuilt from the development corpus on every run, and the
corpus had grown since an earlier baseline, which alone moved `/` by about 20 ms. Medians of 8 runs (p95 in
brackets). Results: `backend/eval/results/web-perf.2026-12-10-maturity.json`. Localhost only: it says nothing
about production latency.

| Page | Data ready, before | after (two runs) | LCP, before | after | CLS | JS compressed | API requests |
|---|---|---|---|---|---|---|---|
| `/` | 329 (431) ms | 349 (459), 375 (445) ms | 268 ms | 272, 296 ms | 0 → 0 | 333 → 263 KB | 2 → 2 |
| `/me/teams` | 180 (205) ms | 194 (215), 190 (216) ms | 200 ms | 220, 220 ms | 0 → 0.001 | 322 → 252 KB | 4 → 5 |
| `/me/skills` | 233 (251) ms | 269 (275), 247 (302) ms | 192 ms | 280, 260 ms | 0.102 → 0 | 326 → 345 KB | 7 → 7 |
| `/me/invitations` | 179 (187) ms | 184 (188), 181 (219) ms | 204 ms | 208, 208 ms | 0 → 0 | 322 → 252 KB | 4 → 4 |
| `/assistant` | 180 (215) ms | 190 (203), 206 (270) ms | 96 ms | 84, 88 ms | 0.009 → 0.009 | 333 → 264 KB | 3 → 3 |

- Scripts: Turbopack had put React Flow in a chunk with the React Compiler runtime, so every page downloaded the
  graph library. It is now imported only by the graph canvas. Every page except the skill profile is about 70 KB
  lighter, with the assistant launcher included (the panel loads on first use and is not in these numbers). The
  skill profile is 20 KB heavier because its canvas now arrives as a separate chunk.
- `/me/skills` no longer jumps (CLS 0.102 → 0): it draws once skills and suggestions have both arrived, with a
  skeleton of the final size. The cost is a later largest paint (+70-90 ms), which was accepted over the shift.
- `/me/teams` asks for one more thing (the person's interests, for "Đang tìm đội") in parallel, and draws teams and
  applications together; about +10-20 ms.
- `/` differs by +20-45 ms at the median with overlapping p95 across runs; not distinguishable from noise at 8 runs.
- Long tasks over 50 ms: none on any of these pages, before or after. Click to feedback on a competition card:
  54 → 38 ms; to content: 145 → 145 ms.
- Signed-in API (20 warm calls each): the same SQL statement counts as before for all nine endpoints; medians within
  ±3 ms. `GET /api/me/teams` now loads its overview in 8 statements whatever the number of teams (before: 5, 13 and
  27 statements for 1, 5 and 12 teams with no applications; `tests/test_my_teams.py`).

**Assistant with page context** (live, one question, Gemini, development stack): asked on Startup Challenge 2027
"Mình có đủ điều kiện tham gia không?", it called the eligibility check for that competition and answered without
asking which one; before the server read the descriptor, the same question got "bạn quan tâm cuộc thi nào?".
Automated: the panel keeps the page scroll, takes focus and returns it to the launcher, sends only
`{kind, slug}`, keeps the conversation across navigation and clears it on a change of account
(`e2e/assistant.spec.ts`, `e2e/session.spec.ts`, `e2e/mobile.spec.ts`); the server ignores a competition that is
not visible and a team the asker is not in, and rejects descriptors carrying text (`tests/test_assistant.py`).

## 20. Missing facts on open competitions (2026-12-17)

Question: of the competitions a student can still act on, which facts does CoNexus lack, and does the source state them?
72 live pages behind those competitions were fetched once and read. Most gaps were reading gaps: the sign-up link sat
behind "Đăng ký tham dự TẠI ĐÂY" (only the anchor text was considered), prizes were in EUR, JPY or RMB or listed under
a heading, the date of a round was on the line below its name. One value was wrong, not missing: "cá nhân hoặc nhóm,
tối đa 30 thành viên" was read as individual entry only.

The new rules (`conexus/ingestion/stated.py`) were run by the real worker on a copy of the local database
(`document.reread`, no model call), so pages that had not changed were read again too.

| Open competitions without | Before | After |
|---|---|---|
| Sign-up link | 12 of 34 | 3 |
| Prize | 16 | 6 |
| Poster | 15 | 8 |
| Organizer | 5 | 2 |
| Team size | 29 | 27 |
| Rounds | 27 | 25 |
| Category | 5 | 6 (two wrong ones removed) |

- 81 of 82 pages re-read in 7 min 53 s; one page is gone (HTTP 404). A second plan queued nothing new, values entered
  by moderators were identical before and after, and nobody was notified of a corrected reading.
- Labelled sets: `eval.fields` registration links went from 6 to 9 of 12 found, precision stays 1.0. No other figure
  of `eval.documents` (both sets), `eval.fields`, `eval.topics` or `eval.resolution` moved. No set was relabelled.
- The rules were written while reading about 19 of the 72 pages. Each new value on the others was then checked against
  its quoted sentence by the same person, so this is a check of precision, not an independent held-out measurement.
- Team size and rounds stay missing mostly because the pages do not state them (photo and writing contests). Missing
  stays missing: nothing is filled by assumption.
- Posters: all 15 had a candidate image, 13 waiting for a moderator because the file name said nothing. Seven came from
  one design file an editor keeps exporting ("...-16", "...-18"); all seven are the competitions' posters when looked
  at. The rule needs three or more such files. The rest still wait for a person, one of them an AI illustration.

## 21. Đọc sâu hồ sơ, 17/12/2026

So sánh với `6db887c` trên cùng nội dung. Tách ca video, các ví dụ đã dùng khi viết luật và
MIC VÀNG CTU khỏi điểm kiểm tra. Dùng 5 bài thật từ Ybox, PTIT và Khoa học trẻ, cùng 6 mẫu
kiểm soát tự tạo bằng tiếng Việt và tiếng Anh. Phần kiểm tra được giữ riêng khi viết luật.
Một số cuộc thi đã có trong catalog trước đợt này. Người triển khai tự gán nhãn và chấm,
chưa có người thứ hai kiểm tra. Sau khi sửa đơn vị điểm dựa theo ngôn ngữ cột, kết quả
phát lại trên các mẫu giữ riêng vẫn giống lần đo đầu.

Chấm 64 thành phần có thể tìm thấy trong 32 cặp tài liệu và trường. Một mốc cần đúng
hoạt động và ngày, một hạng giải cần đúng tên, số lượng và quyền lợi khi nguồn nêu.
Một tổng quan đúng chủ đề nhưng thiếu hình thức trắc nghiệm bị tính sai. Precision lấy
số đúng chia số đã trả, recall lấy số đúng chia số nguồn có nêu. Chỉ tính đủ trường
khi khôi phục đủ mọi thành phần đã gán nhãn của trường đó. Hai mẫu không nêu dữ kiện
hoặc nêu hai hạn mâu thuẫn đều không sinh mốc. Điểm này chỉ xét 5 nhóm thông tin.

| Phương án | Precision | Recall | Trường đủ |
|---|---:|---:|---:|
| Luật ở `6db887c`, không gọi mô hình | 5/5 | 5/64 | 2/32 |
| Luật cũ và đọc bổ sung | 27/27 | 27/64 | 12/32 |
| Thêm Gemini cho mô tả thiếu | 33/34 | 33/64 | 17/32 |
| Phát lại cùng câu trả lời qua bộ kiểm tra Semantic cũ | 30/32 | 30/64 | 14/32 |
| Mô phỏng giữ trường cũ đã có rồi điền phần trống bằng luật mới | 43/45 | 43/64 | 20/32 |

Hai dòng cuối chỉ là đối chiếu ngoại tuyến. Đầu vào của mô hình là ngữ cảnh đã lọc,
không đo một lần chạy độc lập của worker cũ với prompt gốc. Kết quả mô phỏng không phải
số liệu xuất bản. Bộ cũ giữ được nhiều hạng giải dạng danh sách hơn, nên tiếp tục chạy
trước bước bổ sung. Bảng sau ghi số thành phần đúng trên số có thể lấy với từng cách đọc.

| Nhóm | Luật cũ | Luật bổ sung | Thêm Gemini | Precision khi thêm Gemini | Trường đủ khi thêm Gemini |
|---|---:|---:|---:|---:|---:|
| Tổng quan | 1/9 | 1/9 | 5/9 | 5/6 | 5/9 |
| Yêu cầu nộp | 3/17 | 12/17 | 12/17 | 12/12 | 3/7 |
| Chấm điểm | 0/15 | 8/15 | 10/15 | 10/10 | 5/6 |
| Mốc thời gian | 1/11 | 4/11 | 4/11 | 4/4 | 3/6 |
| Hạng giải | 0/12 | 2/12 | 2/12 | 2/2 | 1/4 |
| Ybox, danh sách | 3/24 | 3/24 | 7/24 | 7/8 | 3/12 |
| PTIT, bảng tuần và tháng | 1/12 | 1/12 | 1/12 | 1/1 | 1/4 |
| Khoa học trẻ, thông báo ngắn | 0/1 | 0/1 | 0/1 | — | 0/1 |
| PDF văn bản tiếng Anh | 0/7 | 6/7 | 6/7 | 6/6 | 3/4 |
| FAQ JSON-LD tiếng Anh | 0/6 | 5/6 | 6/6 | 6/6 | 3/3 |
| Bảng HTML tiếng Anh | 0/7 | 6/7 | 6/7 | 6/6 | 3/4 |
| Đoạn văn tiếng Việt | 1/7 | 6/7 | 7/7 | 7/7 | 4/4 |

Trên bài thật chỉ thu được 8/37 với nhánh đọc bổ sung có Gemini, còn mẫu dựng đạt
25/27. Lịch theo tuần, tiêu chí nằm sau heading và giải thưởng viết rải rác còn thiếu.
Lần gọi PTIT báo lỗi. Không suy rộng kết quả của mẫu dựng sang toàn catalog.
27 tài liệu cũ còn lại sau khi loại trùng catalog có cùng kết quả hồi quy trước và sau,
kể cả một hạn bị suy ra sai từ trước. Chưa kiểm chứng OCR cho PDF quét.

Trung vị thời gian đọc 11 tài liệu lần lượt là 44 ms, 53 ms và 6,58 giây cho ba phương án đầu.
Trên cả đợt thử, gồm pilot, bản sao, đánh giá và local, có 27 lần gọi hoặc thử gọi, 5 lỗi.
Các phản hồi có usage ghi 42.503 token vào và 33.721 token ra. Giá trị tương đương khoảng
0,097 USD theo [giá Standard của Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite).
Chưa kiểm tra hóa đơn, token của lượt lỗi hoặc giá theo hạn mức thực tế.

Trên PostgreSQL local, 4/99 hồ sơ thay đổi. Trong 37 hồ sơ đang hiển thị, số hồ sơ có
tổng quan tăng từ 23 lên 27, yêu cầu nộp từ 16 lên 19, có lịch từ 12 lên 14 với tổng
số mốc từ 21 lên 27. Có cơ cấu giải từ 11 lên 12, tiêu chí từ 3 lên 4, quy mô đội từ
17 lên 18. Giữ 30 poster, 33 hồ sơ có URL hoặc biểu mẫu, các ngày chính và trạng thái.
Đã kiểm tra 37 phản hồi API và 7 trang bằng Chromium. DIDIMDOL gặp lỗi nhà cung cấp
cả lần thử lại, không điền kết quả từ bản sao.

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
