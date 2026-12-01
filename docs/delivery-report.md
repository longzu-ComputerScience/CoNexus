# CoNexus — Báo cáo bàn giao (Final Delivery Report)

Ngày 30/11/2026. Báo cáo cho chủ dự án. Mọi con số đều có lệnh tái lập trong `docs/evaluation.md`. Phần nào chưa
kiểm chứng được ghi rõ ở mục Giới hạn.

## 1. Sản phẩm

**Phạm vi đã hoàn thành.** CoNexus là nền tảng web tiếng Việt cho sinh viên TP.HCM, gồm:

- **Khám phá cuộc thi.** Dữ liệu thu thập từ 20 nguồn đã đăng ký (website trường, viện đổi mới sáng tạo, trang
  tổng hợp, báo). Mỗi trường thông tin có nguồn, câu trích dẫn và thời điểm kiểm tra. Thông tin nguồn không nêu
  thì hiển thị "Chưa xác định", hệ thống không tự đoán.
- **Tìm kiếm bằng ngôn ngữ tự nhiên.** Viết có hoặc không dấu, tiếng Anh đều được. Điều kiện trong câu (online,
  miễn phí, thi cá nhân, sinh viên trường X…) thành bộ lọc gỡ được. Có kiểm tra điều kiện dự thi cho từng người
  và từng đội: đủ / không đủ / chưa rõ.
- **Hồ sơ năng lực có bằng chứng.**
  - Kỹ năng từ khai báo, dự án và (tùy chọn) GitHub: chỉ những repo người dùng chọn, phân tích tĩnh, có xác minh
    quyền sở hữu.
  - Mức độ bằng chứng (tự khai / được nhắc đến / có trong dự án / đã dùng / đã chứng minh), không có điểm phần
    trăm năng lực.
  - Skill Graph phân tầng, có chế độ danh sách trên điện thoại.
- **Đội thi.**
  - Tạo đội, vai trò và kỹ năng cần, mời, xin gia nhập, rời đội, chuyển quyền.
  - Giới hạn số người và "một đội cho mỗi cuộc thi" được đảm bảo ở tầng cơ sở dữ liệu, an toàn khi nhiều người
    chấp nhận cùng lúc.
  - **Interactive Team Composer:** ma trận phủ kỹ năng, đề xuất phương án bằng CP-SAT kèm phương án thay thế,
    giải thích "vì sao phương án này", thanh trượt trọng số, mô phỏng trước khi mời.
- **Ban tổ chức và quản trị.** Nhận quyền quản lý cuộc thi, sửa thông tin (ưu tiên cao hơn dữ liệu tự động),
  hàng đợi kiểm duyệt (cuộc thi chưa chắc chắn, trùng lặp, mâu thuẫn), quản lý nguồn và job, gộp/tách cuộc thi,
  xử lý báo cáo, nhật ký kiểm toán.
- **Quyền riêng tư.**
  - Kiểm soát hiển thị hồ sơ và liên hệ.
  - Tham gia "pool" tìm đội là tùy chọn cho từng cuộc thi.
  - Chặn, báo cáo, xuất dữ liệu cá nhân, xóa tài khoản.

**User journey đã chạy thật** (kiểm thử tự động end-to-end trên trình duyệt, máy tính và Pixel 7):

1. Khách tìm "cuộc thi khởi nghiệp online", mở trang cuộc thi và xem nguồn của từng trường thông tin.
2. Sinh viên mới đăng ký, hoàn tất onboarding **không cần GitHub** và thêm kỹ năng.
3. Trưởng nhóm mở Composer, bấm "Gợi ý phương án", xem giải thích và gửi lời mời. Người được mời đồng ý và trở
   thành thành viên.
4. Trang cần đăng nhập yêu cầu đăng nhập; trên điện thoại, menu, bộ lọc và các trang không bị tràn ngang.

**Điểm khác biệt** so với các sản phẩm đã khảo sát (Youth+, Ybox, HackerMate, SpringWave, Devpost):

- dữ liệu cuộc thi có provenance theo từng trường
- điều kiện dự thi tính tự động
- năng lực dựa trên bằng chứng
- ghép đội như một bài toán tối ưu bộ (không xếp hạng từng người), có giải thích và người dùng điều chỉnh được

**Màn hình chính** (chạy local theo README, web ở `http://localhost:3010`):

| Màn hình | Đường dẫn |
|---|---|
| Khám phá và tìm kiếm | `/`, `/?q=...` |
| Trang cuộc thi | `/competitions/<slug>`, có nút "Nguồn của trường…" |
| Hồ sơ năng lực và Skill Graph | `/me/skills` |
| Composer | `/teams/<id>?tab=composer` |
| Lời mời | `/me/invitations` |
| Ban tổ chức | `/organizer` |
| Quản trị | `/admin` (tài khoản `admin@example.com`, chỉ dữ liệu dev) |
| Nguồn dữ liệu | `/about/data` |
| Quyền riêng tư | `/about/privacy` |

## 2. Nghiên cứu và quyết định kỹ thuật

- **Đã khảo sát:**
  - Youth+ (danh sách cuộc thi, "Ghép đội")
  - Ybox
  - HackerMate (thanh phủ kỹ năng, lý do gợi ý)
  - SpringWave (bằng chứng xác thực bằng QR)
  - trang tìm đồng đội của Devpost
  - SkillConnect (chỉ tham khảo ý tưởng, repo không có license, không dùng code)
  - ESCO (đánh giá rồi không dùng)
  - Điều khoản Meta, Brave Search API, Devpost, Kaggle

  Chi tiết: `docs/data-sources.md`.
- **Đã chọn:**
  - Pipeline trích xuất bằng luật, minh bạch, mỗi giá trị có bằng chứng
  - Hàng đợi job ngay trong PostgreSQL
  - Tìm kiếm lai (full-text + trigram + embedding đa ngôn ngữ chạy local + chủ đề, trộn RRF)
  - Tối ưu đội bằng OR-Tools CP-SAT, kiểm chứng bằng tìm kiếm vét cạn
  - Taxonomy kỹ năng tự xây (167 kỹ năng, nhãn Việt/Anh, 21 mẫu vai trò)
- **Đã loại bỏ:**

  | Phương án | Lý do |
  |---|---|
  | LLM làm bộ trích xuất mặc định | Khó kiểm toán, tốn phí, phải gửi dữ liệu ra ngoài |
  | Celery/Redis | Không cần ở quy mô này |
  | Tìm kiếm chỉ bằng embedding | nDCG@10 chỉ 0,28 trên bộ đánh giá |
  | Xếp hạng ứng viên theo độ tương đồng | Thấp hơn 15–27 % về mục tiêu |
  | Điểm phần trăm năng lực | Không đo được năng lực thật |
  | Crawl Facebook | Cần văn bản cho phép của Meta |
  | Gọi API không công khai của Devpost | Không có điều khoản đọc được |
- **Cải tiến phát sinh khi đo đạc** (ngày 30/11):
  - tiêu đề PDF đọc theo "THỂ LỆ/THÔNG BÁO" thay vì quốc hiệu
  - nối dòng PDF
  - giờ dạng `16g30`
  - nhận diện trang bán vé chung kết và trang công bố kết quả
  - thông báo "điều chỉnh thời gian" được coi là gia hạn
  - so khớp ban tổ chức theo từ đặc trưng; phân biệt lần tổ chức ("lần 3" ≠ "lần 4")
  - loại kết quả tìm kiếm chỉ có một tín hiệu yếu
  - chặn từ dễ nhầm ("nhà đầu tư", "R&D")
  - sửa thứ tự khóa trong bước chấp nhận lời mời (trước đây có thể deadlock khi nhiều người cùng chấp nhận)
- **Thay đổi so với định hướng ban đầu:**
  - Đổi tên SkillBridge thành CoNexus, áp dụng thống nhất trong code, biến môi trường và UI.
  - Bộ trích xuất LLM tùy chọn chưa được nối (xem mục 5).

## 3. Hệ thống kỹ thuật

Kiến trúc, luồng dữ liệu và thuật toán: `docs/architecture.md`. Tóm tắt:

- Next.js 16 (giao diện, proxy `/api`)
- FastAPI và tiến trình worker (crawl, xử lý tài liệu, nhắc hạn, email)
- PostgreSQL 16 với pgvector, pg_trgm, unaccent

**Competition Intelligence:**

- Discovery → Fetch (robots.txt, chống SSRF, giãn cách theo host) → Parse → Classify → Extract → Resolve →
  Reconcile → Publish → Monitor.
- Không tự tạo giờ 23:59.
- Mâu thuẫn cùng cấp độ tin cậy được đưa vào kiểm duyệt.

**Skill Intelligence:**

- Taxonomy có phiên bản.
- So khớp có dấu chính xác ("hoàn toàn" không thành "toán").
- Bằng chứng có nguồn và thời điểm.
- Không chạy code của người dùng; không đọc file có dạng secret.

**Matching:**

- J = 0,5·phủ kỹ năng + 0,25·phù hợp vai trò + 0,15·hai chiều + 0,1·lịch rảnh − 0,05·chưa rõ điều kiện.
- CP-SAT, phương án thay thế bằng no-good cut, giải thích chi tiết.

**Bảo mật:**

- argon2, cookie phiên mờ (lưu băm), CSRF (header và Origin), kiểm tra quyền truy cập theo từng đối tượng (IDOR),
  giới hạn tần suất, mã hóa token GitHub.
- Dữ liệu crawl chỉ được xử lý như dữ liệu.
- Thiết kế theo tinh thần Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15, **chưa phải khẳng định tuân thủ pháp lý**,
  cần luật sư rà soát.

## 4. Kiểm chứng

| Hạng mục | Kết quả |
|---|---|
| Backend `uv run pytest` | 81 test pass: trích xuất, tối ưu so với vét cạn, IDOR, quyền riêng tư, CSRF, rate limit, 4 người cùng chấp nhận 1 chỗ trống, pipeline |
| Lint | ruff, eslint, tsc sạch |
| E2E Playwright (Edge) | 13/13 pass, chạy 2 lần liên tiếp; gồm quét axe WCAG 2.2 AA trên 5 trang (không có lỗi serious/critical) |
| Build production | `next build` thành công (24 route); hai Dockerfile qua `docker buildx build --check` |
| Phân loại tài liệu (held-out 40 trang) | Precision 0,83, recall 0,91, F1 0,87; không bỏ sót trang cuộc thi nào (trang chưa chắc chắn vào hàng kiểm duyệt) |
| Trích xuất trường (held-out) | Hạn đăng ký 0,82 accuracy; giờ hạn: không bịa lần nào; quy mô đội tối đa 1,00; lệ phí 1,00; hình thức 0,64 (yếu nhất) |
| Khử trùng lặp (67 bản ghi, 2.211 cặp) | F1 0,90 (precision 1,00), so với 0,35 khi chỉ so tiêu đề mờ; đã tinh chỉnh trên chính bộ này, nên là cận trên |
| Tìm kiếm (36 truy vấn, 31 cuộc thi) | Hybrid nDCG@10 0,84, MRR 0,97, Recall@10 0,80; tốt hơn từng thành phần riêng lẻ |
| Trích kỹ năng (held-out 22 câu) | F1 0,83; ít lỗi bẫy hơn cách bỏ dấu đơn giản; giới hạn chính là độ phủ alias |
| Ghép đội (dữ liệu **tổng hợp**, 40 bài/kích thước) | CP-SAT đạt tối ưu 40/40 (pool 10 và 20); greedy 37/40; baseline từ khóa/tương đồng kém hơn 15–27 % |
| Hiệu năng API (laptop, 1 worker) | Tìm kiếm p95 < 40 ms; Composer p95 113 ms; tối ưu CP-SAT với 3 phương án p95 120 ms |
| Core Web Vitals (**lab**, không phải field) | Máy tính: LCP 124–240 ms. Điện thoại (CPU chậm 4×, mạng chậm): LCP 0,88–2,23 s. CLS 0. INP ≈ ≤ 152 ms. Tất cả trong ngưỡng "good" |
| UI/UX | Ảnh chụp kiểm tra desktop/điện thoại/dark mode; không tràn ngang trên 390 px; token màu đạt tương phản AA |
| Triển khai | **Chưa triển khai.** Không có URL công khai |

**Giao thức đánh giá:**

- Nhãn do một người (nhà phát triển) gán.
- Tách bộ phát triển và bộ held-out lấy mẫu sau khi sửa luật.
- Dữ liệu tổng hợp được ghi rõ.

## 5. Giới hạn

- **Dữ liệu:**
  - Hiện có 45 cuộc thi: 31 đã công bố, 14 chờ kiểm duyệt, 22 đang/ sắp mở đăng ký. Con số này **dưới mục tiêu
    50–100**.
  - Nguồn mở tiếp cận được chủ yếu là báo. Facebook, Devpost, Kaggle, Brandsvietnam, Thị trường Tài chính Tiền tệ
    không thu thập tự động được, vì điều khoản hoặc vì máy chủ chặn bot. Những nguồn này chỉ nhận qua đăng tin thủ
    công.
- **Thông tin xác thực và quyền còn thiếu:**
  - SMTP: môi trường dev chỉ ghi email ra log.
  - GitHub OAuth app (client id/secret): xác minh bằng mã trong bio vẫn chạy.
  - GitHub token: chỉ để tăng giới hạn API.
  - Khóa Fernet cho production.
  - Quyền khai thác dữ liệu từ Ybox/Devpost (nếu muốn crawl sâu hơn).
- **Chưa hoàn thành hoặc chưa kiểm chứng:**
  - Bộ trích xuất LLM tùy chọn: chỉ khai báo dependency, chưa nối. Nếu thêm, cần kiểm tra mọi giá trị phải xuất
    hiện trong văn bản nguồn.
  - Docker image chưa build trên máy này: ổ C còn 17 GB (97 %), build sẽ tải vài GB.
  - CI workflow (`.github/workflows/ci.yml`) đã viết nhưng chưa chạy, vì repo chưa có remote.
  - Chưa có dữ liệu người dùng thật, nên hiệu quả ghép đội ngoài đời và Web Vitals thực tế chưa đo được.
- **Kỹ thuật và nghiên cứu:**
  - Trích "hình thức" (online/offline) còn yếu.
  - Khử trùng lặp chưa xử lý được cặp khác ngôn ngữ.
  - Embedding dùng riêng thì yếu trên corpus này.
  - Nhãn đánh giá chỉ một người gán.
  - Cảnh báo dev "Encountered a script tag" trên trang 404 chỉ xuất hiện ở chế độ dev.
- **Cần chủ dự án quyết định:**
  1. Logo dùng nét chữ Segoe UI đã chuyển thành path: cần xác nhận quyền sử dụng, hoặc vẽ lại bằng Be Vietnam Pro
     (xem `THIRD_PARTY_NOTICES.md`).
  2. Có commit ba file gốc (`initialization-prompt.md`, `logo-prompt.md`, ảnh logo tham chiếu) vào repo không?
     Hiện để ngoài git, không xóa.
  3. Có xin phép Meta/Devpost/Ybox để mở rộng nguồn không?
  4. Chọn nơi triển khai và rà soát pháp lý về dữ liệu cá nhân trước khi mở cho người dùng thật.

## 6. Bàn giao

- **Chạy:**
  - Lần đầu: cài đặt và nạp dữ liệu theo `README.md`.
  - Hằng ngày: bật Docker Desktop rồi chạy `npm run dev:all` ở thư mục gốc. Lệnh này tự bật Postgres, chạy
    migration, rồi khởi động API (8010), worker và web (3010) trong một terminal. Ctrl+C dừng tất cả.
- **Cấu hình:** `.env.example` liệt kê mọi biến `CONEXUS_*`. Không commit `.env`.
- **URL:** chỉ chạy local, chưa có triển khai công khai.
- **Git:** nhánh `main`, commit cuối là commit chứa báo cáo này (`git log -1`). Chưa push lên remote nào.
- **Vận hành dữ liệu:**
  - Trang `/admin`: hàng kiểm duyệt, nguồn (tạm dừng hoặc đồng bộ), job lỗi (chạy lại), gộp/tách cuộc thi, báo cáo
    vi phạm, nhật ký kiểm toán.
  - `cli reprocess` chạy lại trích xuất khi sửa luật. `--reset` bị cấm trong production.
  - `cli create-admin --email …` tạo quản trị viên thật.
  - Fixture dev (`dev-fixtures`, mật khẩu `conexus-dev-2026`) bị từ chối khi `CONEXUS_ENV=production`.
  - Đánh giá lại: `uv run python -m eval.<…>` (xem `docs/evaluation.md`).
