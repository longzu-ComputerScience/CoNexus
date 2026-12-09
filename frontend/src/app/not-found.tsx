import Link from "next/link";

import { Logo } from "@/components/brand";

/** Unmatched URLs anywhere (outside the student and admin shells, so it carries its own minimal header). */
export default function NotFound() {
  return (
    <>
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-6xl items-center px-4 sm:px-6">
          <Link href="/" aria-label="CoNexus, trang chủ"><Logo className="h-6 w-auto" /></Link>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-lg flex-1 px-4 py-20 text-center">
        <p className="text-[13px] font-medium text-ink-3">404</p>
        <h1 className="mt-1 text-[24px] font-semibold tracking-tight">Không tìm thấy trang</h1>
        <p className="mt-2 text-[15px] text-ink-2">Liên kết có thể đã hết hạn, bị xóa hoặc chỉ hiển thị với người có quyền.</p>
        <Link href="/" className="link mt-5 inline-block text-sm">Về danh sách cuộc thi</Link>
      </main>
    </>
  );
}
