"use client";

import clsx from "clsx";
import useSWR from "swr";

import { Skeleton } from "@/components/ui";
import { formatDateTime, timeAgo } from "@/lib/format";
import { type QueueHealth, type WorkerHealth, workerSummary } from "./dashboard";

/** Worker health from heartbeats (not from the API answering), and queue failures grouped by error. */
export function OperationsHealth() {
  const { data } = useSWR<{ worker: WorkerHealth; queue: QueueHealth }>("/api/admin/operations", { refreshInterval: 15000 });
  if (!data) return <Skeleton className="h-40" />;
  const w = workerSummary(data.worker);
  const q = data.queue;
  return (
    <div className="space-y-6">
      <section aria-labelledby="worker">
        <h2 id="worker" className="text-[15px] font-semibold">Worker</h2>
        <p className={clsx("mt-1 text-[14px]", w.tone === "bad" && "text-bad", w.tone === "warn" && "text-accent")}>{w.text}</p>
        {data.worker.workers.length > 0 && (
          <div className="mt-2 overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
                <tr><th className="px-3 py-2 font-medium">Worker</th><th className="px-3 py-2 font-medium">Chế độ</th><th className="px-3 py-2 font-medium">Bắt đầu</th><th className="px-3 py-2 font-medium">Tín hiệu cuối</th><th className="px-3 py-2 font-medium">Thành công / lỗi</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.worker.workers.map((x) => (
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
      </section>
      <section aria-labelledby="queue">
        <h2 id="queue" className="text-[15px] font-semibold">Hàng đợi</h2>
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
                  <span className="min-w-0"><span className="font-medium">{f.kind}</span> <span className="text-ink-3">· {f.status === "dead" ? "hết lượt" : "sẽ thử lại"}</span><span className="block truncate font-mono text-[12px] text-ink-3">{f.error || "(không có thông báo lỗi)"}</span></span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
