import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Quyền riêng tư" };

const ITEMS: { title: string; body: React.ReactNode }[] = [
  {
    title: "CoNexus thu thập gì",
    body: "Email và mật khẩu (đã băm) để đăng nhập; thông tin hồ sơ bạn tự nhập (trường, chuyên ngành, mục tiêu, kỹ năng, lịch rảnh); bằng chứng kỹ năng từ dự án, CV hoặc repository GitHub bạn chủ động chọn; hoạt động tìm đội (quan tâm, lời mời, kết nối). Năm học, ngày sinh và thông tin liên hệ là không bắt buộc.",
  },
  {
    title: "Dùng để làm gì",
    body: "Gợi ý cuộc thi và đồng đội, kiểm tra điều kiện tham gia, gửi nhắc hạn và thông báo bạn đăng ký nhận. CoNexus không bán dữ liệu, không dùng dữ liệu cho quảng cáo và không suy đoán tính cách hay năng lực từ giới tính, trường học hoặc ảnh đại diện.",
  },
  {
    title: "Ai thấy thông tin của bạn",
    body: "Bạn chọn hồ sơ hiển thị với mọi người, chỉ thành viên đã đăng nhập, hoặc chỉ đồng đội và người đã kết nối. Bạn chỉ xuất hiện trong danh sách tìm đội của một cuộc thi khi tự bật tùy chọn đó. Thông tin liên hệ chỉ hiển thị với thành viên cùng đội và người đã đồng ý kết nối. Ban tổ chức chỉ thấy số liệu tổng hợp.",
  },
  {
    title: "GitHub và CV",
    body: "CoNexus chỉ phân tích repository công khai bạn chọn, bằng phân tích tĩnh (danh sách thư viện, tệp cấu hình, câu lệnh import, tỷ lệ commit của bạn). Mã không được chạy, tệp có thể chứa bí mật không được đọc và mã nguồn không được gửi cho bên thứ ba. CV tải lên không được lưu; chỉ câu có chứa kỹ năng được giữ làm bằng chứng để bạn xác nhận. Ngắt kết nối GitHub sẽ xóa mọi bằng chứng lấy từ GitHub.",
  },
  {
    title: "Quyền của bạn",
    body: <>Bạn có thể sửa, ẩn hoặc từ chối từng kỹ năng và bằng chứng; tải xuống toàn bộ dữ liệu; và xóa tài khoản vĩnh viễn trong <Link className="link" href="/settings#data">Cài đặt</Link>. Xóa tài khoản sẽ xóa hồ sơ, kỹ năng, bằng chứng và dữ liệu GitHub; nhật ký kiểm duyệt chỉ giữ mã định danh đã ẩn danh.</>,
  },
  {
    title: "Căn cứ pháp lý",
    body: "CoNexus được thiết kế theo các nguyên tắc của Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15: đồng ý rõ ràng, giới hạn mục đích, tối thiểu hóa dữ liệu và quyền xóa. Đây là sản phẩm thử nghiệm; việc đánh giá tuân thủ pháp lý đầy đủ chưa được thực hiện bởi đơn vị chuyên môn.",
  },
];

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Quyền riêng tư</h1>
      <p className="mt-2 text-[15px] text-ink-2">Tóm tắt cách CoNexus xử lý dữ liệu của bạn.</p>
      <div className="mt-8 space-y-7">
        {ITEMS.map((it) => (
          <section key={it.title}>
            <h2 className="text-[17px] font-semibold">{it.title}</h2>
            <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{it.body}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
