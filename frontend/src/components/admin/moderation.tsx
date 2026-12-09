"use client";

import Link from "next/link";
import useSWR from "swr";

import { Badge, Button, EmptyState, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { CompetitionCard } from "@/lib/types";
import { LoadFailed } from "@/components/load-failed";
import { useAction } from "./common";

export function Claims() {
  const act = useAction();
  const { data, error, mutate } = useSWR<{ claims: { id: string; organization_name: string; position: string | null; work_email: string | null; evidence: string; created_at: string; competition: CompetitionCard; user: { display_name: string; handle: string } }[] }>("/api/admin/claims");
  if (!data) return error ? <LoadFailed error={error} retry={() => mutate()} /> : <Skeleton className="h-40" />;
  if (data.claims.length === 0) return <EmptyState title="Không có yêu cầu đang chờ" />;
  return (
    <ul className="space-y-3">
      {data.claims.map((c) => (
        <li key={c.id} className="rounded-lg border border-line bg-surface p-4 text-sm">
          <p><Link className="font-medium hover:underline" href={`/u/${c.user.handle}`}>{c.user.display_name}</Link> muốn quản lý <Link className="link" href={`/competitions/${c.competition.slug}`}>{c.competition.title}</Link></p>
          <p className="text-[13px] text-ink-3">{c.organization_name}{c.position ? ` · ${c.position}` : ""}{c.work_email ? ` · ${c.work_email}` : ""} · {timeAgo(c.created_at)}</p>
          <p className="mt-2 whitespace-pre-line text-[13px]">{c.evidence}</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => act(() => apiSend("POST", `/api/admin/claims/${c.id}/decide`, { approve: true }), "Đã duyệt.", () => mutate())}>Duyệt</Button>
            <Button size="sm" variant="ghost" onClick={() => { const note = prompt("Lý do (gửi cho người yêu cầu):") ?? undefined; act(() => apiSend("POST", `/api/admin/claims/${c.id}/decide`, { approve: false, note }), "Đã từ chối.", () => mutate()); }}>Từ chối</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Reports() {
  const act = useAction();
  const { data, error, mutate } = useSWR<{ reports: { id: string; target_type: string; target_id: string; target: Record<string, string> | null; reason: string; details: string | null; created_at: string; reporter: string | null }[] }>("/api/admin/reports");
  if (!data) return error ? <LoadFailed error={error} retry={() => mutate()} /> : <Skeleton className="h-40" />;
  if (data.reports.length === 0) return <EmptyState title="Không có báo cáo mở" />;
  return (
    <ul className="space-y-3">
      {data.reports.map((r) => {
        const t = r.target ?? {};
        const href = r.target_type === "user" ? `/u/${t.handle}` : r.target_type === "team" ? `/r/${t.slug}` : r.target_type === "competition" ? `/competitions/${t.slug}` : null;
        return (
          <li key={r.id} className="rounded-lg border border-line bg-surface p-4 text-sm">
            <p><Badge>{r.target_type}</Badge> {href ? <Link className="link" href={href}>{t.display_name ?? t.name ?? t.title}</Link> : r.target_id} · <span className="font-medium">{r.reason}</span></p>
            {r.details && <p className="mt-1 text-[13px]">{r.details}</p>}
            <p className="text-[12px] text-ink-3">Người báo cáo: {r.reporter ?? "—"} · {timeAgo(r.created_at)}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => act(() => apiSend("POST", `/api/admin/reports/${r.id}/decide`, { action: "actioned" }), "Đã xử lý.", () => mutate())}>Đã xử lý</Button>
              {r.target_type === "user" && <Button size="sm" variant="danger" onClick={() => confirm("Tạm khóa tài khoản này?") && act(() => apiSend("POST", `/api/admin/reports/${r.id}/decide`, { action: "actioned", suspend_user: true }), "Đã tạm khóa tài khoản.", () => mutate())}>Tạm khóa</Button>}
              <Button size="sm" variant="ghost" onClick={() => act(() => apiSend("POST", `/api/admin/reports/${r.id}/decide`, { action: "dismiss" }), "Đã bỏ qua.", () => mutate())}>Bỏ qua</Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
