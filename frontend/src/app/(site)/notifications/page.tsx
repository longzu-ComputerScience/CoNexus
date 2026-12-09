"use client";

import clsx from "clsx";
import Link from "next/link";
import useSWR from "swr";

import { RequireLogin } from "@/components/require-login";
import { Button, EmptyState, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { LoadFailed } from "@/components/load-failed";
import type { Notification } from "@/lib/types";

function Notifications() {
  const { data, error, mutate } = useSWR<{ unread: number; items: Notification[] }>("/api/me/notifications?limit=100");
  async function read(ids: string[] | "all") {
    await apiSend("POST", "/api/me/notifications/read", ids === "all" ? { all: true } : { ids });
    mutate();
  }
  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-[26px] font-semibold tracking-tight">Thông báo</h1>
        {data && data.unread > 0 && <Button size="sm" variant="ghost" onClick={() => read("all")}>Đánh dấu đã đọc tất cả</Button>}
      </div>
      {error && !data ? <LoadFailed error={error} retry={() => mutate()} /> : !data ? <Skeleton className="mt-6 h-60" /> : data.items.length === 0 ? (
        <div className="mt-6"><EmptyState title="Chưa có thông báo">Theo dõi một cuộc thi để nhận nhắc hạn và thông báo khi thể lệ hoặc thời hạn thay đổi.</EmptyState></div>
      ) : (
        <ul className="mt-6 divide-y divide-line rounded-lg border border-line bg-surface">
          {data.items.map((n) => (
            <li key={n.id} className={clsx("relative px-4 py-3", !n.read && "bg-brand-soft/40")}>
              <div className="flex items-start gap-3">
                <span aria-hidden className={clsx("mt-2 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} />
                <div className="min-w-0 flex-1">
                  {n.link ? (
                    <Link href={n.link} onClick={() => !n.read && read([n.id])} className="text-sm font-medium after:absolute after:inset-0 hover:underline">{n.title}</Link>
                  ) : <p className="text-sm font-medium">{n.title}</p>}
                  {n.body && <p className="text-[13px] text-ink-2">{n.body}</p>}
                  <p className="text-[12px] text-ink-3">{timeAgo(n.created_at)}{!n.read && <span className="sr-only">, chưa đọc</span>}</p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Page() {
  return <RequireLogin>{() => <Notifications />}</RequireLogin>;
}
