"use client";

import clsx from "clsx";
import { useState } from "react";
import useSWR from "swr";

import { Button, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { useAction } from "./common";
import { formatDateTime, timeAgo } from "@/lib/format";
import { jobKind, type SourceHealth, SourceTable } from "./health";
import { type QueueHealth, type WorkerHealth, workerSummary } from "./dashboard";

type HeldChange = { id: string; title: string; kind: string; detail: string; at: string; release_issue: string | null };
type Operations = {
  worker: WorkerHealth & { overdue: boolean }; queue: QueueHealth; sources: SourceHealth[];
  can_review: boolean; held: HeldChange[];
};

/** Worker health from heartbeats (not from the API answering), and queue failures grouped by error. */
export function OperationsHealth() {
  const act = useAction();
  const [all, setAll] = useState(false);
  const { data, mutate } = useSWR<Operations>("/api/admin/operations", { refreshInterval: 15000 });
  if (!data) return <Skeleton className="h-40" />;
  const w = workerSummary(data.worker);
  const q = data.queue;
  // What runs now, or the last one to run; every restart leaves another row behind, so the rest wait behind a button.
  const alive = data.worker.workers.filter((x) => x.alive && !x.stopped_at);
  const current = alive.length > 0 ? alive : data.worker.workers.slice(0, 1);
  const past = data.worker.workers.length - current.length;
  const shown = all ? data.worker.workers : current;
  const decide = (id: string, action: "release" | "dismiss") =>
    act(() => apiSend("POST", '/api/admin/operations/changes/' + id + '/' + action),
      action === "release" ? "Đã xếp hàng gửi khi worker hoạt động bình thường." : "Đã bỏ thông báo.", () => mutate());
  return (
    <div className="space-y-6">
      {data.held.length > 0 && <section aria-labelledby="held" className="rounded-xl border border-line bg-surface p-5">
        <h2 id="held" className="text-[17px] font-semibold tracking-tight">Thông báo chờ duyệt ({data.held.length})</h2>
        <ul className="divide-y divide-line text-sm">
          {data.held.map((c) => (
            <li key={c.id} className="space-y-1 py-2">
              <strong>{c.title}</strong>
              <p className="break-words">{c.kind} · {c.detail}</p>
              <p className="text-ink-3">{formatDateTime(c.at)}</p>
              {c.release_issue && <p className="text-bad">{c.release_issue}</p>}
              {data.can_review && <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={!!c.release_issue} onClick={() => decide(c.id, "release")}>Duyệt gửi</Button>
                <Button size="sm" variant="ghost" onClick={() => decide(c.id, "dismiss")}>Bỏ thông báo</Button>
              </div>}
            </li>
          ))}
        </ul>
      </section>}
      <section aria-labelledby="worker" className="rounded-xl border border-line bg-surface p-5">
        <h2 id="worker" className="text-[17px] font-semibold tracking-tight">Worker</h2>
        <p className={clsx("mt-1 text-[14px]", w.tone === "bad" && "text-bad", w.tone === "warn" && "text-accent")}>{w.text}</p>
        {shown.length > 0 && (
          <div className="relative mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
                <tr><th className="px-3 py-2 font-medium">Worker</th><th className="px-3 py-2 font-medium">Chế độ</th><th className="px-3 py-2 font-medium">Bắt đầu</th><th className="px-3 py-2 font-medium">Tín hiệu cuối</th><th className="px-3 py-2 font-medium">Thành công / lỗi</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((x) => (
                  <tr key={x.worker_id}>
                    <td className="px-3 py-2 font-mono text-[12px]">{x.worker_id}</td>
                    <td className="px-3 py-2">{x.mode === "loop" ? "Chạy liên tục" : "Theo lịch"}</td>
                    <td className="px-3 py-2 text-ink-3">{formatDateTime(x.started_at)}</td>
                    <td className="px-3 py-2">{x.stopped_at ? `Đã dừng ${timeAgo(x.stopped_at)}` : x.alive ? `${timeAgo(x.last_seen_at)}` : <span className="text-bad">Mất tín hiệu từ {timeAgo(x.last_seen_at)}</span>}</td>
                    <td className="tabular px-3 py-2">{x.jobs_succeeded} / {x.jobs_failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {past > 0 && <Button size="sm" variant="ghost" className="mt-2" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Ẩn các lần chạy trước" : `Xem ${past} lần chạy trước`}</Button>}
      </section>
      <section aria-labelledby="queue" className="rounded-xl border border-line bg-surface p-5">
        <h2 id="queue" className="text-[17px] font-semibold tracking-tight">Hàng đợi</h2>
        <p className="mt-1 text-[14px] text-ink-2">
          {q.due === 0 ? "Không có tác vụ đến hạn." : `${q.due} tác vụ đến hạn, lâu nhất đã chờ ${q.oldest_due_minutes} phút.`} {q.running > 0 && `${q.running} đang chạy.`} {q.dead_total > 0 && `${q.dead_total} tác vụ đã hết lượt thử lại.`}
        </p>
        {q.failures_24h.length > 0 && (
          <>
            <h3 className="mt-3 text-[13px] font-medium text-ink-2">Lỗi 24 giờ qua, gộp theo nguyên nhân</h3>
            <ul className="mt-1 divide-y divide-line rounded-lg border border-line bg-surface text-[13px]">
              {q.failures_24h.map((f, i) => (
                <li key={i} className="flex gap-3 px-3 py-2">
                  <span className="tabular w-8 shrink-0 text-right font-semibold">{f.count}</span>
                  <span className="min-w-0"><span className="font-medium">{jobKind(f.kind)}</span> <span className="text-ink-3">· {f.status === "dead" ? "hết lượt" : "sẽ thử lại"}</span><span className="block truncate font-mono text-[12px] text-ink-3">{f.error || "(không có thông báo lỗi)"}</span></span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section aria-labelledby="sync" className="rounded-xl border border-line bg-surface p-5">
        <h2 id="sync" className="text-[17px] font-semibold tracking-tight">Đọc nguồn</h2>
        <p className="mb-2 mt-0.5 text-[13px] text-ink-3">Chỉ tính các lần đọc trực tiếp thành công. Một cuộc thi có thể xuất hiện ở nhiều nguồn.</p>
        <SourceTable sources={data.sources} />
      </section>
    </div>
  );
}
