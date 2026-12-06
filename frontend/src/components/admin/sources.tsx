"use client";

import { RefreshCw } from "lucide-react";
import useSWR from "swr";

import { Button, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { useAction } from "./common";

type Source = { id: string; key: string; name: string; homepage: string; access_method: string; reliability: string; permission: string; permission_note: string | null; status: string; crawl_delay_s: number; update_interval_hours: number; last_run_at: string | null; last_success_at: string | null; last_error: string | null; consecutive_failures: number; total_documents: number; linked_competitions: number };

export function Sources({ canEdit }: { canEdit: boolean }) {
  const act = useAction();
  const { data, mutate } = useSWR<{ sources: Source[] }>("/api/admin/sources");
  if (!data) return <Skeleton className="h-60" />;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-[13px]">
        <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
          <tr><th className="px-3 py-2 font-medium">Nguồn</th><th className="px-3 py-2 font-medium">Cách lấy</th><th className="px-3 py-2 font-medium">Quyền</th><th className="px-3 py-2 font-medium">Lần chạy</th><th className="px-3 py-2 font-medium">Tài liệu / cuộc thi</th><th className="px-3 py-2" /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {data.sources.map((s) => (
            <tr key={s.id} className="align-top">
              <td className="px-3 py-2"><a className="font-medium hover:underline" href={s.homepage} target="_blank" rel="noopener noreferrer">{s.name}</a><span className="block text-ink-3">{s.reliability} · {s.status}</span></td>
              <td className="px-3 py-2 text-ink-2">{s.access_method}<span className="block text-ink-3">{s.crawl_delay_s}s · mỗi {s.update_interval_hours}h</span></td>
              <td className="max-w-xs px-3 py-2 text-ink-3">{s.permission}</td>
              <td className="px-3 py-2 text-ink-3">{s.last_success_at ? timeAgo(s.last_success_at) : "—"}{s.last_error && <span className="block text-bad">{s.last_error.slice(0, 80)}</span>}{s.consecutive_failures > 0 && <span className="block">{s.consecutive_failures} lần lỗi liên tiếp</span>}</td>
              <td className="tabular px-3 py-2 text-ink-2">{s.total_documents} / {s.linked_competitions}</td>
              <td className="px-3 py-2">
                <div className="flex gap-1.5">
                  {s.access_method !== "manual" && s.status === "active" && <Button size="sm" variant="secondary" onClick={() => act(() => apiSend("POST", `/api/admin/sources/${s.id}/sync`), "Đã xếp hàng đồng bộ.")}><RefreshCw className="size-3.5" /></Button>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => act(() => apiSend("PATCH", `/api/admin/sources/${s.id}`, { status: s.status === "active" ? "paused" : "active" }), "Đã cập nhật nguồn.", () => mutate())}>{s.status === "active" ? "Tạm dừng" : "Bật"}</Button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
