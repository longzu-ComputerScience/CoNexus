"use client";

import { Button } from "@/components/ui";

/** Last resort for errors thrown by a layout below the root (the student and admin shells have their own). */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="mx-auto max-w-lg flex-1 px-4 py-20 text-center">
      <h1 className="text-[24px] font-semibold tracking-tight">Đã có lỗi xảy ra</h1>
      <p className="mt-2 text-[15px] text-ink-2">Trang không tải được, có thể do máy chủ dữ liệu đang bận. Vui lòng thử lại.</p>
      <Button className="mt-5" variant="secondary" onClick={reset}>Thử lại</Button>
    </main>
  );
}
