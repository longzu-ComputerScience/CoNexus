"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";

import { Badge, Button, Select, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useAction } from "./common";
import { jobKind } from "./health";

type Job = { id: string; kind: string; status: string; attempts: number; max_attempts: number; payload: Record<string, unknown>; last_error: string; result: Record<string, unknown>; created_at: string; finished_at: string | null };

const JOB_STATUS: Record<string, string> = { queued: "đang chờ", running: "đang chạy", failed: "lỗi, sẽ thử lại", dead: "hết lượt thử", succeeded: "thành công" };

export function Jobs() {
  const act = useAction();
  // The dashboard links here with ?status=, to the jobs it counted.
  const [status, setStatus] = useState(useSearchParams().get("status") ?? "");
  const { data, mutate } = useSWR<{ jobs: Job[] }>(`/api/admin/jobs${status ? `?status=${status}` : ""}`, { refreshInterval: 10000 });
  return (
    <div>
      <Select aria-label="Trạng thái tác vụ" className="mb-3 h-9 w-auto text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">Tất cả</option><option value="queued">Đang chờ</option><option value="running">Đang chạy</option><option value="failed">Lỗi</option><option value="dead">Hết lượt thử</option><option value="succeeded">Thành công</option>
      </Select>
      {!data ? <Skeleton className="h-40" /> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-[13px]">
          {data.jobs.map((j) => (
            <li key={j.id} className="flex flex-col gap-1 px-4 py-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p><span className="font-medium">{jobKind(j.kind)}</span> <Badge tone={j.status === "succeeded" ? "good" : j.status === "failed" || j.status === "dead" ? "bad" : "neutral"}>{JOB_STATUS[j.status] ?? j.status}</Badge> <span className="text-ink-3">· {j.attempts}/{j.max_attempts} lượt · {formatDateTime(j.created_at)}</span></p>
                {j.last_error && <p className="truncate font-mono text-[12px] text-ink-3">{j.last_error.split("\n")[0]}</p>}
              </div>
              {(j.status === "failed" || j.status === "dead") && <Button size="sm" variant="secondary" onClick={() => act(() => apiSend("POST", `/api/admin/jobs/${j.id}/retry`), "Đã xếp hàng chạy lại.", () => mutate())}>Chạy lại</Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
