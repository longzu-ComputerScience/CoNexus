import type { Metadata } from "next";

import { serverGet } from "@/lib/server-api";
import { timeAgo } from "@/lib/format";

export const metadata: Metadata = { title: "Nguồn dữ liệu" };

type Src = { name: string; homepage: string; source_type: string; access_method: string; reliability: string; permission: string; permission_note: string | null; status: string; last_success_at: string | null; competitions: number };

const ACCESS: Record<string, string> = { rss: "Đọc RSS", html_list: "Đọc trang danh sách", sitemap: "Đọc sitemap", api: "API", manual: "Chỉ nhận khi được gửi" };
const RELIABILITY: Record<string, string> = { official: "Chính thức", semi_official: "Đơn vị liên quan", aggregator: "Trang tổng hợp", community: "Cộng đồng" };

export default async function DataPage() {
  const data = await serverGet<{ items: Src[] }>("/api/sources").catch(() => null);
  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Nguồn dữ liệu và cách CoNexus tổng hợp</h1>
      <div className="mt-4 max-w-3xl space-y-3 text-[15px] leading-relaxed text-ink-2">
        <p>
          CoNexus đọc thông báo cuộc thi từ các nguồn công khai, trích xuất từng trường thông tin (hạn đăng ký, quy mô đội, đối tượng…) và lưu lại
          câu trích dẫn làm bằng chứng cho từng giá trị. Thông tin nào nguồn không nêu được hiển thị là <em>chưa xác định</em> — hệ thống không tự đoán.
        </p>
        <p>
          Khi nhiều nguồn mâu thuẫn, nguồn chính thức được ưu tiên hơn trang tổng hợp; các nguồn ngang hàng mâu thuẫn được chuyển cho người kiểm duyệt
          thay vì mặc định lấy tin mới nhất. Mọi thay đổi (ví dụ gia hạn) được ghi lịch sử và thông báo cho người theo dõi.
        </p>
        <p>
          Trình thu thập tôn trọng robots.txt, giới hạn tốc độ của từng trang và không vượt qua đăng nhập hay chặn tự động. Robots.txt cho phép đọc
          không có nghĩa là được tái sử dụng nội dung, vì vậy CoNexus chỉ lưu dữ kiện và trích dẫn ngắn, kèm liên kết về nguồn gốc. Facebook không được
          thu thập tự động; ban tổ chức và sinh viên có thể gửi nội dung họ được phép chia sẻ.
        </p>
      </div>
      <h2 className="mt-10 text-[17px] font-semibold">Danh sách nguồn</h2>
      {!data ? <p className="mt-3 text-sm text-ink-3">Không tải được danh sách nguồn.</p> : (
        <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
              <tr><th className="px-3 py-2 font-medium">Nguồn</th><th className="px-3 py-2 font-medium">Loại</th><th className="px-3 py-2 font-medium">Cách lấy</th><th className="px-3 py-2 font-medium">Cuộc thi</th><th className="px-3 py-2 font-medium">Ghi chú quyền truy cập</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((s) => (
                <tr key={s.name} className="align-top">
                  <td className="px-3 py-2.5"><a href={s.homepage} className="font-medium hover:underline" target="_blank" rel="noopener noreferrer">{s.name}</a>
                    {s.status !== "active" && <span className="block text-[12px] text-ink-3">{s.status === "paused" ? "tạm dừng" : s.status === "disabled" ? "không dùng" : s.status}</span>}
                    {s.last_success_at && <span className="block text-[12px] text-ink-3">đọc {timeAgo(s.last_success_at)}</span>}
                  </td>
                  <td className="px-3 py-2.5 text-ink-2">{RELIABILITY[s.reliability] ?? s.reliability}</td>
                  <td className="px-3 py-2.5 text-ink-2">{ACCESS[s.access_method] ?? s.access_method}</td>
                  <td className="tabular px-3 py-2.5 text-ink-2">{s.competitions}</td>
                  <td className="px-3 py-2.5 text-[13px] text-ink-3">{s.permission_note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
