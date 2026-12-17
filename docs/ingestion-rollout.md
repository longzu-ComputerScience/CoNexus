# Diễn tập ingestion và kế hoạch đưa vào vận hành

Nhánh `dev/ingestion-integration`, gốc `aa7e486`. Cập nhật ngày 15/12/2026, giờ Việt Nam. Chưa có phê duyệt cho production.

## Kiểm tra trước CI ngày 15/12

Agent A đánh giá G1 và G2 có điều kiện tại `aab7984`. Các kết quả dưới đây là tự kiểm tra phần bổ sung. Chưa có review độc lập cho các commit sau đó.

- **G2 riêng Ybox** đã chạy ngày 14/12 trên `0a532f3`. Đã đối chiếu 11 tệp trong manifest của `CoNexus-G2-Ybox-0a532f3.zip` (SHA-256 `1821f739f349dedea3b2936a20c2ae1c70005e7ca07ce16275be89aae9d3892e`). Một lượt sync tìm 18 URL mới trong 49 mục. 43 job thành công sau 45 lần nhận, 0 lần ngoài phạm vi. Hai tài khoản thử, bốn lượt theo dõi, một thư chờ và 13 job có sẵn. Thư không bị thử gửi, không có thông báo, cả 13 job giữ nguyên. Không chạy lại nguồn sau hai bản sửa dưới đây.
- **Dữ liệu cũ** giữ đủ 282 liên kết tài liệu, 3.135 giá trị trường và 250 bản ghi lịch sử. Có thay đổi dữ liệu khi đọc lại, gồm ID mới cho 14 điều kiện và 98 yêu cầu. Ba hồ sơ đổi nội dung yêu cầu, không mất vai trò. Cần duyệt các khác biệt này trước pilot.
- **Thứ tự ngày** cho phép cùng ngày và so các mốc còn lại khi thiếu mốc giữa. Hồ sơ mới Hiểu pháp luật và hai hồ sơ cũ Olympic tiếng Anh, video phòng chống tác hại thuốc lá đều có hạn sau ngày kết thúc. Cả ba chuyển `review` với lý do `date_order`, API công khai trả 404. Kiểm tra khi xử lý lại từng hồ sơ, không sửa hàng loạt khi migration. Trong 12 hồ sơ mới từng công khai, 11 vẫn công khai, CamerAmore bổ sung thành 12. Hạn đăng ký Women & Biosphere là 20/01/2027, hạn nộp bài quy đổi sang giờ Việt Nam rơi vào 21/01.
- **Mã thoát** tại `b630df8`. Lượt G2 cũ trả 1 do hai lần thử lỗi đã phục hồi. Nay `--drain` trả 0 khi hoàn tất, vẫn ghi `failed_attempts`. Trong phạm vi nhận việc, có `failed` hoặc `dead` mới, job đến hạn còn chờ, retry đang đợi hoặc job còn chạy đều trả 1. Xem `terminal`, `due`, `retry_pending`, `running` ở cuối log. Lỗi lịch sử, lịch chạy lần đầu trong tương lai và job bị chặn ngoài phạm vi cần theo dõi riêng.
- **Thử trực tiếp mã thoát** bằng tiến trình con trên DB riêng, tắt scheduler, dùng job kiểm thử và thời gian chờ retry thật. Hai job đến hạn với `--max-seconds 0` trả 1. Xử lý hai job trong ba lần thử trả 0, log giữ `failed_attempts=1`. Job thiếu handler trả 1 với `terminal=1`. Lượt tiếp theo trả 0, vẫn giữ job lỗi và chưa chạm vào job hẹn ngày mai.
- **Hết hạn** tại `93400df`. All Around The World đã được công khai lúc 20:11:54 sau hạn 20:00 ở lượt riêng Ybox. Bộ lọc còn hạn nay xét cả giờ Việt Nam. Đúng mốc vẫn hợp lệ, thiếu giờ thì tính hết ngày. Sau hạn, hồ sơ đã công khai vẫn xem được, mất nhãn mới và rời danh sách còn hạn. Edge trên bản build local xác nhận trạng thái đã đóng, ẩn nút đăng ký, hồ sơ sắp hết hạn vẫn xuất hiện và hồ sơ chờ duyệt trả 404.
- **Cài mới local** từ bản trích Git, áp dụng đúng sáu tệp mã và test đã sửa, không nạp `.env` thật. Windows, Python 3.12.9, uv 0.13.13, `uv sync --frozen --offline --extra llm` dùng cache, Node 24.13.0, `npm ci`. PostgreSQL 16 có pgvector, pytest 402 đạt với 4 cảnh báo, dùng `--basetemp` riêng do lỗi quyền thư mục tạm mặc định. Ruff, ba lệnh đánh giá ngoại tuyến của CI, actionlint cả hai workflow, lint, typecheck và build web đều đạt. Chưa thử gói embeddings của worker hoặc GitHub runner Ubuntu với Node 22 và uv 0.13.9.
- **Tương thích đọc** trên DB thử, API `aa7e486` đạt 4/4 ở cả `c8f2a4e6b1d3` và `83e0b4c11e5a`. API mới đạt 4/4 ở schema mới. Đã gọi `/healthz`, `/readyz`, danh sách và chi tiết công khai. Chưa xác nhận toàn bộ thao tác ghi của phiên bản cũ trên schema mới.

## Kết quả diễn tập ngày 14/12 trước lượt riêng trên `0a532f3`

Đã kiểm tra xuyên suốt hai cuộc thi thật do worker tự tìm và xuất bản theo chính sách hiện có, từ nguồn đến giao diện trên máy thử. Trong lượt kiểm tra chín nguồn, cả 12 hồ sơ mới được công khai đều đến từ Ybox. Một lượt lấy dữ liệu sau nhiều ngày gián đoạn không đo được tốc độ phát hiện khi chạy liên tục. Cần xem lại quyền sử dụng nguồn, độ đúng của hạn và tác động của thay đổi lên hồ sơ cũ trước khi đưa vào vận hành.

Bản sao dùng catalog production lưu ngày 10/12 lúc 03:01, SHA-256 `4e859bd0cf6df634775f7871651206bbdf7d365466e10575f1ad325bcb5a840e`. Khi đối chiếu API public, cả 47 slug, tên và hạn khớp. Không có snapshot mới của bảng nội bộ hay hàng đợi production. G2 đã diễn tập trên dữ liệu giới hạn. Cần Agent A xem xét các sai biệt và tính đại diện của bản sao trước khi chấp nhận G2.

## Thay đổi để review

| WP | Commit | Trạng thái và giới hạn |
|---|---|---|
| 0 | Chủ dự án | Chờ xoay vòng và vô hiệu hóa các khóa cũ, xác nhận điều khoản Ybox và môi trường. Không sửa tệp môi trường thật. Worker mới bỏ qua cache dù biến cũ còn tồn tại. |
| 1 | `3e8dc78`, `09203ec`, `73e40ab` | Tách fetch trực tiếp và replay chỉ đọc. Thiếu trang báo lỗi, không gọi mạng dự phòng. Cache không cập nhật thời điểm đồng bộ, lấy tài liệu hoặc xác minh hồ sơ. Replay đánh giá tài liệu và ghép kỳ mặc định in kết quả, đường dẫn lưu phải mới. |
| 2 | `9533f07`, `73e40ab` | Áp dụng chính sách trước khi gửi URL và qua từng redirect, kể cả robots và poster. HTTP 401/403 hoặc robots cấm dừng truy cập, nguồn bị chặn khi đồng bộ danh sách. Lỗi DNS, mạng, 5xx và 429 không cho phép đi tiếp nhưng vẫn thử lại. Khoảng đồng bộ tăng gấp 2 rồi 4, thành công trả về chu kỳ gốc. Lưu thời hạn Retry-After theo host. Facebook bị từ chối, Devpost và Kaggle vẫn nhận URL thủ công. |
| 3 | `57a11a0`, `1d48cd9` | Ưu tiên sync từ scheduler và CLI 40, refresh 45, tài liệu refresh 48, tài liệu từ danh sách 50. Test còn tám nguồn đến hạn được xử lý trước 50 tài liệu. Sau khi offline, scheduler lập một job cho mỗi nguồn đến hạn, không phát lại từng slot đã trôi qua. |
| 4, 7 | `4918e66` | Ybox lấy được tiêu đề 49/49 thay cho 10/49 trên mẫu đã kiểm tra. Sitemap sắp ngày có và không có múi giờ theo UTC. Danh sách HTML mặc định một trang, tối đa ba, dừng theo giới hạn mục, URL trùng hoặc đã biết. Bài ra ngoài cửa sổ vẫn có thể bị lỡ. |
| 5 | `d8d029c`, `73e40ab`, `c1a0f2e` | Lịch sử tải thành công và lỗi trong `source_sync_runs`, dọn sau 90 ngày khi housekeeping hoạt động. Admin xem lần đọc, lần có URL mới, số công khai 30 ngày và cảnh báo. Ngưỡng kiểm tra là ba giờ cho drain và hai chu kỳ gốc cho nguồn. Thiếu lịch sử trước migration. Một hồ sơ có thể liên kết nhiều nguồn. |
| 6 | `57a11a0` | Workflow chạy thủ công tách khỏi lịch, cùng nhóm concurrency. Chỉ kiểm tra tĩnh bằng actionlint. Cần 72 giờ đo hoạt động thật sau khi được duyệt. |
| 8 | `4918e66` | Năm nguồn mới ở trạng thái `paused` trong registry. Chỉ bật trong DB thử riêng. Tách nguồn hoạt động Hội Sinh viên khỏi nguồn thủ công. Chưa đưa IUH vào registry vì feed đề xuất trả 404, feed thay thế chỉ thấy tin cũ đến 27/10/2025. |
| 9 | `57a11a0` | Job theo ngày UTC, tối đa 30 hồ sơ công khai còn hoạt động. Ưu tiên có người theo dõi, gần hạn và tài liệu chính thức. Bỏ qua tài liệu vừa đọc trong ba ngày, bản lịch sử, trích đoạn duyệt thủ công và URL do người dùng gửi. |
| 10 | `09203ec` | 42 trang development thuộc 38 kỳ và 20 host, 23 trang Ybox. Có nhãn và hash, kiểm tra tách nguồn, thời gian và kỳ thi. Cần tập độc lập do người thu thập. Không lưu toàn văn vào Git. |
| 11 | Chưa nhập luật | Thử ngoại tuyến tăng rất ít trên development. Chờ tập chưa dùng để viết luật. |
| 12 | `d8d029c`, `73e40ab` | Một URL có một bản hiện hành. Giữ bản cũ cùng bằng chứng và liên kết. Đối chiếu chuỗi tên, số kỳ, năm, lịch, đơn vị và biểu mẫu. Khi chưa rõ thì chờ duyệt. Chặn nhập dở dang khi nguồn thứ hai có xung đột cả tên lẫn thông tin tham gia. |
| 13 | `09203ec`, `73e40ab` | Chỉ công việc do `catalog.enrich` chọn có thể yêu cầu mô hình khi bật, tối đa 10 trang mỗi lượt lập kế hoạch thật và có giới hạn cuộc gọi. Job thường chỉ xác minh lại bằng chứng cũ. Không thử inference trả phí. Chưa xác nhận hiệu quả hay chi phí trên tập mới. |
| 14 | `57a11a0`, `73e40ab`, `c1a0f2e`, `74bba8a` | Worker thử chỉ nhận job danh mục được chỉ định và giữ thay đổi cần duyệt. Quyết định phát hoặc bỏ do admin thực hiện. Mốc mâu thuẫn bị chặn ở giao diện, API và đường gửi đã duyệt. Thư cũ từ một giờ trở lên bị loại ở đường retry của worker. Cần rà lại mốc này nếu thêm loại thư mới. |
| 15 | `501acc0` | Lời chào độc lập khi trả lời trực tiếp không kích hoạt tìm cuộc thi. Câu có yêu cầu tìm kiếm vẫn đi theo luồng công cụ. |

## Bằng chứng G2

Khôi phục vào PostgreSQL 16 + pgvector riêng trên loopback, lưu tạm trong RAM. Bản gốc ở revision `d7e1f3a9c2b4`. Chỉ lấy nguồn (28), cuộc thi (65), tài liệu (282), vòng (56), điều kiện (87), yêu cầu (468), giá trị trường (3.135) và lịch sử thay đổi (250). Dùng dữ liệu tham chiếu của repo. Loại tài khoản, phiên, bài gửi cá nhân, thông tin người gửi, token, email, lịch sử nhắn tin, bản ảnh, vector và hàng đợi. Không chạy trên DB phát triển hay máy chủ production. Test quyền admin và các tác vụ gửi dùng DB fixture độc lập.

Đã nâng đến `c8f2a4e6b1d3`, thử nâng lên head, hạ về mốc này và nâng lại. Hai migration mới theo thứ tự là `6ce1af23b82d` và `83e0b4c11e5a`. Khi đã có nhiều bản cùng URL, migration từ chối hạ phiên bản làm mất lịch sử.

### Lần chạy chín nguồn

Bật scheduler và `CONEXUS_NOTIFY_CHANGES_HOLD=true`, tắt semantic, LLM, SMTP và embedding. Chạy riêng từng lượt `python -m conexus.worker --drain --max-seconds 540`. Không dùng cache. Mốc 540 giây dừng nhận thêm job. Một job đang chạy được hoàn tất.

| Chỉ số | Lượt 1 | Lượt 2 |
|---|---:|---:|
| Thời gian cả tiến trình | 550,3 giây | 403,0 giây |
| Job thành công | 100 | 80 |
| Tài liệu đã xử lý | 90 | 80 |
| Tài liệu còn chờ | 80 | 0 |
| Job lỗi | 0 | 0 |

| Nguồn | Mục | URL mới | Job tài liệu | Loại theo tiêu đề |
|---|---:|---:|---:|---:|
| youth-plus-cuoc-thi | 15 | 2 | 10 | 1 |
| fpt-university | 10 | 10 | 8 | 2 |
| ueh-uii | 10 | 0 | 1 | 0 |
| uit-ctsv | 10 | 1 | 1 | 0 |
| uscihub | 10 | 0 | 0 | 0 |
| ybox-cuoc-thi | 49 | 17 | 42 | 1 |
| vnexpress-giao-duc | 60 | 60 | 53 | 7 |
| thanhnien-giao-duc | 50 | 50 | 43 | 7 |
| tdtu-cecs | 1 | 0 | 1 | 0 |
| Tổng | 215 | 140 | 159 | 18 |

Chín lần đọc trả HTTP 200. Có cả URL đã biết cần đọc lại trong 159 job. `catalog.refresh` bổ sung 11 job. Trong 170 tài liệu có 52 được ghép hoặc xử lý thành hồ sơ, 101 bỏ qua, 17 cần duyệt. Số hồ sơ tăng 65 → 80, trong đó `published` 46 → 58, `review` 17 → 20. Giữ nguyên một `disputed` và một `archived`. Có 7 job poster còn chờ đúng thiết kế, chưa thử lần nào. Không có email, thông báo hoặc thay đổi significant mới trong hai lượt này.

### Truy vết cuộc thi thật

[Thông báo Ybox](https://ybox.vn/cuoc-thi/toan-quoc-co-hoi-nhan-30000000-vnd-tai-cuoc-thi-thiet-ke-ruc-ro-sac-mau-viet-do-fujifilm-business-innovation-to-chuc-2026-mien-phi-tham-du-6b1942bb9df52c6bbbec791d) về **Rực Rỡ Sắc Màu Việt** chưa có trong bản gốc khi kiểm tra tên, slug và mã cuối URL. Không nhập URL bài, không thêm hồ sơ thủ công và không thay ngưỡng công khai.

| Bước | Kết quả ngày 14/12 |
|---|---|
| Đồng bộ | Job `df3bf8b6-34af-4d70-91c3-c715768c0d79`, run `29fbd627-a44d-43e4-b3b9-635de7580765` từ 17:38:45 đến 17:38:52 |
| Phát hiện | 17:38:52, tài liệu `5ac91ad0-8ff8-4a50-aa92-f348d7a6cfbe` |
| Job tài liệu | `843071e7-e29f-45b0-8fcc-8b64cfd5289c`, HTTP 200 lúc 17:44:01, phân loại `competition` với điểm 14,75 |
| Trích xuất và lưu | Hạn nhận bài 01/04/2027. Quyết định `new`, trạng thái `published` lúc 17:44:01.524. ID PostgreSQL `87d9459a-d41a-439f-933b-1991374a5d00` |
| API | `GET /api/competitions/ruc-ro-sac-mau-viet-2027` trả 200, đúng tên, hạn và `is_new=true` |
| Giao diện | Playwright điều khiển Edge trên bản build Next.js local. Mở tìm kiếm tên cuộc thi, bấm thẻ, đối chiếu tiêu đề và ngày ở trang chi tiết. Cả 1440 và 390 px không tràn ngang hay lỗi JavaScript. Chặn tài nguyên ngoài loopback trong trình duyệt. |

Từ khi thấy URL đến lúc công khai mất khoảng 309 giây. Đây là độ trễ trong hàng đợi và xử lý tại chỗ. Muốn đo từ lúc nguồn đăng cần thêm mốc đăng đáng tin cậy. Slug mang năm suy từ hạn. Không suy ra nhãn kỳ chính thức từ slug.

### Sai lệch phát hiện khi diễn tập

- Lượt thăm dò đầu cho thấy nguy cơ mất 37 giá trị khi HTML đổi và bộ đọc thường thiếu bằng chứng từng do mô hình lấy. Ba trang bổ sung có tiêu đề chung cũng bị nhận sai là đổi kỳ. Đã thêm kiểm tra lại trích dẫn và đích liên kết trên trang mới, bảo vệ giá trị cần duyệt và so lại định danh trang bổ sung. Không dùng LLM để khắc phục.
- Ở hai lượt chín nguồn nêu trên, không mất hồ sơ nào trong 65 hồ sơ cũ, không thay `first_published_at`, không thay nội dung 250 bản ghi lịch sử, vòng và điều kiện cũ. Sáu hồ sơ công khai được bổ sung chủ đề. Hai hồ sơ chờ bổ sung tổng quan. Một tài liệu liên quan Vietnam Track cần duyệt lại. Có 27/62 hồ sơ có chênh lệch yêu cầu theo phép so sánh bỏ ID dòng. Còn 5 khi bỏ cả ID kỹ năng. Không thể kết luận bằng cách bỏ khóa kỹ năng. Xem phép so theo slug ở phần kiểm tra cuối.
- Hồ sơ đang chờ duyệt **Không Một Mình** có thêm bằng chứng từ Ybox, khác tên, đối tượng và liên kết đăng ký. Trước bản sửa cuối, ba trường cũ chuyển sang xung đột nhưng các trường khác được nhập luôn. Giá trị một người khiến bốn vai trò bị bỏ. Bản sửa dùng savepoint để chuyển tài liệu phụ có xung đột định danh sang hàng chờ và giữ nguyên hồ sơ. Điều này không giải quyết lỗi đọc “cá nhân hoặc nhóm” trên một trang đơn lẻ.
- **Kiểm tra lại sau bản sửa cuối** dùng bản sao sạch khác, nâng lên head. Chỉ gọi `python -m conexus.cli sync --source ybox-cuoc-thi`, tắt lập lịch cho lượt này, chạy drain với hold. Từ 18:15:16 đến 18:19:35, 1 sync và 42 job tài liệu thành công, không lỗi. 17 URL mới, 12 hồ sơ công khai mới, 2 hồ sơ review mới. Không gửi thông báo, không gửi thư. Cả 282 liên kết tài liệu cũ, 3.135 bản ghi giá trị và 250 bản ghi lịch sử được giữ. Với Không Một Mình, job `b40cb227-1bf3-4c6d-a401-2b761874c314` trả `cross_source_identity_conflict`. Hồ sơ, 68 giá trị, 8 yêu cầu và 2 điều kiện ban đầu khớp. Trên toàn bộ tập cũ, có 110 dòng yêu cầu được tạo lại. Sau khi loại ID dòng và ID kỹ năng, bốn hồ sơ còn chênh lệch, không mất vai trò.
- Cùng lượt đó, worker tự phát hiện lại Rực Rỡ Sắc Màu Việt lúc 18:15:23, job `ed76b827-e449-47e3-9161-e9b59b052f99` công khai lúc 18:17:53. API và hai kích thước giao diện đều đạt lại. ID mới trên bản sao này là `1e23ad23-e244-43ae-97a8-ed4f40895ea7`. Không cộng số hồ sơ giữa các bản sao. Sau đó tiếp tục chạy scheduler cho tám nguồn còn lại trên bản sao của lượt Ybox này.
- Trong 12 hồ sơ mới tự công khai, 11 khớp URL có nhãn development. Hạn trùng 9/11. Women & Biosphere có ngày nguồn trích 20/01/2027 và nhãn 21/01/2027, cần kiểm tra giờ và múi giờ. Một cuộc thi tìm hiểu pháp luật có khoảng thời gian tổ chức kết thúc 19/08/2027, chưa đủ căn cứ là hạn đăng ký. Ngày kết thúc cuộc thi đó lại bị gán là 20/02/2027, sớm hơn hạn. Có thêm hai ca ngày kết thúc sớm hơn hạn đã có từ bản gốc (Olympic tiếng Anh và cuộc thi phòng chống thuốc lá). Một hồ sơ ngoài tập nhãn. Chưa thể báo precision pilot hoặc đạt mục tiêu 95%.

### Kết quả chốt sau khi bảo vệ hồ sơ cũ

Tiếp tục từ lượt Ybox cô lập đã nêu. Tám nguồn còn lại đến hạn, Ybox chưa đến hạn lần nữa. Không có worker chạy chồng. Bảng dùng thời gian heartbeat trong DB, không tính thời gian offline giữa các lượt.

| Phạm vi | Giây hoạt động | Job đạt | Tài liệu xử lý | Tài liệu đang chờ sau lượt |
|---|---:|---:|---:|---:|
| Ybox riêng, tắt scheduler | 259,1 | 43 | 42 | 0 |
| Scheduler và refresh, lượt 1 | 540,2 | 110 | 101 | 27 |
| Xử lý tiếp, lượt 2 | 135,7 | 27 | 27 | 0 |

Hai tiến trình cuối mất 541,6 và 137,0 giây kể cả khởi động. Tổng thời gian worker hoạt động cả ba lượt là 935,0 giây. Mỗi nguồn có đúng một lần sync thành công, cùng tổng 215 mục, 140 URL mới và 18 mục loại sớm. Cả 180 job thành công sau một lần thử. Trong 170 tài liệu, 51 được xử lý thành hồ sơ, 101 bỏ qua và 18 cần duyệt. Số tài liệu cần duyệt tăng một do chặn xung đột Không Một Mình. Có 12 hồ sơ công khai mới, 3 hồ sơ chờ duyệt mới. DB cuối có 58 published, 20 review, 1 disputed và 1 archived. Bảy job poster chưa chạy. Không có tài khoản, email, thông báo hay sự kiện chờ phát trên bản sao này.

**Đối chiếu dữ liệu cũ.** Cả 65 hồ sơ còn nguyên ID và trạng thái. Vẫn có sáu hồ sơ đổi chủ đề và hai hồ sơ bổ sung tổng quan, không đổi hạn cũ. Không còn sai lệch ở các liên kết của 282 tài liệu, 3.135 bản ghi giá trị, 250 bản ghi lịch sử, các vòng và điều kiện cũ. Kiểm tra loại các cột cập nhật kỹ thuật, vector và chỉ mục tìm kiếm.

Bảng ánh xạ ID và slug của 171 kỹ năng khớp giữa API công khai và PostgreSQL phát triển khi đọc. Có 123 ID khác trong DB khởi tạo mới. Do vậy chỉ trên bản sao thử nghiệm đã quy đổi theo slug cho 108 tham chiếu cũ còn lệch sau lượt Ybox, trước khi đọc tám nguồn khác. Không suy ra production lệch local từ thứ tự ID khi seed. Trên 62 hồ sơ cũ có yêu cầu, so sánh theo vai trò, slug, nguồn suy ra, mức quan trọng và lý do cho thấy năm khác biệt.

| Hồ sơ | Khác biệt |
|---|---|
| Olympic tiếng Anh | Thêm `education-learning` |
| Giải pháp đô thị xanh | Thêm `social-impact` |
| AI Agents in Action | Thay `design` bằng `education-learning` |
| Startup Challenge | Thêm `education-learning` và `social-impact`. `fintech` ở vị trí 11, ngoài giới hạn 10 kỹ năng của bộ tạo yêu cầu |
| Hùng biện tiếng Trung | Chỉ thay đổi lý do |

Không mất vai trò. Các kỹ năng thay đổi đều thuộc nhóm suy ra, mức `nice`. Chưa đo tác động lên thứ hạng đội, giữ nguyên thuật toán gợi ý. Agent A cần đánh giá các thay đổi này trước khi chấp nhận G2.

### Bài đăng sau ngày chụp catalog

Trong 12 hồ sơ mới tự công khai, 9 bài ghi ngày trước 10/12, 1 bài cùng ngày và 2 bài sau ngày chụp (11 và 14/12). Tất cả mốc nguồn đều là 07:00 giờ Việt Nam nên chỉ dùng phần ngày. Độ trễ từ khi worker thấy URL đến lúc công khai trên chín nguồn ở lượt đầu có P50 320,8 giây và P95 383,4 giây. Khi chạy riêng Ybox, cùng 12 hồ sơ có P50 162,6 giây và P95 224,9 giây. Khác biệt tải và thứ tự xử lý khiến hai phép đo chưa đủ để đánh giá lịch production.

[All Around The World](https://ybox.vn/cuoc-thi/hn-co-hoi-nhan-tong-giai-thuong-len-den-10000000-vnd-tai-cuoc-thi-all-around-the-world-do-clb-tieng-anh-hoc-vien-tai-chinh-to-chuc-2026-mien-phi-tham-du-6b17cb621bf2bc6bb4f0ec00) ghi ngày 14/12. Không có slug, tên hoặc mã bài Ybox trong bản gốc. Lệnh sync chỉ chọn nguồn, không truyền URL bài.

| Bước | Kết quả ngày 14/12 |
|---|---|
| Discovery | Job `961417ca-73ac-45fb-99c9-8f22cb1e66b9`, run `c01a2af2-1821-4148-8e0b-41979f00a9ce`, thấy bài lúc 18:15:23.330 |
| Fetch | Tài liệu `fcb28b65-42b5-4f53-9d6a-2cd8e1dc9040`, job `1fc3e2fa-b405-43ee-a0ee-2f2c04707bf5`, HTTP 200 lúc 18:18:11.328 |
| Trích xuất và công khai | Điểm 24,25, hạn 20:00 ngày 14/12/2026. Quyết định `new` và `published` lúc 18:18:11.431. ID PostgreSQL `f924482e-6502-4fdd-b7dd-9df1fd630b7d` |
| API và giao diện | `GET /api/competitions/all-around-the-world-2026` trả 200 và `is_new=true`. Tìm theo tên rồi mở chi tiết trên Edge ở 1440 và 390 px, đúng hạn, không tràn trang hoặc lỗi JavaScript. |

Tệp bằng chứng đính kèm riêng có `rehearsal-checks.json` cho từng bản sao, `verification.json` cho các kiểm tra và 16 ảnh màn hình. `G2-*` là lượt đầu, `verified-*` và `second-*` là hai ca xác minh sau sửa, `sources-*` và `review-*` là kiểm tra admin trên bản sao QA. Không cộng số job giữa các bản sao kế thừa.

### Năm nguồn thử nghiệm

Bản sao riêng từ sau hai lượt chín nguồn, trước chốt sửa xung đột. Năm danh sách HTTP 200, 44 URL mới, 13 mục loại sớm, 31 tài liệu được đọc. 36/36 job thành công. Mười hồ sơ mới gồm sáu công khai và bốn chờ duyệt.

| Nguồn | Mục | Đã xếp đọc | Công khai mới | Chờ duyệt mới |
|---|---:|---:|---:|---:|
| Hội Sinh viên | 9 | 9 | 2 | 2 |
| UIT hoạt động | 5 | 5 | 1 | 0 |
| PTIT Viễn thông | 10 | 2 | 0 | 1 |
| PTIT IEC | 10 | 9 | 1 | 0 |
| CTU Đoàn thanh niên | 10 | 6 | 2 | 1 |

Hội Sinh viên còn gắn thêm nguồn cho S-Talent đã có, không tạo bản trùng. Hai thay đổi bị giữ là tên và ngày mở đăng ký. Không có email hay thông báo. S-Talent ở trang ba, thông báo UIT ở trang hai trong lần kiểm tra. Một số cuộc thi đã hết hạn khi phát hiện. Chưa dùng số lượng công khai để đánh giá lợi ích dài hạn. Giữ chu kỳ UEH UII và USciHub đến khi có số liệu 30 ngày.

**Vấn đề khi bật nguồn Hội Sinh viên.** Trang S-Talent ghi thời gian check-in đến 09/01/2027. Bộ đọc dùng nhầm mốc này làm ngày mở đăng ký sau hạn 25/12/2026. Lượt thử đầu giữ thông báo nhưng admin vẫn có thể duyệt nhầm. Sau `74bba8a`, trên bản sao QA của pilot có đủ 14 dòng nguồn, Playwright xác nhận hai cỡ màn hình đều hiện cảnh báo và khóa nút duyệt cho mốc mâu thuẫn. API từ chối với HTTP 409. Bỏ mốc này và duyệt thay đổi tên đều trả 200. DB có đúng một job đã duyệt chờ xử lý, 0 lần thử và 0 thông báo hoặc thư. Nếu mốc chỉ trở nên mâu thuẫn sau khi duyệt, worker kiểm tra lại trước khi gửi. Đây là chốt an toàn cho thông báo. Dữ liệu nguồn vẫn cần kiểm duyệt, chưa nên bật nguồn này.

## Kiểm thử và giới hạn của số liệu ngày 14/12 trước lượt riêng Ybox

| Hạng mục | Kết quả |
|---|---|
| Backend | Mốc gốc 335 test. Bản chốt 381 đạt trên PostgreSQL thử nghiệm, hai cảnh báo phụ thuộc Starlette TestClient và PySocks. Các ca lỗi nguồn, gia hạn qua năm, đổi kỳ, lệnh phát hoặc bỏ và thư hết hạn dùng dữ liệu kiểm thử. |
| Tĩnh và CI local | Ruff check và format, actionlint workflow worker, `eval.skills` held-out, `eval.resolution` và `eval.matching --instances 10 --pools 10,20` hoàn tất. Chưa chạy GitHub CI. |
| Web | `npm run lint`, `npm run typecheck`, `npm run build` đạt với dependencies đã có. 47/47 bài Playwright đạt trên Microsoft Edge. Chạy riêng tìm kiếm và chi tiết cùng màn hình admin ở 1440/390 px, không lỗi JavaScript hoặc tràn ngang trang. Bảng nguồn có thể cuộn ngang trong khung trên điện thoại. Dùng bản sao cô lập và dev fixtures cho test trình duyệt. Chưa kiểm tra cài mới. |
| Replay tài liệu | 40 trang held-out cũ. Precision 0,833, recall 0,909, F1 0,870. Hạn precision và recall 0,875. Classification và trường khớp kết quả gốc. |
| Ghép hồ sơ | 67 bản ghi, 2.211 cặp, TP 13, FP 0, FN 3. Precision 1,000, recall 0,812, F1 0,897. Kết quả khớp tệp cũ. Tập từng dùng để chỉnh điểm. |
| Trợ lý và semantic | Chọn công cụ trực tiếp 14/15 dev và 15/15 held-out cũ, mỗi tập còn hai lỗi công cụ. Không gọi mô hình. Replay câu trả lời semantic lưu sẵn với 5 trang held-out cũ, 15/15 quyết định điều kiện hybrid đúng, 0 call mới. |
| WP10 và WP11 | Hạn trên 42 trang có 27/36 trường đúng, precision 0,871 và recall 0,750. Chưa trích riêng được 27 mốc nộp, chỉ 1 ca có hai hạn phân biệt. Trên 17 trang cũ có hash, precision 0,857, recall 0,750. Thử nhận cụm thời gian nhận hồ sơ và tránh suy diễn chỉ thi cá nhân giúp precision hạn lên 0,875, recall 0,778, precision quy mô tối đa từ 0,600 lên 0,643. Chưa có mẫu độc lập để chấp nhận. |

Dùng môi trường không nạp tệp môi trường thật, database dùng một lần và đường dẫn kết quả riêng. Từ backend, chạy Ruff, pytest và các lệnh [đánh giá ngoại tuyến](evaluation.md). Với `eval.fields --split archive`, cần đúng ảnh chụp phản hồi theo hash trong kho riêng. Với 42 trang mới chỉ giữ nhãn, hash và số liệu, không giữ bản toàn văn trong dự án. Không thể tái tạo đủ 42 đầu vào chỉ bằng Git hoặc dùng HTML đã thay đổi để thay thế.

Khi diễn tập lại, chặn trước nếu DB không phải bản sao, nếu có tài khoản thật, SMTP, thông tin xác thực ngoài phạm vi, embedding hoặc provider hoạt động. Xác nhận timer không cùng chạy với một worker khác. Ghi mốc và đếm bảng trước khi chạy, so lại trạng thái công khai, ID liên kết, sự kiện, điều kiện, vòng, vai trò và giá trị bằng chứng sau từng lượt. Truy vấn sau chỉ dùng trên bản sao để kiểm tra.

```sql
SELECT s.key, r.started_at, r.finished_at, r.http_status, r.entries, r.new_urls,
       r.queued, r.prefiltered, r.error IS NULL AS ok
FROM source_sync_runs r JOIN sources s ON s.id = r.source_id
ORDER BY r.started_at;

SELECT kind, status, count(*), sum(attempts) FROM jobs GROUP BY kind, status;
SELECT notification_review, count(*) FROM competition_changes GROUP BY notification_review;

SELECT s.key, d.first_seen_at, j.id AS job_id, d.http_status, d.classification,
       d.fetched_at, c.slug, c.publication_state, c.first_published_at, c.registration_deadline_on
FROM source_documents d JOIN sources s ON s.id = d.source_id
JOIN jobs j ON j.kind = 'document.process' AND j.payload->>'document_id' = d.id::text
JOIN competitions c ON c.id = d.competition_id
WHERE c.slug IN ('ruc-ro-sac-mau-viet-2027', 'all-around-the-world-2026');
```

## Checklist phê duyệt và rollback

- [ ] **G0, chủ dự án.** Đổi và thu hồi thông tin xác thực đã lộ của DB, OAuth và nhà cung cấp mô hình. Xác nhận điều khoản Ybox, quyền dùng dữ liệu và ngân sách Actions. Kiểm tra cả ba biến cho phép chạy tay, chạy lịch và giao việc đều tắt.
- [ ] **Trước khi push.** Metadata Vercel ngày 15/12 cho thấy `CONEXUS_DATABASE_URL` và `CONEXUS_PUBLIC_WEB_URL` chỉ có ở production, cùng một mục `CONEXUS_GEMINI_API_KEY` áp dụng cho cả production và Preview. Chưa kiểm tra runtime Preview. Tắt Preview tự động cho nhánh nếu chưa thể cách ly. Nếu dùng Preview, tách DB và URL, chỉ dùng dữ liệu thử, bỏ khóa dùng chung, tắt mô hình, SMTP và mọi worker. Kiểm tra đích kết nối trước khi thử.
- [ ] **G1.** Kiểm tra bảo vệ nhánh và duyệt riêng việc push, mở PR. CI chạy trên `pull_request` và push vào `main`. Chỉ push nhánh tích hợp sẽ không chạy CI. Xác nhận cả backend và frontend xanh cho phiên bản PR cuối, đối chiếu SHA, thay đổi trên main và kết quả review độc lập.
- [ ] **G2.** Người duyệt quyết định chấp nhận bằng chứng đã có, hai hồ sơ cũ rời danh sách công khai, các thay đổi yêu cầu và giới hạn của snapshot ngày 10/12. Đối chiếu lại khi catalog, taxonomy hoặc hàng đợi thay đổi đáng kể. G1 và G2 đều cần hoàn tất trước khi phát hành.
- [ ] **G3, trước merge, cần phê duyệt riêng.** Dừng các đầu kích hoạt, kiểm tra backup và khả năng khôi phục. Dùng kết nối trực tiếp hoặc session, xác minh DB và revision ban đầu. Khi được duyệt, chạy `uv run alembic upgrade head` từ backend của bản đã kiểm tra. Xác nhận `uv run alembic current` là `83e0b4c11e5a` rồi thử API cũ. Dừng nếu có sai khác. Code mới cần schema mới trước khi main tự deploy.
- [ ] **G3, phát hành khi có phê duyệt merge.** Đối chiếu SHA trên Vercel, kiểm tra health, readiness, danh sách, chi tiết, `/admin/operations` và hàng đợi. Rà soát thư cũ, job thủ công, nhắc hạn, GitHub, poster và job chết. Xác nhận quyền tối thiểu, khóa mã hóa trùng API và URL công khai. Không seed hay bật thêm nguồn.
- [ ] **G4, cần phê duyệt riêng.** Chỉ đặt biến repository `CONEXUS_WORKER_MANUAL=on`. Giữ `CONEXUS_WORKER_SCHEDULE` và `CONEXUS_WORKER_DELIVERY` tắt. Trên main chọn workflow_dispatch và xác nhận `confirm_pilot`. Lệnh cố định `--pilot-source ybox-cuoc-thi` chỉ nhận sync Ybox và tài liệu từ danh sách Ybox, không chạy scheduler. Khóa lại quyền chạy tay sau lượt này. Đối chiếu lần đọc nguồn, kết quả drain, hồ sơ, thay đổi held, job ngoài phạm vi và thư chờ với mốc trước chạy. Một mã 0 không xác nhận toàn bộ hàng đợi đã trống.
- [ ] **G5, cần phê duyệt riêng.** Sau các lượt chạy tay ổn định, bật `CONEXUS_WORKER_SCHEDULE=on` nếu được duyệt, lịch phút 17 mỗi giờ. Đo 72 giờ. Giữ delivery tắt. Trước khi duyệt riêng `CONEXUS_WORKER_DELIVERY=on`, phải xử lý và kiểm thử thời hạn hiệu lực theo loại email, rà lại job ngoài pilot và duyệt các thay đổi ở `/admin/operations`. Biến này mở cả các job nền khác. Quyết định duyệt tạo job chờ. Thay đổi bị bỏ hoặc lỗi thời không được phát. Hold chỉ áp dụng cho worker đó, không khóa email của luồng API hoặc worker khác.
- [ ] **G6, sau 14 ngày.** Kiểm tra thủ công 100% hồ sơ tự công khai, báo n, kỳ đúng, hạn đúng, số lỗi, tỷ lệ còn hữu ích và trùng. Mục tiêu precision ≥95%, trùng ≤2%, nhập sai kỳ bằng 0. Đo recall có điều kiện trên ba nguồn theo dõi (mục tiêu ≥90%) riêng với recall theo danh sách độc lập được người thu thập khóa trước khi xem catalog mỗi tuần. Chia tập mới theo thời gian, tên miền và kỳ, loại mọi ca đã xem để viết quy tắc. Sau 30 ngày cân nhắc giảm nhịp hoặc tạm dừng nguồn trên 50 tài liệu và không có cuộc thi hữu ích.

**Quyết định lịch.** Ghi số slot dự kiến, lượt bắt đầu thật, độ trễ trung vị, phút tính phí, job lỗi và thử lại, tuổi job chờ lâu nhất, độ trễ từ nguồn đăng tới web. Nguồn chu kỳ 12 giờ hướng tới P50 ≤12 giờ và P95 ≤24 giờ. Mục tiêu ≥95% lần đến hạn có sync live thành công. Nếu dưới 50% slot trong 72 giờ hoặc trễ trung vị trên 30 phút, đánh giá tác động lên backlog, lỗi, độ trễ phát hiện và chi phí trước khi đổi nền tảng. Không suy uptime từ số ngày đã trôi qua. Không có nguyên mẫu Vercel Schedules, Redis, Celery, trình duyệt crawler hay dịch vụ trả phí mới. Nếu cần thử scheduler khác, phải duyệt riêng, có cơ chế khóa xuyên tiến trình và DB riêng.

**Dừng và khôi phục.** Khi có nhập nhầm kỳ, lỗi quyền nguồn, side effect ngoài dự kiến hoặc job lỗi lặp, ngừng cấp lượt chạy mới, dừng an toàn tiến trình đang chạy và giữ nguyên hàng đợi để kiểm tra. Tắt delivery riêng không chặn worker đang chạy. Không tự phát thông báo tồn, không xóa lịch sử, không chạy reset. Nếu cần quay lui, sao lưu trạng thái mới, đối chiếu số bản mỗi URL và quyết định đang giữ. Chỉ hạ migration khi đã kiểm chứng không mất lịch sử hay trạng thái duyệt. Nếu không đáp ứng, ưu tiên sửa tiến hoặc khôi phục backup đã kiểm chứng theo phê duyệt của chủ dự án.

## Đánh giá nguồn ngày 17/12/2026

Khảo sát 66 trang (trường, khoa, trung tâm đổi mới sáng tạo, nền tảng, báo) bằng bộ tải có kiểm tra robots, sau đó chạy trọn luồng các ứng viên trên một bản sao của catalog.

| Nguồn | Kết quả thử | Quyết định |
|---|---|---|
| Trung tâm KH&CN Trẻ TP.HCM | 3/3 tin là cuộc thi thật (Euréka, TDTU Vibe Coding, Thiết kế chế tạo ứng dụng) | Bật |
| Đoàn Đại học Cần Thơ | 3 cuộc thi trong 10 tin, 1 còn mở | Bật |
| PTIT IEC | 1 cuộc thi trong 10 tin (P-Innovation 2027) | Bật |
| PTIT Viễn thông 1 | 1 cuộc thi trong 10 tin (WIC 2026), chờ duyệt | Bật |
| Hội Sinh viên Việt Nam | 8 tin, phần lớn là buổi tập và sự kiện nội bộ | Giữ tạm dừng |
| UIT hoạt động | Chỉ đăng tin kết quả. Thông báo mời đã có ở nguồn CTSV | Giữ tạm dừng |
| ĐH Khoa học Tự nhiên | 50 tin trong 156 ngày, không có thông báo mời | Không đăng ký |
| Opportunity Desk | 10/12 tin được đăng nhưng link đăng ký trỏ về bản tin, bỏ sót giới hạn quốc gia | Giữ tạm dừng |
| DrivenData, Starfield Labs (lablab.ai) | Điều khoản cấm đọc tự động | Chỉ nhận theo liên kết |
| Sinh Viên Việt Nam (Tiền Phong) | Cấm sao chép khi chưa có văn bản | Không đăng ký |

### Đọc bổ sung hồ sơ đã công khai

Mã ở `051fe43` giữ nguyên luồng `catalog.enrich`. Để trống `CONEXUS_DETAIL_SOURCES` nếu
chưa duyệt nguồn. Khi chạy worker mới với scheduler và danh sách khóa nguồn phân tách
bằng dấu phẩy, job `catalog.details` lập kế hoạch mỗi ngày sau các job thông thường.
Mỗi lượt chọn tối đa 5 tài liệu. Chỉ chọn hồ sơ đang mở hoặc sắp mở, ưu tiên liên kết
chính thức, thể lệ, đăng ký và bằng chứng đã tìm được. URL mới phải thuộc nguồn chính
thức đã đăng ký và được phép. Worker xác minh lại tên và mốc gắn với kỳ thi trước khi
ghi. Bỏ qua redirect đổi URL, replay, nguồn chưa rõ quyền, tài liệu bị thay kỳ hoặc có
nhiều sự kiện. Không suy ra quyền thu thập tự động từ một URL do người dùng cung cấp.

`document.details` đọc bảng, phần thể lệ và FAQ công khai cùng trang hoặc PDF có văn bản.
Chỉ điền trường trống và nối các mốc khi lịch cũ là phần đầu khớp hoàn toàn. Không thay
điều kiện đã sửa tay, hạn đăng ký, ngày kết thúc hoặc trạng thái xuất bản. Với
`CONEXUS_SEMANTIC_READING=on`, có thể gọi mô hình cho phần mô tả thiếu, tính vào
`CONEXUS_SEMANTIC_DAILY_CALLS`. Không lấy ngày, quy mô đội, URL hay giá trị giải từ
mô hình trong job bổ sung. Nguồn đọc thủ công không gọi mô hình. Thời gian chờ thông
thường là 7 ngày. Sau lỗi `unavailable` hoặc `timeout`, có thể thử lại một lần sau ít
nhất 2 phút ở lượt phù hợp tiếp theo. Không chạy vòng lặp thử lại.

Các job này không tạo thư hay thông báo. Trong đợt thử local chỉ nhận đúng loại job
qua `jobs.claim` và `worker.run_one` trong giao dịch riêng, tắt scheduler của tiến trình
thử. `CONEXUS_NOTIFY_CHANGES_HOLD=true` và pilot giới hạn nguồn vẫn loại các job này.
Không dùng lệnh drain thông thường để thử riêng vì có thể nhận cả job gửi thư.
Không bỏ hold trên production để chạy thử. Khi cần dừng, bỏ danh sách nguồn ở lần
khởi động tiếp theo. Việc này không hoàn tác các giá trị đã ghi.

Trong lần thử ngày 17/12, chỉ cho đọc thủ công đúng một trang sự kiện đã được liên kết
ở hồ sơ video. Nguồn có `access_method=manual`, `permission=manual_only` và một
`reviewed_url` xác định. Cần job được đánh dấu đã xem xét. Không thêm nguồn vào lịch.
Đối chiếu Ybox và thể lệ, mốc 23:59 là hạn nộp, không có bằng chứng về giờ đóng đăng ký
riêng. Ngày đăng ký trước đó vẫn hiển thị. Khi kiểm tra hãy mở mục nguồn và thể lệ.

Discovery chỉ theo thêm một chuyên mục trên cùng host nếu không có thư mục RSS.
Thử từ `khoahoctre`, `uit-ctsv`, `ptit-iec` thấy 13 liên kết ứng viên và một feed
Makerthon có 6 bài, 3 tin mời đã cũ. Không có cuộc thi mới còn hạn, không kích hoạt
nguồn nào. Không dùng kết quả này để kết luận độ phủ đã tăng.

Xác minh poster giữ chính sách ảnh hiện có. Windows dùng OCR có sẵn. Linux có thể
dùng `tesserocr` và tệp `eng.traineddata` trong thư mục tuyệt đối `TESSDATA_PREFIX`
hoặc `/usr/share/tesseract-ocr/5/tessdata`. Nếu thiếu thì bỏ qua kiểm tra OCR.
Không cài mặc định hoặc tải mô hình khi chạy. Đã thử tạm trên WSL Ubuntu 24.04 với
`tesserocr 2.13.0`. Trên 4 poster công khai có sẵn, mỗi hệ điều hành chỉ xác minh
được 1 ảnh theo tên và kỳ, không nhận nhầm khi đổi về năm trước. Không dùng OCR để
suy ra ngày hay cho phép đăng ảnh chưa được cấp quyền.

### Facebook

Không thu thập tự động. Các đường hợp lệ, theo thứ tự khả thi:

1. **Người dùng gửi (đã có).** Dán liên kết Facebook ở trang Gửi cuộc thi thì form chuyển sang dán nội dung. Liên kết chỉ được giữ cho người duyệt mở, hệ thống không tải.
2. **Dùng thông báo gốc ngoài Facebook (đã có một phần).** Link đăng ký trong nội dung dán được đọc như mọi tin khác. Nếu ban tổ chức có trang chính thức, gửi trang đó để hệ thống theo dõi thay đổi. Chưa có bước tự tìm trang gốc.
3. **Ban tổ chức ủy quyền Page của họ (chưa làm).** Page admin cấp quyền qua Facebook Login, `pages_read_engagement` để đọc bài của chính Page đó và webhook trường `feed`, cần `pages_manage_metadata`. Cần tài khoản nhà phát triển Meta và có thể cần App Review. Nên làm khi có ít nhất vài CLB đồng ý.
4. **Page Public Content Access (chưa làm).** Đọc được Page không ủy quyền, nhưng bắt buộc App Review và xác minh doanh nghiệp, có thể phải ký thêm hợp đồng. Tài liệu chỉ nêu mục đích "Analyze and/or display posts and engagement on Pages", chưa nói rõ việc lập danh mục, nên phải hỏi Meta trước.

