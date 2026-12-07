# CoNexus — Báo cáo bàn giao (Final Delivery Report)

## 07/12/2026 · Trang cuộc thi, worker và nghiệm thu ngữ nghĩa

**Các sửa lỗi trang chi tiết đã đạt kiểm thử local. Khả năng hiểu một ấn bản mới chưa đạt nghiệm thu.** Trên bốn nguồn giữ riêng đến sau khi chốt phương pháp, cả `41c4537` và bản sản phẩm `697c070` lấy đúng 1/16 dữ kiện kỳ vọng. Không có hồ sơ công khai trong tập cuối. Vì vậy phần trích xuất mới cho tổng quan, yêu cầu bài nộp và tiêu chí chấm theo heading vẫn chạy ở chế độ đề xuất nội bộ. [Phương pháp, mẫu và các phép đo](evaluation.md#đánh-giá-ngữ-nghĩa-ngày-07122026)

| Câu hỏi bàn giao | Kết quả đã kiểm chứng |
|---|---|
| 1. Người dùng thấy gì? | Startup Challenge có một đoạn nêu đối tượng, một kết quả đối chiếu hồ sơ khi đăng nhập, và hai đường dẫn ghi rõ đối tượng ở mốc mở đăng ký. Tổng quan nêu hoạt động cố vấn và mục tiêu ươm mầm dự án gắn với 17 SDGs. |
| 2. Sửa ở tầng nào? | Frontend sở hữu việc nhóm điều kiện và đặt form trong timeline. Mỗi click ra form có sự kiện đăng ký. Click chọn nhóm chỉ điều hướng nội trang. Worker chịu trách nhiệm về dữ kiện và nguồn bằng chứng. |
| 3. Vì sao thất bại? | Parser làm phẳng heading, danh sách và bảng, ghép nhầm ngày của hoạt động phụ hoặc giữ nhầm giờ địa phương. Classifier thiếu tín hiệu mở nhận bài tiếng Anh. Có trường hợp title bị rỗng hoặc lấy nhầm tên tệp. Ở tập mới, rào cản truy cập khiến thiếu 10 dữ kiện, năm dữ kiện khác bị bỏ sót ngay trên trang đọc được. |
| 4–5. Chọn phương pháp nào? | Giữ đối chiếu câu sau chuẩn hóa tối thiểu, phạm vi mục, vai trò ngày và múi giờ, kiểm tra tên tệp, ấn bản và nguồn. Chỉ phần có căn cứ được áp dụng vào dữ liệu. Việc tự nhận toàn bộ đoạn ngắn bên dưới heading không vượt cổng trên tập độc lập. Chưa có phép thử Gemini cho các trường này. |
| 6. Trước và sau trên tập độc lập? | Tập đầu 1/22 → 1/22. Bốn nguồn bổ sung 1/13 → 1/13. Sau khi dùng hai nhóm này để sửa, chấm trên bốn nguồn khác cho kết quả 1/16 → 1/16. Trên năm ca đã biết là 2/19 → 10/19, có 7 dữ kiện dương tính xuất hiện qua API công khai. |
| 7. Catalog có gì thay đổi? | Cùng 38 hồ sơ hiển thị, coverage trước và sau bằng nhau. 8 có overview, 31 có điều kiện, 8 có timeline riêng, 4 có bài nộp, 1 có tiêu chí, 6 có link thể lệ. Hai overview và hai mô tả đối tượng đã có nội dung cụ thể hoặc đúng phạm vi hơn. |
| 8. Worker và con người làm gì? | Worker đọc lại bản có hash khớp, kiểm claim cũ, làm mới search và có thể chọn một link thể lệ từ nguồn chính thức đã đăng ký. Con người vẫn phải xác minh nguồn mới, tiêu đề mơ hồ, quyền truy cập và xung đột. Chưa chứng minh tự khám phá toàn web. |
| 9. Cần duyệt bao nhiêu? | 28 mục mở cả trước và sau trên local, gồm 19 độ tin cậy thấp, 7 xung đột và 2 nghi trùng. Năm tiêu chí Thi nhân vọng nguyệt chỉ lưu trong snapshot của tài liệu. Chưa đo số phút kiểm duyệt. |
| 10. Chi phí và hiệu năng? | 0 lần gọi LLM trong phép đo, không tải model mới. Bốn tài liệu đo parser có trung vị sau sửa 32,95–112,26 ms. Ba trang đo API compact có P95 15,7–27,2 ms. Bộ nhớ Python lớn nhất khoảng 1,72 MiB cho parse + extract trong mẫu này. |
| 11. Giới hạn còn lại? | Recall tập cuối 1/6 khi nguồn đọc được, 1/16 đầu cuối cho tới dữ kiện nội bộ và 0/16 đến người dùng. Cỡ mẫu chưa cho phép ước lượng độ chính xác công bố. Oracle văn bản Assistant đạt 2/3, còn thiếu câu trả lời đối tượng Tây Nguyên dù đã cung cấp đúng dữ kiện. |

**Dấu vết worker.** Sáu job local thành công ngay lần đầu. HUION và Startup Challenge cập nhật mục tiêu/chủ đề. Phim ngắn quốc tế và Video chọn nghề cập nhật đối tượng có thể tham gia. Toyama tải lại PDF HTTP 200, khớp đúng ấn bản nhưng không thêm dữ kiện. Thi nhân vọng nguyệt lưu đề xuất năm tiêu chí với số điểm 20, 25, 25, 15, 15. Sau sáu job, quét lại 38 hồ sơ với ngân sách 24 không đề xuất job nào. Regression trên worker kiểm lần đọc lại cùng nội dung, nguồn cập nhật, chỉnh sửa bởi moderator và sai ấn bản. Những tình huống này chạy bằng fixture có kiểm soát. [Sáu job, claim, SHA và heartbeat](../backend/eval/results/semantic.worker.json) · [Catalog trước](../backend/eval/results/semantic.catalog.before.json) · [Catalog sau](../backend/eval/results/semantic.catalog.after.json)

**Kỹ thuật local.** PostgreSQL cùng FastAPI và Next.js phục vụ trên local, worker chạy loop và bật scheduler. Migration vẫn ở `a8357c18e421`. Backend 211 bài đạt, Playwright trên DB cô lập 22/22, Ruff, ESLint, TypeScript và production build local đạt. Kiểm giao diện thật có phiên khách và đăng nhập, màn hình 390/1365 px và hai theme. Sáu biến thể API dùng riêng cho frontend kiểm thiếu ngày, số lượng form và trạng thái đóng/hủy trong bản build production local. [QA giao diện thật](../backend/eval/results/semantic.visual.json) · [Sáu biến thể timeline](../backend/eval/results/semantic.registration-fixtures.json)

## Lịch sử bàn giao

Ngày 30/11/2026. Báo cáo cho chủ dự án. Mọi con số đều có lệnh tái lập trong `docs/evaluation.md`. Phần nào chưa
kiểm chứng được ghi rõ ở mục Giới hạn.

## Cập nhật ngày 06/12/2026 · Chi tiết cuộc thi và kiểm chứng dữ liệu

### Nghiệm thu catalog từ `37d4924`

Audit cùng 37 hồ sơ công khai, với 52 hồ sơ trong database. Registry tăng từ 22 lên 28 nguồn. Các cột đếm trường đã có giá trị và không thay thế việc kiểm tra độ chính xác. [Ma trận đầu](../backend/eval/results/catalog.before.json) · [Ma trận cuối](../backend/eval/results/catalog.after.json) · [Nhận xét và nguyên nhân theo từng hồ sơ](../backend/eval/results/catalog.assessment.json)

| Trường | Trước | Sau |
|---|---:|---:|
| Nguồn chính thức | 5 | 10 |
| Thể lệ | 5 | 6 |
| Tổng quan có nguồn | 8 | 8 |
| Đối tượng / điều kiện | 30 | 30 |
| Hồ sơ có timeline riêng | 7 | 8 |
| Hướng dẫn theo vòng | 2 | 2 |
| Đường đăng ký chung hoặc theo nhóm | 19 | 19 |
| Giải theo hạng | 15 | 15 |
| Yêu cầu bài dự thi | 2 | 4 |
| Tiêu chí chấm | 0 | 1 |

| Hồ sơ | Dữ kiện được thêm hoặc hiệu chỉnh | Nguồn |
|---|---|---|
| CTU Startup | Chung kết thực tế 13/09/2026. Lịch dự kiến 05/07 giữ dưới dạng claim đã thay thế. | [Bài tổng kết](https://www.ctu.edu.vn/webctu_test/tin-tuc-su-kien/ctu-startup-2026-tu-y-tuong-tiem-nang-den-hanh-trinh-khoi-nghiep-trong-sinh-vien.html) |
| PHODAR | Hạn 01/01/2027. Bộ ảnh dự thi gồm 8–20 ảnh. | [Thể lệ](https://phodar.net/en/regulations) |
| Olympic tiếng Anh | Đối tượng, trang ban tổ chức, form và thể lệ theo đúng ấn bản VIII. | [Trang cuộc thi](https://hoatdong.hoisinhvien.com.vn/olympicenglish) |
| Toyama | Mở 14/01/2027, hạn nộp trực tuyến 12/03 lúc 16h Việt Nam. Giao diện dẫn tới thể lệ qua liên kết tài liệu. | [Trang bảo tàng](https://tad-toyama.jp/en/ipt) |
| Ideas4Wood | Có trang chính thức, cổng đăng ký và yêu cầu ZIP cho từng dự án. | [Hướng dẫn của TABU](https://i4w.it/en/contacts/) |
| New Media Writing Prize | Có tiêu chí chấm và trang nộp tác phẩm đúng ấn bản. Hạn hiển thị 06:59 ngày 02/02/2027 theo giờ Việt Nam. | [FAQ](https://newmediawritingprize.co.uk/faqs/) · [Biểu mẫu](https://newmediawritingprize.co.uk/enter-competition/) |
| Asian Hackathon | Thay trang HaUI trong trường trang chính thức bằng bài phát động. Xung đột giữa hai địa chỉ đăng ký được đưa vào hàng đợi. | [Bài phát động](https://foundationforgreenfuture.com/en/launch-of-the-asian-hackathon-for-green-future-2026/) |

Luồng `enrich-catalog` nhận bảng ghép URL và ấn bản đã đối chiếu. Worker tải mới, kiểm tra tên hoặc dấu hiệu nhận dạng ấn bản, xác minh tên miền nguồn và chỉ reconcile các trường chỉ định. Bản tóm tắt CTU là đầu vào người duyệt xác minh từ bài công khai sau khi crawler nhận 403. Các lần đưa lại cùng đoạn CTU giữ nguyên kết quả và job ghi `unchanged`. Lần đọc lại PHODAR ghi 0 thay đổi. Kiểm tra TDTU CECS trả một tài liệu đã biết. 27 bản ghi đủ điều kiện cho replay cache và không có thay đổi chờ áp dụng. [Job và provenance](../backend/eval/results/catalog.jobs.json)

Trong 17 URL trên các hồ sơ mở hoặc sắp mở, 12 trả nội dung, bốn không đọc được do HTTP 401/403, một trả 202 thiếu nội dung. Chưa xác nhận được biểu mẫu Google yêu cầu đăng nhập có nhận bài. Sáu hồ sơ lịch sử hoặc thiếu ngày cần quyết định kiểm duyệt trước khi thay đổi cách hiển thị. [Kết quả kiểm tra URL](../backend/eval/results/catalog.links.json)

Thử nghiệm trên năm nguồn mới cho thấy chưa đạt nghiệm thu tổng thể. Hai hồ sơ được tạo trong database đánh giá riêng, một công khai, một chờ review. Hai nguồn khác chưa đủ điều kiện tạo hồ sơ, một trả 403. Số câu hỏi ở chế độ trợ lý trực tiếp có thể chạy là 1/4 và câu đó chưa cho câu trả lời đạt. [Phương pháp và hạn chế](evaluation.md#kiểm-chứng-độc-lập-trên-catalog-mới)

### Các lần bàn giao trước đến `37d4924`

**Bổ sung hồ sơ dự thi.** Sau `425f2b0`, worker đọc lại hai PDF đã lưu và giữ nguyên hai hồ sơ hiện có. CTU Startup 2026 bổ sung bản đăng ký, bản thuyết minh và video tối đa 3 phút. CoNexus hiển thị bốn hạng giải theo thể lệ công bố, gồm 1 giải Nhất, 1 giải Nhì, 2 giải Ba, 6 giải Khuyến khích. Tại `37d4924` ngày kết thúc hiển thị vẫn là 05/07 theo lịch trong PDF. [Hồ sơ local](http://localhost:3010/competitions/cuoc-thi-du-an-khoi-nghiep-tiem-nang-dai-hoc-can-tho-nam-2026-ctu-startup-2026) · [Thể lệ](https://crd.ctu.edu.vn/images/upload/thongbao/2026/The_le_CTU_Startup_2026signedsignedsignedsigned.pdf)

**Asian Hackathon.** Vòng sơ khảo hiển thị hai yêu cầu bắt buộc, gồm đề xuất và video giới thiệu khoảng 3 phút. Trợ lý có thể trả đúng biểu mẫu của vòng, nêu rõ khi nguồn thiếu vòng được hỏi và giữ nhãn dự kiến khi trả ngày chung kết. Trên cả hai trang, các dòng yêu cầu được hiển thị riêng ở chiều rộng 390 px. [Hồ sơ local](http://localhost:3010/competitions/registration-for-the-asian-hackathon-for-green-future-2026)

Trên nhánh local `upgrade/2026-12`, từ HEAD `ef7c579`. Stack phát triển chạy bằng `npm run dev:all` từ thư mục gốc. Mở [Khám phá](http://localhost:3010/) hoặc một trong ba hồ sơ bên dưới. PostgreSQL local dùng cổng 5433, FastAPI dùng 8010. Worker chạy riêng, ghi heartbeat vào PostgreSQL. Alembic local đã lên `a8357c18e421`.

| Hồ sơ | Trước và sau khi đối chiếu nguồn | Có thể kiểm tra |
|---|---|---|
| Startup Challenge 2027, Khoa Quản trị kinh doanh | Đối tượng từng lẫn ngày đăng ký và bị rút thành điều kiện bắt buộc đang là sinh viên. Nay có hai nhánh dành cho sinh viên toàn quốc và cựu sinh viên Tôn Đức Thắng, mỗi nhánh có mẫu riêng. Khoảng đăng ký 17/11/2026–28/02/2027. Bộ đánh giá cá nhân trả về chưa xác định khi thiếu căn cứ. Chưa tìm thấy văn bản trực tiếp của đơn vị tổ chức cho đúng ấn bản này. | [Trang local](http://localhost:3010/competitions/startup-challenge-2027) · [Bài đăng nguồn](https://ybox.vn/cuoc-thi/toan-quoc-cuoc-thi-startup-challenge-do-khoa-quan-tri-kinh-doanh-truong-dai-hoc-ton-duc-thang-cung-cac-don-vi-khac-dong-to-chuc-2027-mien-phi-tham-du-6b057e9cc8bb2c0dfe56b780) |
| TDTU’s InnoStartup 2026–2027 | Hồ sơ mới từ CECS, là cuộc thi riêng. Đã đóng đăng ký lúc 17h ngày 19/11. Có ba vòng, bốn hạng giải và tài liệu của trường. Bán kết từ 22–25/12 có hướng dẫn trưng bày poster ở khu vực hội trường 10F và chọn Top 10. Dòng hai giải khuyến khích giữ nguyên cách nguồn ghi 3 triệu đồng. Quyền lợi nhà tài trợ có điều kiện. | [Trang local](http://localhost:3010/competitions/cuoc-thi-tim-kiem-y-tuong-khoi-nghiep-sinh-vien-mo-rong-tdtu-nam-hoc-2026-2027-tdtu-s-inno) · [Thông báo CECS](https://cecs.tdtu.edu.vn/node/2900) |
| Asian Hackathon for Green Future 2026 | Hồ sơ cũ ghi đơn vị đăng lại HaUI là ban tổ chức. Worker ghép PDF thể lệ vào đúng hồ sơ, đưa số tài liệu từ ba lên bốn. Nay ghi đúng ba đơn vị tổ chức, tổng giải 24.000 USD, bốn hạng giải và đề xuất ý tưởng bắt buộc tối đa 3 trang A4, khoảng 1.500 từ. Lịch chung kết giữ nhãn dự kiến. Trường trang chính thức cũ còn trỏ tới HaUI. Liên kết thể lệ chính dẫn đến PDF của ban tổ chức. Hai khác biệt về phân loại được chuyển cho kiểm duyệt. | [Trang local](http://localhost:3010/competitions/registration-for-the-asian-hackathon-for-green-future-2026) · [Thể lệ của ban tổ chức](https://foundationforgreenfuture.com/wp-content/uploads/2026/04/17.04-ASIAN-HACKATHON-FOR-GREEN-FUTURE-2026_RULES-AND-REGULATIONS_Final.pdf) |

**Thay đổi người dùng thấy được.** Trang chi tiết hiển thị tổng quan, điều kiện, phần thưởng và hướng dẫn theo vòng khi có bằng chứng. Các tài liệu gốc có thể mở riêng, phản ánh mâu thuẫn được giữ cùng chức năng báo sai. Nhật ký thay đổi dành cho kiểm tra và thông báo tiếp tục dùng lịch sử trong backend. Thẻ khám phá ưu tiên nội dung chữ khi chưa có poster đủ quyền. Trợ lý đọc cùng dữ liệu đã được chấp nhận. Gợi ý vai trò trên hồ sơ dùng bằng chứng đóng góp cá nhân. Thư viện chỉ xuất hiện trong manifest được gắn mức hiện diện trong dự án. Lần đồng bộ kho được người dùng cho phép tiếp theo sẽ chạy lại bộ phân tích phiên bản 2.

**Vận hành và độ phủ.** Registry tăng từ 20 lên 22 nguồn, gồm trang CECS và bộ thể lệ của For Green Future Foundation. Database có 52 cuộc thi, 37 đang hiển thị. Replay có kiểm tra hash tài liệu, xem trước rồi áp dụng, tránh ghi đè chỉnh sửa của con người. Lần xem trước cuối có 33/37 hồ sơ đủ điều kiện và 0 thay đổi. Đã chạy lại lập chỉ mục cho 16 hồ sơ cũ. Sau lần khởi động lại stack cuối, job `competition.reindex` trên hồ sơ Asian Hackathon thành công ngay lần đầu, worker có heartbeat mới lúc 18:23 giờ Việt Nam và scheduler bật. Cả health, readiness và trang chi tiết local đều phản hồi. [Kết quả và giới hạn từng phép đo](evaluation.md#competition-intelligence-06122026)

**Phạm vi triển khai.** Đã kiểm thử local đường đi qua Next.js và cách FastAPI xác định địa chỉ ở biên proxy. Mặc định chỉ tin địa chỉ kết nối trực tiếp. Các khách ẩn danh đi qua cùng rewrite có thể dùng chung hạn mức. Chỉ cấu hình dải proxy tin cậy sau khi kiểm tra gateway thực sự ghi đè header và backend được cách ly trên deployment đích. Chưa xác minh điều đó trên Vercel. Chưa có căn cứ bật OCR poster tiếng Việt, chính sách tự giữ bài hoặc tự nhận dữ kiện từ LLM. Chất lượng đóng góp GitHub ở mức cá nhân mới được kiểm qua fixtures, chưa có bộ nhãn theo tác giả. Chưa đo công sức kiểm duyệt hay thử nghiệm sử dụng độc lập với sinh viên. [Kiến trúc và hướng dẫn ingress](architecture.md#competition-detail-and-ingress-identity-2026-12-06)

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
     (xem `docs/THIRD_PARTY_NOTICES.md`).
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

## 7. Cập nhật 2026-12-03: nâng cấp giao diện và chất lượng dữ liệu

- **Khám phá cuộc thi:**
  - Danh sách dạng dòng được thay bằng lưới thẻ: 3 cột trên desktop, 2 cột trên tablet, 1 cột trên điện thoại.
  - Mỗi thẻ có ô ngày làm điểm nhìn chính, vì hạn đăng ký là thông tin để quyết định. Màu ô theo mức gấp: sắp hết
    hạn, đang mở, đã đóng.
  - Thông tin tin cậy chỉ hiện khi khác mặc định: ban tổ chức xác nhận, dữ liệu kiểm tra đã lâu, hoặc nguồn chưa
    nêu một điều kiện đang lọc.
  - Chip lĩnh vực có số lượng; chip nào không còn kết quả dưới các bộ lọc khác thì ẩn.
  - Trên điện thoại, bộ lọc nằm trong bottom sheet. Bộ lọc đang bật hiện thành chip gỡ được ngay dưới ô tìm kiếm.
- **Trang cuộc thi:**
  - Trên điện thoại, "Thông tin chính" đưa lên ngay sau phần đầu trang (trước đây nằm cuối trang).
  - Các trường nguồn không nêu được gộp thành một dòng "Nguồn chưa nêu".
- **Ảnh bìa:**
  - Có mô hình dữ liệu và quy trình cấp quyền. Chỉ hiển thị ảnh do ban tổ chức cung cấp hoặc đã được phép.
  - Ảnh khai báo trên trang nguồn (`og:image`…) chỉ là đề xuất để người kiểm duyệt xem trong `/admin`.
- **Sửa lỗi dữ liệu:**
  - Tiêu đề kiểu tin rao ("Chính thức mở đơn…", "Registration for the…", "Cơ hội nhận… tại…"), dấu `''` và dấu
    chấm thừa.
  - "Châu Á – Thái Bình Dương" và "Đoàn TNCS … HCM" từng bị đọc thành tỉnh Bình Dương và TP.HCM.
  - Giá trị mà chính nguồn của nó không còn nêu nay trở về "chưa rõ".
  - Lần đầu biết một trường từng "chưa rõ" không còn bị ghi thành "thay đổi quan trọng".
- **Team Composer:** phương án gợi ý cũ được đánh dấu khi trọng số hoặc danh sách loại trừ đổi sau lần tính.
- **Cần chủ dự án quyết định thêm:** duyệt ảnh bìa nào. Mỗi ảnh cần cơ sở sử dụng: ban tổ chức gửi, hoặc đã xin
  phép. Hiện chưa ảnh nào được duyệt, nên mọi thẻ đang hiển thị không ảnh.

## 8. Cập nhật 2026-12-03 (tối): AI Assistant, điều kiện tham gia và cộng tác trong đội

- **Trợ lý AI** (`/assistant`, nút "Hỏi trợ lý" trên mỗi cuộc thi):
  - Một trợ lý dùng chung, gọi 9 công cụ chỉ đọc trên các engine sẵn có: tìm cuộc thi, xem chi tiết, kiểm tra điều
    kiện, gợi ý theo hồ sơ, đọc hồ sơ, gợi ý bổ sung hồ sơ, tìm đội, độ phủ kỹ năng của đội, soạn tin tuyển.
  - Kết quả hiển thị bằng thẻ dựng từ dữ liệu của server (cuộc thi, kết luận điều kiện, đội, độ phủ, bản nháp),
    không phụ thuộc mô hình chép lại đúng.
  - Không công cụ nào ghi dữ liệu. Bản nháp tuyển thành viên chỉ được lưu khi trưởng nhóm bấm xác nhận.
  - Hỗ trợ Anthropic, OpenAI, Gemini và cổng tương thích OpenAI; có nhà cung cấp dự phòng, rồi đến đường không dùng
    mô hình (trả lời bằng câu mẫu và ghi rõ trên giao diện).
  - **Chưa gọi thử nhà cung cấp thật nào**: máy phát triển không có key. Vòng gọi công cụ được kiểm thử bằng nhà
    cung cấp giả lập và HTTP giả lập.
- **Điều kiện tham gia:**
  - Danh sách điều kiện rỗng nay là "cần kiểm tra" (nguồn chưa nêu), không còn bị tính là "đủ điều kiện".
  - Gợi ý cuộc thi xếp nhóm đủ điều kiện trước nhóm cần kiểm tra, loại nhóm không đủ điều kiện, và nói rõ vì sao
    cần kiểm tra.
  - Trang cuộc thi chỉ hiện điều cần làm (điều kiện chưa đạt hoặc còn thiếu thông tin); chi tiết từng điều kiện và
    trích dẫn nguồn nằm trong phần mở rộng.
- **Lập đội:**
  - Biểu đồ độ phủ kỹ năng theo vai trò của đội trên trang cuộc thi (chỉ khi người xem đã có đội).
  - Ghi chú tuyển cho từng vai trò; trước đây mỗi lần sửa vai trò thì ghi chú bị xoá.
  - Chấp nhận lời mời cũ nay kiểm tra lại việc chặn, đội đã giải tán và điều kiện tham gia.
  - Đội để chế độ "chỉ thành viên" không còn bị gợi ý cho người ngoài (lỗi có từ trước, lộ qua trợ lý).
- **Trò chuyện trong đội:** một phòng cho mỗi đội, chỉ thành viên hiện tại đọc được, thấy tin từ lúc tham gia, có
  báo cáo tin nhắn. Tin mới được lấy bằng polling 4 giây.
- **Tự điền hồ sơ từ CV:** cùng lần tải CV ở "Hồ sơ năng lực" nay đề xuất trường, ngành, năm học, lĩnh vực học,
  kèm dòng CV làm căn cứ. Chỉ áp dụng các mục người dùng chọn; không trích ngày sinh, giới tính, địa chỉ hay số
  điện thoại.
- **Nội dung giao diện:** bỏ câu giới thiệu trên trang Khám phá, bỏ dấu gạch ngang dài trong nội dung tự viết.
- **Chưa làm trong đợt này:** thiết kế lại thẻ và đầu trang theo poster (chưa có ảnh nào được duyệt để đánh giá),
  nhận diện poster bằng AI, lưu trữ và thu nhỏ ảnh, benchmark có chấm điểm liên quan cho gợi ý cá nhân hoá, đo
  trợ lý với nhà cung cấp thật.

## 9. Cập nhật 2026-12-03 (đêm): hoàn thiện các yêu cầu còn thiếu

- **Poster và header:** poster hiển thị nguyên ảnh trong khung nhỏ cạnh tiêu đề (không cắt), kèm lớp màu mờ lấy từ
  poster phía sau phần đầu thẻ. Đã so sánh trên trình duyệt với dải ảnh 16:9 bằng poster thử nghiệm dọc, ngang,
  vuông, sáng, tối, nhiều chữ: dải 16:9 cắt mất tiêu đề poster dọc và làm thẻ có ảnh cao hơn hẳn thẻ không ảnh.
  Trang cuộc thi có nút "Xem poster" mở poster đầy đủ ngay dưới tiêu đề và nút, đóng bằng "Thu gọn" hoặc Esc.
  Không dùng cử chỉ kéo hay cuộn để mở (trùng với kéo để tải lại trên điện thoại, khó phát hiện, không dùng được
  bằng bàn phím). Ảnh lỗi giữ nguyên khung, không làm nhảy bố cục. Máy chủ tạo bản thu nhỏ WebP cho ảnh đã có
  quyền hiển thị (poster thực đo được trung vị 101 KB, tối đa 1,5 MB cho khung 96 px).
- **Gợi ý cuộc thi:** thêm ba điều chỉnh có đo trên bộ đánh giá riêng (24 cuộc thi, 12 hồ sơ, tách dev/test):
  giảm điểm cuộc thi trực tiếp ở thành phố khác, dùng ngành học đã nhập khi chưa chọn lĩnh vực, và vẫn gợi ý cho
  hồ sơ trống (ghi rõ chưa cá nhân hóa). Trên tập test: nDCG@5 từ 0,743 lên 0,915; mọi hồ sơ đều có gợi ý; không
  cuộc thi không đủ điều kiện nào lọt vào top 10. Dữ liệu và nhãn là tổng hợp, một người gán nhãn.
- **Điều kiện tham gia:** kết luận ngắn ("Bạn đáp ứng điều kiện tham gia", "Bạn không đáp ứng…", "Chưa xác định
  đủ điều kiện"), mỗi điều kiện một dòng Đạt / Không đạt / Chưa rõ, bỏ trích dẫn nguồn lặp lại. Sửa lỗi: chỉ ghi
  "theo hồ sơ đã xác minh" khi mọi điều kiện đạt đều đã xác minh (trước đây một điều kiện xác minh là đủ).
  Trường hợp chưa rõ nói rõ vì sao: hồ sơ thiếu, nguồn chưa nêu, hay cần đối chiếu thể lệ.
- **Trợ lý:** hiểu cuộc thi đang xem (câu hỏi về hạn, phí, giải… trả về thẻ thông tin chính), mở từ trang hồ sơ và
  Team Composer với câu hỏi sẵn. Đường không dùng mô hình chọn đúng công cụ 13/15 trên bộ câu hỏi mới chưa từng dùng
  để chỉnh (trước là 12/15 trên bộ phát triển và 7/15 trên bộ held-out). Vẫn chưa chạy với nhà cung cấp thật.
- **Hồ sơ:** khối "Hoàn thiện hồ sơ" đề xuất lĩnh vực học từ ngành đã nhập và vai trò từ dự án hoặc bằng chứng kỹ
  năng (kèm căn cứ, cần xác nhận). Mục tiêu, lịch rảnh và lĩnh vực quan tâm chỉ được nhắc là còn thiếu.
- **Tuyển thành viên:** "Soạn mô tả tuyển" cho cả đội hoặc từng vai trò, từ kỹ năng đội còn thiếu và các ưu tiên
  do trưởng nhóm nhập (bắt buộc hoặc ưu tiên). Không tự thêm yêu cầu. Lưu từ chối ghi đè nếu nội dung đã được sửa
  sau khi tạo bản nháp.
- **Vai trò và kỹ năng:** một khu vực duy nhất. Chưa có đội: radar chỉ có trục vai trò gợi ý, không vẽ số liệu.
  Có đội: độ phủ thật, kỹ năng còn thiếu, số chỗ còn trống.
- **Chat đội:** kiểm thử thêm tham gia qua yêu cầu, bị xóa khỏi đội và tham gia lại; tần suất kiểm tra tin mới
  giãn ra khi phòng im lặng và dừng khi tab ẩn.
- **Lỗi phát hiện khi làm:** component Tabs làm cuộn cả trang (đã sửa); ảnh lỗi trước khi trang sẵn sàng vẫn hiện
  ảnh vỡ (đã sửa); trợ lý hiểu "đang tuyển" thành "đăng tuyển" (đã sửa).
- **Hiệu năng:** trang cuộc thi trên điện thoại chậm hơn khoảng 50 ms thời gian chặn (TBT 131 → 183 ms, số đo lab)
  do thêm các khối tương tác; vẫn trong ngưỡng "good" nhưng là chi phí thật.
- **Chưa làm:** nhận diện poster bằng mô hình thị giác (sẽ gửi ảnh chưa có quyền sử dụng ra ngoài; máy không có
  OCR cục bộ), đo trợ lý và soạn tin tuyển với nhà cung cấp LLM thật (chưa có key), kiểm thử với người dùng thật.

## 10. Cập nhật 2026-12-05: đồng bộ repo, CI, worker, email, triển khai

- **Repo:** `main` local được fast-forward lên `origin/main` (`c3c0e84`, thêm `vercel.json`). Thay đổi chưa commit ở
  bộ đánh giá trợ lý (trường `mode`, `answered_by_model`, kết quả chạy Gemini thật) được giữ nguyên và commit. Mọi
  thay đổi mới nằm trên nhánh `upgrade/2026-12`, chưa push, chưa triển khai.
- **CI frontend:** typecheck lỗi `PageProps`/`LayoutProps` vì bản checkout sạch chưa có kiểu route do Next.js sinh.
  `npm run typecheck` nay chạy `next typegen` trước `tsc`. Đã kiểm trên bản checkout sạch (`npm ci`): lint,
  typecheck, build đều qua. CI trên GitHub chưa chạy lại vì chưa push.
- **Worker (đã chạy và kiểm chứng trên máy):**
  - Lỗi: nhắc hạn và dọn dẹp chạy lại mỗi phút thay vì mỗi giờ (DB local ghi nhận khoảng 2.100 lần mỗi loại trong 4
    ngày). Nay mỗi giờ một lần, đã quan sát qua nhiều nhịp scheduler trên worker thật.
  - Lỗi: `enqueue` luôn báo "đã xếp hàng" kể cả khi bị chống trùng; `claim` có thể đọc giá trị cũ của job; job làm
    sập worker có thể bị xếp lại mãi. Đã sửa, có test.
  - Mới: dọn job cũ, chế độ `--drain` cho máy chủ không có worker chạy liên tục.
  - Kiểm chứng trên stack local: 75 job thật (đồng bộ 8 nguồn, xử lý 65 tài liệu); 4 job tài liệu từng "chết" vì
    URL quá dài nay chạy lại thành công; `/healthz`, `/readyz` đạt.
- **Email:** thư xác minh, đặt lại mật khẩu, xác minh sinh viên được gửi ngay sau khi trả phản hồi (không phụ thuộc
  worker, nên chạy được trên Vercel); job trong hàng đợi chỉ để thử lại khi lỗi; không gửi trùng; bản lưu không
  còn link dùng được. Gửi thật qua SMTP **chưa kiểm chứng** (chưa có thông tin SMTP).
- **GitHub OAuth:** hủy đăng nhập, phiên hết hạn hay GitHub lỗi trước đây hiện trang JSON thô; nay quay về trang
  hồ sơ với thông báo dễ hiểu. Đăng nhập GitHub thật **chưa kiểm chứng** (chưa có client id/secret).
- **Cơ sở dữ liệu cho serverless:** thêm cấu hình kích thước pool và tắt prepared statements cho transaction pooler
  của Supabase (có test kiểm trên `pg_prepared_statements`). Hướng dẫn kết nối và các phương án worker production
  (chi phí, giới hạn) ở README, mục "Deployment".
- **An toàn khi kiểm thử:** test bỏ qua `backend/.env` của máy dev và từ chối chạy với DB không phải localhost.
- **Đánh giá tái lập (2026-12-05, không ghi đè kết quả cũ):** trích kỹ năng held-out và khử trùng lặp cho kết quả
  giống hệt; tìm kiếm hybrid nDCG@10 0,848 (cũ 0,842; corpus nay 34 cuộc thi thay vì 31); gợi ý cá nhân hóa trên
  tập test 0,915 (giống hệt).
- **Dữ liệu local hiện tại:** 49 cuộc thi (33 đã công bố, 15 chờ kiểm duyệt, 1 tranh chấp); 16 đã công bố còn hạn
  đăng ký; 27 mục kiểm duyệt đang mở. Bản production (`conexus-pro.vercel.app`) đang trả dữ liệu, 18 cuộc thi.
- **Chưa làm trong đợt này (lý do):** trích xuất bằng LLM, OCR poster, mở rộng benchmark trợ lý cần gọi nhà cung
  cấp trả phí hoặc tải mô hình lớn: chưa có phê duyệt chi phí. Mở rộng nguồn dữ liệu: chưa thực hiện.
