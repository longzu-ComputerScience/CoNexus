<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/public/brand/conexus-logo-dark.svg">
    <img src="frontend/public/brand/conexus-logo-light.svg" alt="CoNexus" width="320">
  </picture>
</p>

# CoNexus

**Nền tảng khám phá cuộc thi và lập đội cho sinh viên.** Where talent meets opportunity.

Trải nghiệm: **https://conexus-pro.vercel.app**

Sinh viên thường bỏ lỡ cuộc thi phù hợp vì thông tin nằm rải rác trên trang của trường, câu lạc bộ, ban tổ chức và
các trang tổng hợp, mỗi nơi một kiểu, hạn đăng ký và điều kiện dễ bị hiểu sai. Tìm được cuộc thi rồi, việc tìm đồng
đội có kỹ năng bổ trợ lại dựa vào nhóm chat và may mắn. CoNexus gom thông báo cuộc thi về một nơi, ghi rõ nguồn của
từng thông tin, kiểm tra điều kiện tham gia và giúp sinh viên lập đội dựa trên bằng chứng kỹ năng.

## Tính năng chính

- **Khám phá cuộc thi.** Danh mục tổng hợp từ trang của trường, ban tổ chức, trang tổng hợp và báo chí
  ([cách hệ thống tổng hợp](#cách-conexus-tổng-hợp-cuộc-thi)). Mỗi trường thông tin (hạn đăng ký, quy mô đội, lệ
  phí...) có nguồn, câu trích dẫn và thời điểm; điều nguồn không nói thì để trống chứ không đoán. Cuộc thi sắp hết hạn được xếp trước, cuộc thi mới công khai trong 7 ngày có nhãn "Mới".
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

## Kiến trúc

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/architecture-dark.svg">
    <img src=".github/assets/architecture-light.svg" alt="Sơ đồ kiến trúc CoNexus: trình duyệt gọi Next.js, Next.js chuyển /api sang FastAPI, FastAPI đọc ghi PostgreSQL; worker theo lịch lấy job từ PostgreSQL và gọi các nguồn công khai, GitHub API, Gemini, SMTP" width="100%">
  </picture>
</p>

**Luồng trực tuyến** (nét liền) phục vụ người dùng. Trình duyệt chỉ nói chuyện với origin của web; `/api/*` được chuyển
sang FastAPI nên cookie phiên là first-party. FastAPI giữ toàn bộ quy tắc nghiệp vụ: điều kiện tham gia, xếp hạng, phân
quyền. Việc đọc trang cuộc thi, phân tích repository hay gửi email thì API chỉ ghi một job vào PostgreSQL rồi trả lời ngay.

**Luồng bất đồng bộ** (nét đứt) do worker đảm nhận. Hàng đợi là một bảng trong PostgreSQL, có thử lại giãn cách và thu
hồi job bị bỏ dở, nên không cần thêm message broker. Frontend và worker không gọi nhau: kết quả worker ghi vào cơ sở dữ
liệu sẽ xuất hiện ở lần đọc tiếp theo của API.

Web và API trên Vercel là các function chạy theo request, nên worker không nằm ở đó. GitHub Actions gọi worker mỗi giờ khi
lịch được bật; mỗi lần chạy xử lý hết hàng đợi hoặc dừng sau 9 phút. Khi chạy trên máy cá nhân, worker hoạt động liên tục cùng web và API.

Chi tiết thiết kế, bảo mật và lý do của từng quyết định: [docs/architecture.md](docs/architecture.md).

```
backend/    FastAPI, worker, engine ghép đội, migration Alembic, tests, eval/ (đánh giá và dữ liệu gold)
frontend/   Giao diện Next.js (tiếng Việt), Playwright E2E
scripts/    dev-all.mjs (chạy cả hệ thống), e2e.mjs (E2E cô lập)
docs/       kiến trúc, nguồn dữ liệu, đánh giá, báo cáo bàn giao, giấy phép bên thứ ba
```

## Cách CoNexus tổng hợp cuộc thi

Thông báo cuộc thi được viết cho người đọc, không theo mẫu chung, và thường bị đăng lại với chi tiết khác nhau. Nguyên tắc
của CoNexus là **mỗi thông tin phải chỉ ra được câu văn chứng minh nó**. Nguồn không nói thì ghi là chưa rõ.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/competition-pipeline-dark.svg">
    <img src=".github/assets/competition-pipeline-light.svg" alt="Mười bước xử lý một cuộc thi: nguồn, phát hiện, thu thập, phân loại, trích xuất, nhận diện trùng lặp, đối chiếu, kiểm tra xuất bản, tìm kiếm, theo dõi và cập nhật" width="100%">
  </picture>
</p>

**Nguồn và quyền truy cập.** Danh sách nguồn ([sources.yaml](backend/conexus/data/sources.yaml)) ghi cho từng nơi quyền
truy cập, độ tin cậy và chu kỳ đọc. Đăng ký không đồng nghĩa với tự động crawl:

| Cách lấy dữ liệu | Số nguồn | Ví dụ |
|---|---|---|
| Tự động, mỗi 12 hoặc 24 giờ | 9 | Ybox, Youth+, Thanh Niên, VnExpress, UIT, UEH, USciHub, FPT, TDTU CECS |
| Đọc từng URL được chỉ định | 14 | Trang chính thức của trường và ban tổ chức |
| Chỉ nhận thủ công | 4 | Devpost, Kaggle |
| Cấm thu thập tự động | 1 | Facebook; ban tổ chức tự gửi nội dung bài của mình |

**Nhận diện đúng cuộc thi.** Một trang phải vừa có dấu hiệu của cuộc thi, vừa có lời mời tham gia. Bài đưa tin kết quả, học
bổng, tuyển dụng và sự kiện thường dùng cùng từ ngữ nên được tách riêng; trang chưa đủ chắc chắn chuyển cho moderator. Trên
40 trang giữ lại để kiểm tra, bộ phân loại đạt precision 0,83 và recall 0,91
([phương pháp và giới hạn](docs/evaluation.md)).

**Trích xuất có bằng chứng.** Luật đọc tên, hạn đăng ký, các mốc, quy mô đội, đối tượng, lĩnh vực, giải thưởng và link đăng
ký, lưu mỗi giá trị cùng câu trích dẫn, nguồn và độ tin cậy. Mô hình ngôn ngữ là lớp đọc bổ sung cho phần khó viết thành
luật: điều kiện theo từng nhóm đối tượng, bài phải nộp, cơ cấu giải. Câu trả lời của mô hình chỉ được giữ khi câu trích dẫn
thật sự có trên trang; hạn đăng ký không bao giờ lấy từ mô hình. Nếu trang chỉ ghi ngày, hệ thống không tự thêm 23:59.

**Trùng lặp, kỳ thi và mâu thuẫn.** Nhiều bài viết về cùng một cuộc thi được gộp lại, còn kỳ năm nay và kỳ năm trước là hai
cuộc thi trong một chuỗi. Khi các nguồn nói khác nhau, thứ tự ưu tiên là moderator, ban tổ chức, nguồn chính thức, rồi trang
tổng hợp. Hai nguồn ngang hạng bất đồng thì tạo mâu thuẫn cho người xử lý, không chọn bừa. Giá trị moderator đã sửa không bị
lần đọc sau ghi đè.

**Tự công khai hay chờ duyệt.** Cuộc thi chỉ tự công khai khi nguồn đủ tin cậy, có hạn đăng ký (hoặc link đăng ký kèm ngày
diễn ra), tín hiệu phân loại đủ mạnh và không có mâu thuẫn ở các trường quan trọng. Trường hợp còn lại vào hàng chờ, kèm
bằng chứng để moderator quyết định.

**Poster.** Hệ thống chỉ xét ảnh mà trang cuộc thi tự khai báo để làm ảnh xem trước. Ảnh được dùng tự động khi trang và
robots.txt không từ chối, địa chỉ ảnh khớp cuộc thi, không dùng chung với cuộc thi khác và đạt kích thước tối thiểu; giao
diện hiển thị bản thu nhỏ kèm tên và link nguồn. Ảnh không qua kiểm tra chờ moderator.

**Giữ thông tin còn đúng.** Worker đọc lại trang theo chu kỳ và bỏ qua trang không đổi. Trường còn thiếu có thể được bổ sung
từ trang chính thức liên quan. Khi hạn, địa điểm hoặc trạng thái thay đổi, người đang theo dõi nhận thông báo.

### Một ví dụ thật

[Startup Challenge 2027](https://conexus-pro.vercel.app/competitions/startup-challenge-2027) được phát hiện từ trang danh sách
của Ybox và tự công khai sau khi qua các bước trên. Mỗi dòng dưới đây lấy từ dữ liệu đang có trên production:

| Thông tin | Giá trị lưu | Câu trên trang nguồn |
|---|---|---|
| Tên | Startup Challenge 2027 | "Tên cuộc thi: Startup Challenge 2027" |
| Đăng ký | 17/11/2026 đến 28/02/2027, không có giờ | "Thời gian đăng ký: 17/11/2026 - 28/02/2027." |
| Ban tổ chức | Khoa Quản trị kinh doanh, Trường Đại học Tôn Đức Thắng | "do Khoa Quản trị kinh doanh – Trường Đại học Tôn Đức Thắng cùng CLB BAC HRM và CLB FBA Mentoring tổ chức" |
| Form cho cựu sinh viên (mô hình đọc) | Form riêng, tách khỏi form cho sinh viên | "Cựu học viên, cựu sinh viên Trường Đại học Tôn Đức Thắng đăng ký tham gia TẠI ĐÂY" |
| Quy mô đội, giải thưởng, hình thức thi | Chưa rõ | Không trích được bằng chứng, nên để trống |

Nguồn gốc: [bài đăng trên Ybox](https://ybox.vn/cuoc-thi/toan-quoc-cuoc-thi-startup-challenge-do-khoa-quan-tri-kinh-doanh-truong-dai-hoc-ton-duc-thang-cung-cac-don-vi-khac-dong-to-chuc-2027-mien-phi-tham-du-6b057e9cc8bb2c0dfe56b780).

### Đang chạy trên production đến đâu

Mã nguồn có đủ các bước trên và quy trình đã chạy với nguồn thật ở môi trường phát triển. Bản production (kiểm tra
11/12/2026) chưa bật tất cả:

| Phần | Trạng thái |
|---|---|
| Web, API, cơ sở dữ liệu, tìm kiếm, theo dõi, quản trị | Đang chạy, đã kiểm tra |
| Worker theo lịch | Đã có workflow, **chưa bật**: danh mục hiện chưa tự cập nhật, chưa có nhắc hạn và thông báo thay đổi |
| Đọc trang bằng mô hình ngôn ngữ | Chưa bật trên production |
| Trợ lý dùng Gemini | Đã cấu hình; chưa kiểm tra câu trả lời của mô hình trên production |
| Đăng nhập Google | Đã cấu hình, chưa kiểm tra trọn luồng đăng nhập |
| Gửi email | Chưa cấu hình SMTP |

## AI và thuật toán thực sự được dùng

- **Tìm kiếm lai**: full-text PostgreSQL, so khớp gần đúng (trigram), embedding đa ngôn ngữ chạy cục bộ
  (`paraphrase-multilingual-MiniLM-L12-v2`, ONNX qua fastembed) và chủ đề, gộp bằng Reciprocal Rank Fusion. Gói embedding
  là tùy chọn và service API trên Vercel không cài; khi đó tìm kiếm dùng các tín hiệu còn lại.
- **Trợ lý dùng mô hình ngôn ngữ** (production: Google Gemini) gọi các công cụ có kiểu, chỉ đọc, chạy trên chính các
  engine của hệ thống; điều kiện, xếp hạng và phân quyền luôn do backend quyết định. Không có khóa API thì trợ lý vẫn
  trả lời từ cơ sở dữ liệu và ghi rõ câu trả lời không đến từ mô hình.
- **Đọc trang cuộc thi bằng mô hình ngôn ngữ** (tùy chọn), có kiểm tra trích dẫn như mô tả ở trên; chỉ văn bản công khai
  của trang được gửi đi.
- **Tối ưu đội bằng CP-SAT** (OR-Tools) cho Team Composer, và kiểm tra điều kiện bằng luật xác định, không đoán.
- **Phân tích GitHub tĩnh**: đọc danh sách thư viện, tệp cấu hình và câu lệnh import; không chạy mã, không gửi mã
  nguồn cho nhà cung cấp AI.

Phân loại thông báo, trích xuất trường thông tin và quyết định tự công khai dùng luật có đánh giá đo lường được
([docs/evaluation.md](docs/evaluation.md)), không phải mô hình hộp đen.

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
  `CONEXUS_GEMINI_API_KEY`. Có thể khai báo nhà cung cấp dự phòng (`CONEXUS_LLM_FALLBACK_*`).
  Khi thiếu mô hình, trợ lý trả lời từ cơ sở dữ liệu và ghi rõ chế độ. Việc đọc trang cuộc thi bằng mô hình
  mặc định tắt. Chỉ job do `catalog.enrich` chọn mới có thể gọi mô hình khi `CONEXUS_SEMANTIC_READING=on`
  và worker đã rời chế độ chạy thử.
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
- **Worker** dùng PostgreSQL và GitHub Actions. Workflow `.github/workflows/worker.yml` chỉ chạy trên `main`.
  Bật riêng `CONEXUS_WORKER_MANUAL=on` và xác nhận `confirm_pilot` để chạy thử riêng Ybox.
  Lệnh chạy tay cố định `--pilot-source ybox-cuoc-thi`, chỉ nhận sync và tài liệu từ danh sách của nguồn đó.
  Không chạy scheduler, refresh toàn catalog hoặc xử lý job thông báo chờ. Thay đổi quan trọng mới được giữ lại.
  Lịch mỗi giờ cần `CONEXUS_WORKER_SCHEDULE=on`. Worker theo lịch chỉ xử lý đầy đủ các tác vụ khi
  `CONEXUS_WORKER_DELIVERY=on`. Cả ba tùy chọn đều mặc định tắt. Mỗi lượt dừng nhận job sau 540 giây.
  Dùng chung `CONEXUS_PUBLIC_WEB_URL`, `CONEXUS_DATABASE_URL` ở chế độ session hoặc trực tiếp và
  `CONEXUS_TOKEN_ENCRYPTION_KEY` của API. Không chạy hai crawler cùng lúc trên một danh mục.
- **Đọc nguồn** luôn dùng dữ liệu trực tiếp. `CONEXUS_FETCH_CACHE_DIR` chỉ dành cho đánh giá ngoại tuyến.
  Xem [kết quả diễn tập và các bước phê duyệt](docs/ingestion-rollout.md) trước khi chạy trên production.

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
