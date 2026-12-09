"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

import { ApiError, isTransient } from "@/lib/api";
import { Button, ButtonLink, Note } from "./ui";

/** What went wrong with a read, in words that say what the person can do about it. */
export function describeError(error: unknown): { title: string; detail?: string; retry: boolean; login: boolean } {
  const e = error instanceof ApiError ? error : null;
  if (e?.status === 401) return { title: "Phiên đăng nhập đã hết hạn", detail: "Đăng nhập lại để tiếp tục.", retry: false, login: true };
  if (e?.status === 403) return { title: "Bạn không có quyền xem phần này", detail: e.message, retry: false, login: false };
  if (e?.status === 404) return { title: "Không tìm thấy nội dung", detail: e.message, retry: false, login: false };
  if (e && !isTransient(e)) return { title: "Không tải được dữ liệu", detail: e.message, retry: false, login: false };
  return {
    title: e?.code === "timeout" ? "Máy chủ phản hồi quá lâu" : e?.status === 0 ? "Không kết nối được máy chủ" : "Không tải được dữ liệu",
    detail: e?.status === 0 ? "Kiểm tra kết nối mạng rồi thử lại." : "Đây là lỗi tạm thời phía máy chủ. Thử lại sau ít phút.",
    retry: true,
    login: false,
  };
}

/**
 * The failed state of a read: what happened and, when it can help, a retry. Used where the data has not arrived at
 * all; when older data is on screen, keep showing it rather than replacing it with this.
 */
export function LoadFailed({ error, retry, className }: { error: unknown; retry?: () => unknown; className?: string }) {
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const d = describeError(error);
  const action = d.login ? (
    <ButtonLink size="sm" variant="secondary" href={`/login?next=${encodeURIComponent(pathname)}`}>Đăng nhập</ButtonLink>
  ) : d.retry && retry ? (
    <Button
      size="sm"
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await retry();
        } finally {
          setBusy(false);
        }
      }}
    >
      Thử lại
    </Button>
  ) : undefined;
  return (
    <Note tone="bad" title={d.title} action={action} className={className}>
      {d.detail}
    </Note>
  );
}
