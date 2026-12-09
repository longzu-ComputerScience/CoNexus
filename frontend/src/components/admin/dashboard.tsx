"use client";

import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import useSWR from "swr";

import { Skeleton } from "@/components/ui";
import { timeAgo } from "@/lib/format";

export type WorkerHealth = {
  state: "running" | "scheduled" | "stopped" | "never_seen";
  workers: { worker_id: string; mode: string; started_at: string; last_seen_at: string; stopped_at: string | null; jobs_succeeded: number; jobs_failed: number; alive: boolean }[];
};
export type QueueHealth = {
  due: number; oldest_due_minutes: number | null; running: number; failed_24h: number; dead_total: number;
  failures_24h: { kind: string; status: string; error: string; count: number }[];
};
type Dashboard = {
  competitions: { published: number; open: number; upcoming: number; awaiting_review: number; disputed: number; stale: number };
  review: { open_by_kind: Record<string, number>; open_total: number; oldest_open_days: number | null; critical_conflicts: number; reports_open: number; claims_pending: number };
  auto_published_unreviewed: { count: number; examples: { id: string; slug: string; title: string }[] };
  sources_failing: { id: string; name: string; failures: number; error: string }[];
  posters: Record<string, number>;
  worker: WorkerHealth;
  queue: QueueHealth;
  users: { total: number; new_7d: number };
  traffic: { views_7d: number; views_prev_7d: number };
};

export function workerSummary(w: WorkerHealth): { tone: "good" | "bad" | "warn"; text: string } {
  const last = w.workers[0];
  switch (w.state) {
    case "running":
      return { tone: "good", text: `Đang chạy (${w.workers.filter((x) => x.alive).length} worker, tín hiệu gần nhất ${timeAgo(last.last_seen_at)})` };
    case "scheduled":
      return { tone: "good", text: `Chạy theo lịch, lần gần nhất ${timeAgo(last.last_seen_at)}` };
    case "stopped":
      return { tone: "bad", text: `Không có worker nào đang chạy. Tín hiệu cuối ${timeAgo(last.last_seen_at)}` };
    default:
      return { tone: "warn", text: "Chưa ghi nhận worker nào. Hàng đợi sẽ không được xử lý cho tới khi worker chạy." };
  }
}

type Task = { key: string; text: ReactNode; count?: number; href: string; urgent?: boolean; detail?: ReactNode };

export function DashboardView() {
  const { data, error } = useSWR<Dashboard>("/api/admin/dashboard", { refreshInterval: 60000 });
  if (error) return <p className="px-4 py-8 text-ink-2 sm:px-6">Không tải được số liệu tổng quan: {(error as Error).message}</p>;
  if (!data) return <div className="space-y-4 px-4 py-6 sm:px-6"><Skeleton className="h-48" /><Skeleton className="h-32" /></div>;

  const { review, competitions: c, queue } = data;
  const worker = workerSummary(data.worker);
  const otherReview = review.open_total - review.critical_conflicts;
  const tasks: Task[] = [
    ...(data.worker.state === "stopped" || data.worker.state === "never_seen"
      ? [{ key: "worker", text: worker.text, href: "/admin/operations", urgent: true }]
      : []),
    { key: "critical", text: "Mâu thuẫn ở thông tin sinh viên dựa vào để quyết định (hạn, điều kiện, link đăng ký)", count: review.critical_conflicts, href: "/admin/review?priority=high", urgent: true },
    {
      key: "auto", text: "Cuộc thi được đăng tự động nhưng chưa ai đối chiếu với nguồn", count: data.auto_published_unreviewed.count, href: "/admin/competitions?view=unchecked",
      detail: data.auto_published_unreviewed.examples.slice(0, 3).map((e) => e.title).join(" · "),
    },
    { key: "review", text: <>Mục khác trong hàng chờ duyệt{review.oldest_open_days ? `, mục lâu nhất đã chờ ${review.oldest_open_days} ngày` : ""}</>, count: otherReview, href: "/admin/review" },
    { key: "awaiting", text: "Cuộc thi chờ duyệt trước khi đăng", count: c.awaiting_review, href: "/admin/competitions?view=review" },
    { key: "disputed", text: "Cuộc thi đang có tranh chấp thông tin", count: c.disputed, href: "/admin/competitions?view=disputed" },
    { key: "reports", text: "Báo cáo sai thông tin hoặc vi phạm chưa xử lý", count: review.reports_open, href: "/admin/reports" },
    { key: "claims", text: "Yêu cầu quản lý trang từ ban tổ chức", count: review.claims_pending, href: "/admin/reports" },
    { key: "sources", text: "Nguồn dữ liệu đang lỗi", count: data.sources_failing.length, href: "/admin/sources", detail: data.sources_failing.slice(0, 3).map((s) => s.name).join(" · ") },
    { key: "dead", text: "Tác vụ đã hết lượt thử lại", count: queue.dead_total, href: "/admin/operations" },
    { key: "stale", text: "Cuộc thi còn hạn nhưng nguồn chưa được kiểm tra lại trong 14 ngày", count: c.stale, href: "/admin/competitions?view=published" },
    { key: "posters", text: "Ảnh bìa chưa xét quyền sử dụng (đang không hiển thị cho sinh viên)", count: data.posters.unreviewed ?? 0, href: "/admin/competitions?view=posters" },
  ].filter((t) => t.count === undefined || t.count > 0);

  const delta = data.traffic.views_7d - data.traffic.views_prev_7d;
  return (
    <div className="space-y-8 px-4 py-6 sm:px-6">
      <section aria-labelledby="todo">
        <h2 id="todo" className="text-[15px] font-semibold">Cần xử lý</h2>
        {tasks.length === 0 ? (
          <p className="mt-2 text-[14px] text-ink-2">Không có việc nào đang chờ.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
            {tasks.map((t) => (
              <li key={t.key}>
                <Link href={t.href} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                  {t.count !== undefined && (
                    <span className={clsx("tabular w-10 shrink-0 text-right text-[18px] font-semibold", t.urgent ? "text-bad" : "text-ink")}>{t.count}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={clsx("block text-[14px]", t.urgent && t.count === undefined && "font-medium text-bad")}>{t.text}</span>
                    {t.detail && <span className="block truncate text-[12px] text-ink-3">{t.detail}</span>}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-8 lg:grid-cols-3">
        <section aria-labelledby="sys">
          <h2 id="sys" className="text-[15px] font-semibold">Hệ thống</h2>
          <dl className="mt-2 space-y-2 text-[14px]">
            <Row label="Worker"><span className={clsx(worker.tone === "bad" && "text-bad", worker.tone === "warn" && "text-accent")}>{worker.text}</span></Row>
            <Row label="Hàng đợi">{queue.due === 0 ? "Không có tác vụ đến hạn" : `${queue.due} tác vụ đến hạn, lâu nhất ${queue.oldest_due_minutes} phút`}</Row>
            <Row label="Lỗi 24 giờ qua">{queue.failed_24h === 0 ? "Không có" : `${queue.failed_24h} tác vụ`} · <Link href="/admin/operations" className="link">chi tiết</Link></Row>
          </dl>
        </section>
        <section aria-labelledby="content">
          <h2 id="content" className="text-[15px] font-semibold">Nội dung đang hiển thị</h2>
          <dl className="mt-2 space-y-2 text-[14px]">
            <Row label="Đã đăng">{c.published}</Row>
            <Row label="Đang mở đăng ký">{c.open}</Row>
            <Row label="Sắp mở đăng ký">{c.upcoming}</Row>
          </dl>
        </section>
        <section aria-labelledby="usage">
          <h2 id="usage" className="text-[15px] font-semibold">Sử dụng 7 ngày qua</h2>
          <dl className="mt-2 space-y-2 text-[14px]">
            <Row label="Lượt xem cuộc thi">
              {data.traffic.views_7d}
              {data.traffic.views_prev_7d > 0 && <span className="text-ink-3"> ({delta >= 0 ? "+" : ""}{delta} so với 7 ngày trước)</span>}
            </Row>
            <Row label="Tài khoản mới">{data.users.new_7d} <span className="text-ink-3">/ {data.users.total} tổng</span></Row>
          </dl>
          <p className="mt-2 text-[12px] text-ink-3">Lượt xem không tính bot, tải trước và tài khoản quản trị.</p>
        </section>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-36 shrink-0 text-ink-3">{label}</dt>
      <dd className="tabular min-w-0">{children}</dd>
    </div>
  );
}
