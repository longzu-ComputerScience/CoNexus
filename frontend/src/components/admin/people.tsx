"use client";

import { useState } from "react";
import useSWR from "swr";

import { Input, Select, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { formatDateTime, timeAgo } from "@/lib/format";
import { LoadFailed } from "@/components/load-failed";
import { useAction } from "./common";

export function Users() {
  const act = useAction();
  const [q, setQ] = useState("");
  const { data, error, mutate } = useSWR<{ users: { id: string; email: string; role: string; status: string; display_name: string; handle: string; created_at: string; email_verified: boolean }[] }>(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  return (
    <div>
      <Input aria-label="Tìm người dùng" placeholder="Tìm theo email hoặc tên" className="mb-3 h-9 max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && !data ? <LoadFailed error={error} retry={() => mutate()} /> : !data ? <Skeleton className="h-40" /> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
          {data.users.map((u) => (
            <li key={u.id} className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1"><p className="font-medium">{u.display_name} <span className="font-normal text-ink-3">· {u.email}</span></p><p className="text-[12px] text-ink-3">{u.status}{u.email_verified ? "" : " · chưa xác nhận email"} · {timeAgo(u.created_at)}</p></div>
              <Select aria-label={`Vai trò của ${u.display_name}`} className="h-8 w-auto text-[13px]" value={u.role} onChange={(e) => act(() => apiSend("PATCH", `/api/admin/users/${u.id}`, { role: e.target.value }), "Đã đổi vai trò.", () => mutate())}>
                <option value="student">Sinh viên</option><option value="organizer">Ban tổ chức</option><option value="moderator">Kiểm duyệt</option><option value="admin">Quản trị</option>
              </Select>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Audit() {
  const { data, error, mutate } = useSWR<{ events: { id: string; action: string; target_type: string; target_id: string | null; data: Record<string, unknown>; created_at: string }[] }>("/api/admin/audit");
  if (!data) return error ? <LoadFailed error={error} retry={() => mutate()} /> : <Skeleton className="h-40" />;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-[13px]">
      {data.events.map((e) => (
        <li key={e.id} className="px-4 py-2"><span className="font-medium">{e.action}</span> <span className="text-ink-3">· {e.target_type} {e.target_id?.slice(0, 8)} · {formatDateTime(e.created_at)}</span>
          {Object.keys(e.data).length > 0 && <span className="block truncate font-mono text-[12px] text-ink-3">{JSON.stringify(e.data)}</span>}
        </li>
      ))}
    </ul>
  );
}
