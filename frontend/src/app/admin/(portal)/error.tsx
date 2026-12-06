"use client";

import { Button } from "@/components/ui";

export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="px-4 py-16 text-center sm:px-6">
      <h1 className="text-[20px] font-semibold tracking-tight">Trang quản trị không tải được</h1>
      <p className="mt-2 text-[14px] text-ink-2">{error.digest ? `Mã lỗi ${error.digest}. ` : ""}Thử lại; nếu vẫn lỗi, xem nhật ký của API.</p>
      <Button className="mt-4" variant="secondary" onClick={reset}>Thử lại</Button>
    </div>
  );
}
