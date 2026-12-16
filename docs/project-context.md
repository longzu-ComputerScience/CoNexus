# CoNexus — Project Context (cho coding agent)

Khảo sát ngày 16/12/2026, nhánh `ux-ui` tại `448722c` (đi trước origin 1 commit). Nội dung dưới đây lấy từ việc đọc README, `docs/architecture.md`, `CLAUDE.md`, các file manifest, CI và cấu trúc mã. Chưa chạy build hay test.

## 1. Mục tiêu
Nền tảng tiếng Việt cho sinh viên: khám phá cuộc thi được thu thập từ nguồn thật (mỗi trường dữ liệu có nguồn, câu trích dẫn và thời điểm; nguồn không nói thì để trống), kiểm tra điều kiện dự thi, theo dõi hạn, lập đội, tìm đồng đội theo mức bằng chứng kỹ năng, có trợ lý AI và cổng quản trị/ban tổ chức.
Hành trình chính: Discover `/` → chi tiết `/competitions/[slug]` → form của ban tổ chức **hoặc** luồng tìm đội.
Production: https://conexus-pro.vercel.app. Giấy phép: **không phải mã nguồn mở**.

## 2. Kiến trúc
```
Browser ──► Next.js 16 (SSR + SWR) ──/api/* rewrite──► FastAPI ──► PostgreSQL 16 (+pgvector, pg_trgm, unaccent, citext)
                                                                      ▲
                       worker (python -m conexus.worker): hàng đợi job là bảng Postgres (SKIP LOCKED) + scheduler
```
- Browser chỉ gọi web origin. `next.config.ts` rewrite `/api/*` sang `CONEXUS_API_INTERNAL_URL` (mặc định `127.0.0.1:8010`), nhờ vậy cookie là first-party và API không mở CORS.
- **Backend quyết định** điều kiện dự thi, xếp hạng, phân quyền, trạng thái cuộc thi và dữ liệu nào được công khai. Frontend không tự suy ra các quyết định này.
- API ghi job vào Postgres rồi trả lời ngay. Worker xử lý `source.sync → document.process → competition.reindex → notify.changes`, `github.analyze_repo`, `reminders.deadlines`, `email.send`, housekeeping. Không dùng Redis hay Celery.
- Deploy: Vercel (web và API là hai service, xem `vercel.json`). Worker chạy qua GitHub Actions `worker.yml`, **đang tắt trên production**. Production cũng chưa bật LLM đọc trang và chưa có SMTP.

## 3. Cấu trúc thư mục
| Đường dẫn | Nội dung |
|---|---|
| `backend/conexus/api/` | Router FastAPI: `auth, competitions, teams, me, social, assistant, admin, organizer, github, insights, reference`; `deps.py` chứa `optional_user`, `current_user`, `verified_user`, `require_role`, `audit` |
| `backend/conexus/{ingestion,competitions,search,matching,skills,assistant,services,models}/` | Pipeline thu thập (classify/extract/reconcile/resolve/semantic), nghiệp vụ cuộc thi, tìm kiếm lai, CP-SAT/eligibility/recommend, skill graph/GitHub/CV, trợ lý LLM, service tài khoản/đội/chat, model SQLAlchemy |
| `backend/conexus/{cli,worker,jobs,tasks,config,errors}.py` | CLI (seed, sync, run-jobs, dev-fixtures, create-admin), worker, hàng đợi, cấu hình `CONEXUS_*`, envelope lỗi |
| `backend/conexus/data/sources.yaml` | Danh sách nguồn, quyền truy cập và chu kỳ đọc |
| `backend/alembic/`, `backend/tests/`, `backend/eval/` | Migration, pytest (DB thật `conexus_test`), bộ đánh giá offline (`python -m eval.<tên>`) |
| `frontend/src/app/(site)/` | Trang sinh viên: `/`, `competitions/[slug]`, `me/{skills,teams,invitations}`, `teams/{new,[id]}`, `watching`, `assistant`, `login`, `register`, `u/[handle]`, ... |
| `frontend/src/app/admin/` | Cổng quản trị, phiên riêng (cookie `conexus_staff`). `src/proxy.ts` (middleware Next 16) redirect khi thiếu cookie |
| `frontend/src/components/` | `ui.tsx` (Button, Input, Field, Badge, Skeleton, Note, EmptyState, Panel, Disclosure...), `load-failed.tsx`, `overlay.tsx`, `header.tsx`, `providers.tsx` (chính sách SWR), `hub/` (khối trang chi tiết), `team/`, `assistant/`, `admin/`, `skill-graph*` |
| `frontend/src/lib/` | `api.ts` (`apiGet`, `apiSend`, `ApiError`, `fetcher`, `qs`), `server-api.ts` (`serverGet`), `auth.ts` (`useMe`, `authHref`), `server-auth.ts` (`adminNext`), `types.ts` (hợp đồng API) |
| `frontend/e2e/` | Playwright + axe (dự án `desktop` và `mobile` Pixel 7; `mobile.spec.ts` chỉ chạy ở mobile) |
| `scripts/` | `dev-all.mjs`, `e2e.mjs` (stack cô lập), `perf.mjs` |
| `docs/` | `architecture.md` (đọc mục liên quan), `evaluation.md`, `data-sources.md`, `ingestion-rollout.md`, `delivery-report.md` (một phần đã cũ) |

## 4. Tech stack
- **Frontend:** Next.js **16.4.6** App Router (có breaking change so với kiến thức cũ, xem `frontend/AGENTS.md` và đọc `frontend/node_modules/next/dist/docs/` trước khi viết mã), React 19.3, TypeScript, Tailwind 4.3 (`@theme inline`, token trong `globals.css`), Radix (dialog, dropdown, popover, slider, switch, tabs, tooltip), SWR 2.5, `@xyflow/react` (Skill Graph), lucide-react, clsx. Phiên bản được pin cứng.
- **Backend:** Python 3.12 (`>=3.12,<3.13`), uv, FastAPI, SQLAlchemy 2.0, psycopg 3, Alembic, Pydantic 2, argon2, httpx, trafilatura, lxml, feedparser, pypdf, rapidfuzz, OR-Tools CP-SAT, pgvector, cryptography (Fernet), pyjwt. Extra tùy chọn: `embeddings` (fastembed, MiniLM ONNX chạy cục bộ), `llm` (anthropic).
- **LLM:** chỉ dùng cho trợ lý (tool chỉ đọc, production dùng Gemini) và lớp đọc ngữ nghĩa tùy chọn (`CONEXUS_SEMANTIC_READING`, mặc định tắt, trích dẫn phải có thật trên trang, hạn đăng ký không lấy từ LLM). Phân loại, trích xuất và quyết định công khai dùng luật.

## 5. Luồng chính
1. **Thu thập:** nguồn → phát hiện → fetch (chặn SSRF, tôn trọng robots) → phân loại → trích xuất kèm bằng chứng → gộp trùng/kỳ thi → đối chiếu xung đột (thứ tự ưu tiên moderator > BTC > nguồn chính thức > trang tổng hợp) → tự công khai hoặc đưa vào hàng chờ duyệt → reindex → báo cho người theo dõi.
2. **Tìm kiếm:** full-text + trigram + dense + topic, gộp bằng RRF. Câu truy vấn tiếng Việt (có hoặc không dấu) được chuyển thành các bộ lọc gỡ được.
3. **Lập đội:** lời mời, yêu cầu tham gia, danh sách người tìm đội (opt-in theo từng cuộc thi, cần phiên đăng nhập và xác nhận email), Team Composer (CP-SAT), chat đội bằng polling.
4. **Auth:** cookie phiên opaque (`conexus_session`) lưu băm SHA-256; admin dùng cookie `conexus_staff` riêng; có thể đăng nhập Google OIDC. CSRF: request ghi phải có `X-Requested-With: conexus` và `Origin` cùng origin (`apiSend` tự thêm).
5. **Dữ liệu client:** SWR chỉ retry lỗi tạm thời (mạng, timeout 20 giây, 408, 429, 5xx), tối đa 3 lần. Không retry 401/403/404 và không bao giờ retry request ghi. Lỗi hiển thị bằng `LoadFailed`, không giả làm trạng thái trống. Khi đổi tài khoản, cache bị xóa (`SessionScope`).

## 6. Quy ước code
- UI, nhãn và thông báo lỗi bằng **tiếng Việt**. Comment, tên định danh và commit message bằng **tiếng Anh**.
- Commit message là một câu tiếng Anh dạng mệnh lệnh, mô tả hành vi người dùng thấy, không có prefix (ví dụ "Align competition cards on Discover"). **Không thêm dòng co-author Claude.** Chỉ commit hoặc push khi chủ dự án yêu cầu.
- Lỗi API dùng envelope `{"error": {"code", "message", "details"}}` qua `AppError`, `not_found`, `forbidden`, `conflict` trong `errors.py`. Frontend nhận lại dưới dạng `ApiError(status, code, message, details)`.
- Mọi đối tượng đều tải qua kiểm tra quyền (chống IDOR). Không dùng `dangerouslySetInnerHTML` cho nội dung người dùng hoặc nội dung crawl.
- Màu dùng token (`--paper`, `--surface*`, `--ink*`, `--line*`, `--brand*`...) có biến thể sáng/tối (`prefers-color-scheme` và `[data-theme]`). Không hard-code màu.
- Ruff: line-length 120, rule `E F I B UP S SIM`. ESLint dùng `eslint-config-next`.
- Ưu tiên tái sử dụng component, token, type và fetcher sẵn có. Thay đổi hợp đồng API, quyền hoặc quy tắc nghiệp vụ phải được chủ dự án duyệt trước.

## 7. Lệnh
| Mục đích | Thư mục | Lệnh |
|---|---|---|
| Setup lần đầu | gốc | `cp .env.example .env && cp .env.example backend/.env && docker compose up -d db` |
| | `backend/` | `uv sync --extra embeddings` → `uv run alembic upgrade head` → `uv run python -m conexus.cli seed` → `sync` → `run-jobs [--max 200]` → `dev-fixtures` |
| | `frontend/` | `npm ci` |
| Chạy toàn bộ | gốc | `npm run dev:all` (thêm `-- --no-worker`, `--reload`, `--no-db`); web 3010, API 8010, PG 5433 |
| Lint/type/build FE | `frontend/` | `npm run lint && npm run typecheck && npm run build` |
| Test BE | `backend/` | `uv run pytest`; `uv run ruff check conexus eval tests && uv run ruff format --check conexus eval tests` |
| E2E cô lập | gốc | `npm run e2e` (DB `conexus_e2e`, web 3020, API 8020; lọc bằng `npm run e2e -- -- --grep "..."`; `--no-build` dùng lại bản build cũ) |
| OpenAPI | | http://localhost:8010/api/docs |

Tài khoản dev: 8 sinh viên giả lập và `admin@example.com`, mật khẩu `conexus-dev-2026` (chỉ dùng ở môi trường dev). Trên Windows, Playwright dùng Edge (`PW_CHANNEL=msedge`).
CI (`ci.yml`): backend chạy ruff, pytest và 3 eval offline; frontend chạy lint, typecheck và build. **CI không chạy E2E.**

## 8. Ràng buộc và vấn đề đã biết
- **Hành vi phải giữ khi sửa UX** (theo `CLAUDE.md`): "Đăng ký với BTC", "Theo dõi" và "Tìm đồng đội" là ba thao tác riêng. Giữ link nguồn, độ chính xác của hạn (không tự thêm 23:59) và trạng thái "chưa đủ thông tin". `team_max === 1` nghĩa là chỉ dành cho cá nhân, còn `solo_allowed` có thể đi cùng đội lớn hơn. Phân biệt trạng thái trống, 404, hết phiên và lỗi tạm thời. Giữ dữ liệu cũ khi lần làm mới thất bại. Luồng quay lại sau đăng nhập dùng cơ chế kiểm tra `next` sẵn có (`authHref`, `adminNext`). Danh sách đội đang tuyển xem được khi chưa đăng nhập.
- **Kiểm tra UI:** desktop và mobile 390 px. Kiểm tra thêm focus, bàn phím và vùng cuộn khi sửa dialog hoặc điều hướng, và kiểm tra sáng/tối khi đổi màu.
- **Dữ liệu cuộc thi không có bản giả:** danh mục chỉ có sau khi crawl. E2E dựa trên bản sao DB dev, nên ca test có thể trượt vì dữ liệu. Khi đó dùng fixture trong `frontend/e2e/fixtures` và báo rõ ca nào trượt do dữ liệu, ca nào do lỗi sản phẩm.
- `frontend/AGENTS.md` được `next dev` tự ghi lại. Đừng xóa khối đó khỏi diff.
- Không chạy `cli reprocess --reset` hoặc `dev-fixtures` trên production. Test từ chối DB không phải localhost. Không đưa giá trị trong `.env` vào mã, log hay báo cáo.
- **Working tree:** luôn chạy `git status` trước khi sửa và giữ các thay đổi chưa commit của người dùng. Lúc khảo sát (16/12/2026), working tree đang có thay đổi ở Skill Graph, `me/skills`, `profile-completion`, `ui.tsx`, `globals.css` và 2 file e2e. `backend/CACHEDIR.TAG` và `backend/models--Qdrant--...` là cache mô hình fastembed chưa được track, không commit.
- **Tài liệu lệch nhau:** mục Security trong `architecture.md` ghi "no language model in the ingestion pipeline" và `delivery-report.md` ghi "LLM extractor chưa nối", trong khi README và mã hiện có `ingestion/semantic.py` sau cờ `CONEXUS_SEMANTIC_READING`. Mục "Giới hạn" trong `delivery-report.md` ghi CI chưa chạy và repo chưa có remote, nhưng thông tin này đã cũ vì repo hiện đã có `origin`. Ưu tiên README và mã.
- **Hạn chế sản phẩm:** trích xuất "hình thức" (online/offline) còn yếu, chưa gộp trùng được bài khác ngôn ngữ, embedding dùng riêng thì yếu, nhãn đánh giá chỉ do một người gán. Production chưa bật worker, LLM đọc trang và SMTP.
