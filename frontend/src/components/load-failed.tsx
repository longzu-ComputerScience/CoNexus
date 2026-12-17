"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useLayoutEffect, useState, useTransition } from "react";
import { useSWRConfig } from "swr";

import { ApiError, isTransient } from "@/lib/api";
import { authHref } from "@/lib/auth";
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
 * Whether a failed read replaces what is on screen. A failure that may pass by itself (no answer, a timeout, 5xx)
 * keeps data already shown; a refusal (401, 403, 404, another 4xx) means that data, and anything offered on the
 * strength of it, no longer holds, so the failed state takes its place.
 */
export function failureShown(error: unknown, hasData: boolean): boolean {
  return Boolean(error) && (!hasData || !isTransient(error));
}

// SWR retains the same response object through failed revalidations and client navigation.
const revokedResponses = new WeakSet<object>();

/** Keep a refused response hidden until a successful read, even across transient failures and remounts. */
export function useVisibleRead<T extends object>({ data, error }: { data?: T; error?: unknown }) {
  const denied = Boolean(error) && !isTransient(error);
  const refused = denied || Boolean(error && data && revokedResponses.has(data));
  useLayoutEffect(() => {
    if (!data) return;
    if (denied) revokedResponses.add(data);
    else if (!error) revokedResponses.delete(data);
  }, [data, denied, error]);
  const failed = failureShown(error, !refused && data !== undefined);
  return { data: failed ? undefined : data, failed, refused };
}

/**
 * The failed state of a read: what happened and, when it can help, a retry. Used where the data has not arrived at
 * all; when older data is on screen, keep showing it rather than replacing it with this.
 */
export function LoadFailed({ error, retry, className }: { error: unknown; retry?: () => unknown; className?: string }) {
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const { mutate } = useSWRConfig();
  const d = describeError(error);
  // A read refused for want of a session: ask who is signed in again, so the rest of the page (header, signed-in
  // actions) stops offering what that session allowed.
  useEffect(() => {
    if (d.login) void mutate("/api/auth/me");
  }, [d.login, mutate]);
  const action = d.login ? (
    <ButtonLink size="sm" variant="secondary" href={authHref(pathname)}>Đăng nhập</ButtonLink>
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

/**
 * A server-rendered read that failed: "Thử lại" renders the page again on the server for the same URL, so the search,
 * filters and page number stay as they are, and whatever the person typed in the page's controls is kept.
 */
export function ServerLoadFailed({ title, children, className }: { title: string; children?: ReactNode; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Note
      tone="bad"
      title={title}
      className={className}
      action={
        <Button size="sm" variant="secondary" loading={pending} onClick={() => start(() => router.refresh())}>
          Thử lại
        </Button>
      }
    >
      {children}
    </Note>
  );
}
