<p align="center"><img src="frontend/public/brand/conexus-logo-light.svg" alt="CoNexus" width="320"></p>

# CoNexus

**Nền tảng khám phá cuộc thi và lập đội cho sinh viên.** Where talent meets opportunity.

Trải nghiệm: **https://conexus-pro.vercel.app**

Sinh viên thường bỏ lỡ cuộc thi phù hợp vì thông tin nằm rải rác trên trang của trường, câu lạc bộ, ban tổ chức và
các trang tổng hợp, mỗi nơi một kiểu, hạn đăng ký và điều kiện dễ bị hiểu sai. Tìm được cuộc thi rồi, việc tìm đồng
đội có kỹ năng bổ trợ lại dựa vào nhóm chat và may mắn. CoNexus gom thông báo cuộc thi về một nơi, ghi rõ nguồn của
từng thông tin, kiểm tra điều kiện tham gia và giúp sinh viên lập đội dựa trên bằng chứng kỹ năng.

## Tính năng chính

- **Khám phá cuộc thi.** Danh mục tổng hợp từ 22 nguồn đã đăng ký (trường, câu lạc bộ, ban tổ chức, trang tổng hợp).
  Mỗi trường thông tin (hạn đăng ký, quy mô đội, lệ phí...) có nguồn, câu trích dẫn và thời điểm; điều nguồn không nói
  thì để trống chứ không đoán. Cuộc thi sắp hết hạn được xếp trước, cuộc thi mới công khai trong 7 ngày có nhãn "Mới".
- **Tìm kiếm tiếng Việt tự nhiên**, có hoặc không dấu ("cuộc thi AI cho sinh viên năm 2, miễn phí"), được hiểu thành
  các bộ lọc có thể bỏ từng cái. Kiểm tra điều kiện tham gia cho từng người: đủ điều kiện, chưa đủ, hoặc chưa rõ.
- **Theo dõi cuộc thi**: nhắc hạn đăng ký và thông báo khi thông tin cuộc thi thay đổi; tab "Đang theo dõi".
- **Hồ sơ năng lực** với Skill Graph: kỹ năng kèm mức bằng chứng (tự khai, có dự án, đã xác minh), lấy từ hồ sơ, dự án,
  gợi ý từ CV và repository GitHub công khai do sinh viên chọn. Mức bằng chứng, không phải điểm trình độ.
- **Lập đội**: lời mời, yêu cầu tham gia, danh sách người tìm đội, gợi ý vai trò theo đề tài, biểu đồ radar độ phủ kỹ
  năng, và **Team Composer** tìm tổ hợp thành viên bổ trợ nhau kèm giải thích. Chat riêng cho thành viên mỗi đội.
- **Trợ lý CoNexus** (`/assistant` và nút "Hỏi trợ lý" trên mỗi cuộc thi): tìm cuộc thi, kiểm tra điều kiện, gợi ý cuộc
  thi, tìm đội, chỉ ra kỹ năng đội còn thiếu và soạn tin tuyển thành viên.
- **Cổng ban tổ chức và quản trị** (đăng nhập riêng tại `/admin/login`): duyệt cuộc thi, xử lý xung đột dữ liệu và báo
  cáo vi phạm, nhật ký kiểm duyệt. Người dùng tải xuống được dữ liệu của mình và xóa tài khoản.

## AI và thuật toán thực sự được dùng

- **Tìm kiếm lai**: full-text PostgreSQL, so khớp gần đúng (trigram), embedding đa ngôn ngữ chạy cục bộ
  (`paraphrase-multilingual-MiniLM-L12-v2`, ONNX qua fastembed) và chủ đề, gộp bằng Reciprocal Rank Fusion.
- **Trợ lý dùng mô hình ngôn ngữ** (production: Google Gemini) gọi các công cụ có kiểu, chỉ đọc, chạy trên chính các
  engine của hệ thống; điều kiện, xếp hạng và phân quyền luôn do backend quyết định. Không có khóa API thì trợ lý vẫn
  trả lời từ cơ sở dữ liệu và ghi rõ câu trả lời không đến từ mô hình.
- **Đọc trang cuộc thi bằng mô hình ngôn ngữ** (tùy chọn): mỗi thông tin trích ra phải kèm câu trích dẫn từ trang và
  qua kiểm tra trước khi được dùng; chỉ văn bản công khai của trang được gửi đi.
- **Tối ưu đội bằng CP-SAT** (OR-Tools) cho Team Composer, và kiểm tra điều kiện bằng luật xác định, không đoán.
- **Phân tích GitHub tĩnh**: đọc danh sách thư viện, tệp cấu hình và câu lệnh import; không chạy mã, không gửi mã
  nguồn cho nhà cung cấp AI.

Phân loại thông báo, trích xuất trường thông tin và quyết định tự công khai dùng luật có đánh giá đo lường được
(`docs/evaluation.md`), không phải mô hình hộp đen.

## Kiến trúc

```
Trình duyệt ── Next.js 16 (App Router, React 19, Tailwind 4) ── /api/* ──> FastAPI (Python 3.12, SQLAlchemy 2)
                                                                              │
                         Worker (hàng đợi job trong Postgres, scheduler) ─────┤
                         crawl → parse → phân loại → trích xuất → đối chiếu → công khai → theo dõi
                                                                              │
                                                    PostgreSQL 16 + pgvector, pg_trgm, unaccent, citext
```

Trình duyệt chỉ nói chuyện với origin của web: Next.js chuyển tiếp `/api/*` sang FastAPI, nên cookie phiên là
first-party. Production chạy trên Vercel (hai service `web` và `api` trong `vercel.json`) với cơ sở dữ liệu Supabase.
Chi tiết thiết kế, bảo mật và các quyết định: [docs/architecture.md](docs/architecture.md).

```
backend/    FastAPI, worker, engine ghép đội, migration Alembic, tests, eval/ (đánh giá và dữ liệu gold)
frontend/   Giao diện Next.js (tiếng Việt), Playwright E2E
scripts/    dev-all.mjs (chạy cả hệ thống), e2e.mjs (E2E cô lập)
docs/       kiến trúc, nguồn dữ liệu, đánh giá, báo cáo bàn giao, giấy phép bên thứ ba
```

## Chạy trên máy cá nhân

**Yêu cầu:** Git, Docker (Docker Desktop trên Windows/macOS), Python 3.12 với [uv](https://docs.astral.sh/uv/),
Node.js 22 (tối thiểu 20). Cổng mặc định tránh 3000/8000: web 3010, API 8010, Postgres 5433.

### Lần đầu

```bash
git clone https://github.com/longzu-ComputerScience/CoNexus.git
cd CoNexus

cp .env.example .env              # cho docker compose
cp .env.example backend/.env      # cho backend; mật khẩu trong CONEXUS_DATABASE_URL phải khớp CONEXUS_DB_PASSWORD
docker compose up -d db           # PostgreSQL 16 + pgvector tại 127.0.0.1:5433

cd backend
uv sync --extra embeddings        # thêm --extra llm nếu dùng Anthropic
uv run alembic upgrade head
uv run python -m conexus.cli seed           # taxonomy kỹ năng, danh sách trường, danh sách nguồn
uv run python -m conexus.cli sync           # xếp lịch crawl mọi nguồn đang bật
uv run python -m conexus.cli run-jobs       # chạy hàng đợi tới khi xong (tôn trọng robots.txt và độ trễ crawl)
uv run python -m conexus.cli dev-fixtures   # 8 sinh viên giả lập + admin@example.com; bị từ chối ở production

cd ../frontend
npm ci
```

Cuộc thi không được tạo giả: danh mục có được sau khi crawl các nguồn thật, nên `run-jobs` mất vài chục phút tùy mạng.
`run-jobs --max 200` dừng sau 200 job nếu chỉ muốn thử nhanh. Tài khoản giả lập dùng mật khẩu `conexus-dev-2026`
(chỉ môi trường phát triển); tạo quản trị viên thật bằng `uv run python -m conexus.cli create-admin --email ...`.

### Hằng ngày

```bash
npm run dev:all      # tại thư mục gốc
```

Lệnh này bật container Postgres nếu chưa chạy, áp migration, rồi chạy API (8010), worker kèm scheduler và web (3010)
trong một terminal, mỗi dòng log có tiền tố `[api]`, `[worker]`, `[web]`. Khi thấy "CoNexus is ready", mở
http://localhost:3010. Ctrl+C dừng tất cả; một service hỏng thì các service khác cũng dừng.

- `npm run dev:all -- --no-worker`: không chạy worker (không crawl, nhắc hạn, phân tích GitHub).
- `npm run dev:all -- --reload`: API tự khởi động lại khi sửa mã Python.
- `npm run dev:all -- --no-db`: dùng Postgres của bạn thay cho container.
- `npm run dev:api`, `dev:worker`, `dev:web`, `dev:db`: chạy riêng một service.

Cổng đổi qua `CONEXUS_WEB_PORT`, `CONEXUS_API_PORT`, `CONEXUS_DB_PORT`; cổng bị chiếm thì script báo và dừng. Toàn
bộ hệ thống cũng chạy được bằng container: `docker compose --profile full up --build`.

## Hướng dẫn sử dụng

1. **Khám phá** (`/`): gõ tìm kiếm hoặc chọn bộ lọc (lĩnh vực, hình thức, thành phố, miễn phí, đang tuyển đội...).
2. **Trang cuộc thi**: xem các mốc, điều kiện, nguồn của từng thông tin; bấm "Theo dõi" để nhận nhắc hạn, "Hỏi trợ lý"
   để hỏi về cuộc thi đó.
3. **Hồ sơ năng lực** (`/me/skills`): khai báo kỹ năng, thêm dự án, dán CV để nhận gợi ý, kết nối GitHub.
4. **Đội của tôi** (`/me/teams`): tạo đội cho một cuộc thi, chọn đề tài và vai trò, mời người phù hợp hoặc xin vào đội
   đang tuyển; Team Composer gợi ý tổ hợp thành viên.
5. **Quản trị** (`/admin/login`, tài khoản giả lập `admin@example.com`): hàng chờ duyệt, xung đột dữ liệu, báo cáo,
   nguồn dữ liệu. Phiên quản trị độc lập với phiên trên trang chính.

## Dịch vụ tùy chọn

Thiếu cấu hình nào thì tính năng tương ứng tự ẩn hoặc chạy chế độ dự phòng; ứng dụng vẫn hoạt động. Đặt biến trong
`backend/.env` (hoặc biến môi trường của server), không bao giờ commit giá trị thật.

- **Đăng nhập Google**: `CONEXUS_GOOGLE_OAUTH_CLIENT_ID`, `CONEXUS_GOOGLE_OAUTH_CLIENT_SECRET`. Tạo OAuth client loại
  "Web application" trong Google Cloud Console, redirect URI `{CONEXUS_PUBLIC_WEB_URL}/api/auth/google/callback` (ví dụ
  `http://localhost:3010/api/auth/google/callback`). Chỉ xin `openid email profile`. Thiếu biến: nút Google không hiện.
- **Mô hình ngôn ngữ cho trợ lý**: `CONEXUS_LLM_PROVIDER` (`gemini`, `anthropic`, `openai`, `openai_compatible`),
  `CONEXUS_LLM_MODEL` (bắt buộc, đúng mã model tài khoản của bạn gọi được) và khóa tương ứng, ví dụ
  `CONEXUS_GEMINI_API_KEY`. Có thể khai báo nhà cung cấp dự phòng (`CONEXUS_LLM_FALLBACK_*`). Đọc trang cuộc thi bằng
  mô hình: `CONEXUS_SEMANTIC_READING=on`. Thiếu: trợ lý trả lời từ cơ sở dữ liệu, có ghi chú.
- **GitHub**: `CONEXUS_GITHUB_TOKEN` tăng giới hạn API công khai; `CONEXUS_GITHUB_OAUTH_CLIENT_ID/SECRET` cho xác minh
  quyền sở hữu repository bằng một cú nhấp. Thiếu: vẫn phân tích được repository công khai, chậm hơn.
- **Email (SMTP)**: `CONEXUS_SMTP_HOST`, `_PORT`, `_USER`, `_PASSWORD`, `_FROM`. Khi phát triển mà không có SMTP, thư
  được ghi vào log (kèm liên kết để bấm thử). Ở production không có SMTP, trang web nói rõ chưa gửi được email và tắt
  các thao tác chỉ có kết quả là một email (đặt lại mật khẩu, xác minh sinh viên); mọi tính năng khác vẫn dùng được.

## Kiểm thử

```bash
cd backend
uv run pytest                                            # tạo cơ sở dữ liệu cô lập conexus_test
uv run ruff check conexus eval tests && uv run ruff format --check conexus eval tests

cd ../frontend
npm run lint && npm run typecheck && npm run build

cd ..
npm run e2e          # dựng lại conexus_e2e từ dữ liệu dev, build web, chạy Playwright ở cổng 8020/3020
```

`npm run e2e` không ghi vào cơ sở dữ liệu phát triển. Trên Windows, Playwright dùng Microsoft Edge có sẵn; hệ điều hành
khác cần cài trình duyệt một lần bằng `cd frontend && npx playwright install chromium`. Các bộ đánh giá (tìm kiếm, trích xuất, ghép đội, trợ lý...) chạy bằng `uv run python -m eval.<tên>`, mô tả trong
[docs/evaluation.md](docs/evaluation.md). OpenAPI có tại http://localhost:8010/api/docs.

## Triển khai

`vercel.json` triển khai web và API thành hai Vercel Service trong cùng một project: `/api/*`, `/healthz`, `/readyz`
đi vào FastAPI, phần còn lại vào Next.js. Cơ sở dữ liệu là PostgreSQL 16 có các extension `vector`, `pg_trgm`,
`unaccent`, `citext` (ví dụ Supabase).

- **API trên Vercel** dùng pooler của Supabase ở transaction mode (cổng 6543, `?sslmode=require`) với
  `CONEXUS_DB_POOL_SIZE=1`, `CONEXUS_DB_MAX_OVERFLOW=1`, `CONEXUS_DB_PREPARED_STATEMENTS=false`.
- **Migration và worker** dùng kết nối trực tiếp hoặc session mode (cổng 5432): `uv run alembic upgrade head`.
- **Biến bắt buộc ở production**: `CONEXUS_ENV=production`, `CONEXUS_COOKIE_SECURE=true`, `CONEXUS_DATABASE_URL`,
  `CONEXUS_PUBLIC_WEB_URL` (origin công khai cố định) và `CONEXUS_TOKEN_ENCRYPTION_KEY` cố định (tạo một lần bằng
  `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`; đổi khóa làm token
  GitHub đã lưu không đọc được nữa).
- **Worker**: Vercel Function không chạy được tiến trình thường trực. `.github/workflows/worker.yml` chạy
  `python -m conexus.worker --drain --max-seconds 540` mỗi giờ trên GitHub Actions (miễn phí với repository công khai),
  tắt mặc định: chỉ chạy khi biến repository `CONEXUS_WORKER_SCHEDULE` là `on` và đã có các secret
  `CONEXUS_DATABASE_URL`, `CONEXUS_TOKEN_ENCRYPTION_KEY` cùng biến `CONEXUS_PUBLIC_WEB_URL`. Thiếu worker thì không có
  crawl, nhắc hạn, thông báo thay đổi và ảnh poster mới.

Không chạy `cli reprocess --reset` hay `dev-fixtures` với cơ sở dữ liệu production (cả hai từ chối khi
`CONEXUS_ENV=production`); bộ test từ chối mọi máy chủ cơ sở dữ liệu khác localhost ngoài CI.

## Tài liệu

- [docs/architecture.md](docs/architecture.md): thiết kế hệ thống, luồng dữ liệu, thuật toán, bảo mật và quyền riêng tư
- [docs/data-sources.md](docs/data-sources.md): nghiên cứu nguồn dữ liệu và chính sách truy cập từng nguồn
- [docs/evaluation.md](docs/evaluation.md): phương pháp đánh giá và kết quả đo
- [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md): giấy phép của các thành phần bên thứ ba
- Chính sách bảo mật và Điều khoản sử dụng: `/privacy` và `/terms` trên trang web

## Giấy phép

CoNexus **không phải phần mềm mã nguồn mở**. Mã nguồn được công khai để ban tổ chức và giám khảo xem, chạy và đánh giá
phục vụ việc chấm thi; mọi quyền khác được bảo lưu. Xem [LICENSE](LICENSE). Các thành phần bên thứ ba giữ giấy phép
riêng của chúng.
