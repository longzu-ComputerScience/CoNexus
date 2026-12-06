import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-20 text-center">
      <p className="text-[13px] font-medium text-ink-3">404</p>
      <h1 className="mt-1 text-[24px] font-semibold tracking-tight">Không tìm thấy trang</h1>
      <p className="mt-2 text-[15px] text-ink-2">Liên kết có thể đã hết hạn, bị xóa hoặc chỉ hiển thị với người có quyền.</p>
      <Link href="/" className="link mt-5 inline-block text-sm">Về danh sách cuộc thi</Link>
    </div>
  );
}
