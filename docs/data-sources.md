# Research: products, data sources and access policy

Research was done on 2026-11-29/30. Pages were read with automated fetches that respected robots.txt. Sources
that refused automated reads were not retried by other means.

## Products studied

| Product | What it does | Taken into CoNexus | Avoided |
|---|---|---|---|
| **Youth+** (youth.com.vn): competition list and "Ghép đội" | Flat list of competition posts with a deadline countdown. Team posts show "1/4 người" and a deadline. Contact details appear only after both sides agree | Deadline countdown wording. Contact details released only by mutual consent (connections, team membership). Team slots as "n/m" | A list that mixes events with competitions; free-text posts with no structured eligibility, team size or location; manual browsing instead of matching |
| **Ybox** (ybox.vn/cuoc-thi) | Largest Vietnamese aggregator of student competitions. Clickbait headlines ("Cơ hội nhận 30.000.000 VNĐ tại cuộc thi '…'") | Used as an *aggregator* source: titles are normalised to the real competition name, and official sources outrank it | Treating aggregator copy as authoritative |
| **HackerMate** (hackermate.in) | Teammate finder for hackathons, with a "skills the team needs" coverage bar and ranking reasons | Coverage per required skill, a plain-language reason for every suggestion, and an evidence review before inviting | Self-declared skill tags as the only signal; unverified GitHub "language" stats |
| **SpringWave** (springwave.io.vn) | Vietnamese student-event portal with QR attendance and verifiable certificates; a community tab for finding teammates | Verifiable evidence is worth more than claims (the evidence-strength ladder) | Interest quizzes as the matching basis |
| **Devpost** participants page | Participants mark themselves as looking for a team and message each other | Opt-in pool visibility per competition | (Devpost data itself is not used; see below) |
| **SkillConnect** (GitHub, no licence) | Concept reference for skill-based matching | Idea only, no code | Mapping repository language bytes to role percentages |
| **ESCO** | European skills/occupations taxonomy | Evaluated | Too generic for student competitions, and no Vietnamese labels; the CoNexus taxonomy is original |

What CoNexus does differently, and none of the products studied do:

- Every competition fact carries its source, evidence and check time; unknown values stay unknown.
- Eligibility is computed per student and per team.
- Skills come from evidence with stated strength.
- Team composition is optimised with an explainable objective that the user can steer.

## Access policy

- **robots.txt allowing access is not a licence to reuse content.** CoNexus stores facts, a short evidence quote
  per field and a link back. It does not republish article text (`text_retained=false` for third-party pages).
- HTTP 403/429 or anti-bot responses are final. There are no workarounds: no header spoofing, proxies, cookies,
  personal accounts or CAPTCHA solving.
- Crawl delay is the larger of robots.txt `Crawl-delay` and the registry delay (5–10 s), applied per host.
- No profile is ever created from GitHub or social media for someone who has not registered and opted in.
- **Images follow the same rule.** A poster found on a page is only a candidate for a moderator. It is shown once
  the organizer provides it, or a moderator records that the owner permitted its use. Among the first 38
  candidates were press photos (for example from thanhnien.vn), which may not be reused just because they
  illustrate an article.

### Decisions on specific sources

| Source | Decision | Evidence |
|---|---|---|
| **Facebook groups and pages** | `prohibited`. Organisers and users may submit posts they are entitled to share | Meta Automated Data Collection Terms (effective 7 Oct 2024), §2: no automated collection "without first obtaining Meta's express written permission". Crawlers and scrapers are expressly covered |
| **Brave Search API** (considered for discovery) | Not enabled | Terms §3(b)(i) bar storing, caching or building a database of results "other than transient storage". At most a transient discovery hint would be allowed, and it would need a paid key |
| **Devpost** | `manual_only`. Individual hackathons are added by URL submission | `devpost.com/terms` returned HTTP 403 to automated reads. The listing API is undocumented, and calling it was blocked by this environment's safety policy |
| **Kaggle** | `manual_only` | Terms page is rendered by JavaScript and could not be read. The official API needs a user key |
| **brandsvietnam.com community** | `manual_only` | robots.txt allows topics, but pages answer 403 to automated clients |
| **thitruongtaichinhtiente.vn** | `manual_only` | Same: 403 for automated clients |

## Source registry (22 sources)

| Type | Sources | Access |
|---|---|---|
| Aggregators | Ybox — Cuộc thi, Youth+ — Cuộc thi sinh viên | HTML listing, 6 s delay |
| TDTU CECS | University entrepreneurship centre | Daily, capped public homepage listing filtered by title and same-host announcement path. [InnoStartup announcement](https://cecs.tdtu.edu.vn/node/2900) |
| For Green Future Foundation | Organizing foundation | Curated public rulebook, matched to the existing 2026 edition. [Competition announcement](https://foundationforgreenfuture.com/en/launch-of-the-asian-hackathon-for-green-future-2026/) |
| News (education sections) | Thanh Niên, VnExpress | RSS |
| Universities / hubs (RSS) | UIT CTSV (crawl-delay 10), UEH Institute of Innovation, USciHub, FPT University | RSS |
| Universities (manual official domains) | VHU, HCMUTE, HCMUT, HCMUS, RMIT Vietnam, HaUI, CTU | Per-URL fetch of announced pages and PDFs (official tier) |
| Restricted | Devpost, Kaggle, Facebook, Brandsvietnam, Thị trường Tài chính Tiền tệ | Manual submission only / prohibited |

The registry file (`backend/conexus/data/sources.yaml`) records each source's permission, with a dated note, its
reliability tier and its update interval. Moderators can pause a source or trigger a sync from the admin console.

## Coverage at hand-over (2026-11-30)

| | Count |
|---|---|
| Documents fetched (excluding user submissions) | 199 of 255 discovered (the rest were filtered by title before fetching, or failed) |
| Classified as competition calls | 51 (+2 updates; 22 uncertain, sent to review) |
| Competitions after deduplication | 45: 31 published, 14 awaiting review |
| Competitions listed as active (open, closing soon, upcoming or undated) | 22 |

This is **below the 50–100 active competitions the brief aimed for**, for three reasons:

1. The reachable open sources are dominated by news: the VnExpress and Thanh Niên education feeds supply 103 of
   the 196 fetched feed pages, and almost none of them are competition calls.
2. University feeds rarely carry competition calls.
3. Two promising aggregators refuse automated clients.

The scheduler keeps re-syncing sources, so coverage grows over time. The largest improvements would come from
organiser accounts (the claim flow exists), user submissions, and written permission from Devpost or Ybox, which
the owner would need to request.

## Reviewed official sources for existing editions

`backend/conexus/data/catalog_sources.json` pairs individually reviewed URLs with existing edition slugs. From `backend`, run `python -m conexus.cli enrich-catalog conexus/data/catalog_sources.json` on the local database. The worker checks the publisher, identity cue and redirect destination. Fetches bypass cached bytes. The selected scope stays on the document for subsequent processing. Cases that cannot be matched go to review. Source scans and the catalog audit record HTTP or robots restrictions.

The CTU final report uses a short reviewed excerpt because the university site returned 403 to the crawler. The worker records the article URL and labels the input as a reviewed excerpt. Image permissions and text retention follow the source policy.

### Linked official rules and local catalog replay

For an open or upcoming edition with missing overview, deliverables or judging criteria, a resolved page from an active registered official source can supply one rules link on the same domain. The worker checks the destination, the parent document, the edition year near the identity text and conflicting years in the link before merging. The parent content hash bounds repeat discovery. The fresh child fetch uses the normal source policy. A wrong edition goes to review. A successful download can produce zero accepted fields.

From `backend`, run `python -m conexus.cli catalog-gaps --limit 6` to preview a local batch. Add `--apply` to enqueue it. Cached replay requires the original bytes, a published single-source edition and preserved manual edits. Ambiguous new section proposals remain attached to the document for inspection. The paired experiments record the response hash and the fetch outcome so refused requests count in end-to-end results. [Operational examples](../backend/eval/results/semantic.worker.json) · [Evaluation](evaluation.md#đánh-giá-ngữ-nghĩa-ngày-07122026)
