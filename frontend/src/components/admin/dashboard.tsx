"use client";

import clsx from "clsx";
import { ChevronRight, CircleCheck, CircleX, TrendingDown, TrendingUp, TriangleAlert } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { LoadFailed } from "@/components/load-failed";
import { ButtonLink, Skeleton } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { ActivityFeed } from "./activity";
import { ActivityChart, jobKind, nextRun, type SourceHealth, sourceState, SourceTable } from "./health";

export type WorkerHealth = {
  state: "running" | "scheduled" | "stopped" | "never_seen";
  workers: { worker_id: string; mode: string; started_at: string; last_seen_at: string; stopped_at: string | null; jobs_succeeded: number; jobs_failed: number; alive: boolean }[];
};
export type QueueHealth = {
  due: number; oldest_due_minutes: number | null; running: number; failed_24h: number; dead_total: number;
  failures_24h: { kind: string; status: string; error: string; count: number }[];
  /** Absent from an API older than this page. */
  now?: { kind: string; since: string; about: string | null }[]; waiting?: Record<string, number>; retrying?: number;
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

type Pulse = {
  jobs: { day: string; succeeded: number; failed: number }[];
  sources: SourceHealth[];
  completeness: { total: number; fields: { key: string; label: string; missing: number }[] };
};

type Tone = "good" | "warn" | "bad";

/** One answer to "is it working?", from the worker's own signals, the queue and the sources; never from the API answering. */
function verdict(d: Dashboard, p?: Pulse): { tone: Tone; title: string; text: string; href: string; action: string } {
  const last = d.worker.workers[0];
  const ops = { href: "/admin/operations", action: "Xem vận hành" };
  if (d.worker.state === "never_seen")
    return { tone: "bad", title: "Chưa có worker nào chạy", text: "Nguồn chưa được đọc, nhắc hạn và email chưa được gửi. Hãy khởi động worker.", ...ops };
  if (d.worker.state === "stopped")
    return { tone: "bad", title: "Worker đã dừng", text: `Tín hiệu cuối ${timeAgo(last.last_seen_at)}. Cho tới khi worker chạy lại, nguồn không được đọc, nhắc hạn và email không được gửi.`, ...ops };
  if ((d.queue.oldest_due_minutes ?? 0) > 60)
    return { tone: "bad", title: "Hàng đợi bị ứ", text: `${d.queue.due} tác vụ đến hạn, lâu nhất đã chờ ${d.queue.oldest_due_minutes} phút dù worker vẫn báo tín hiệu.`, ...ops };
  const broken = p?.sources.filter((s) => sourceState(s).tone !== "good") ?? [];
  if (broken.length)
    return {
      tone: "warn", title: `Worker đang chạy, ${broken.length} nguồn cần xem`,
      text: `${broken.slice(0, 3).map((s) => `${s.name}: ${sourceState(s).text.toLocaleLowerCase("vi")}`).join(". ")}.`,
      href: "/admin/sources", action: "Xem nguồn",
    };
  if (d.queue.failed_24h > 0)
    return { tone: "warn", title: "Worker đang chạy, có tác vụ lỗi", text: `${d.queue.failed_24h} tác vụ lỗi trong 24 giờ qua.`, ...ops };
  return {
    tone: "good", title: "Hệ thống đang chạy bình thường",
    text: `${d.worker.state === "scheduled" ? "Worker chạy theo lịch, lần gần nhất" : "Tín hiệu worker"} ${timeAgo(last.last_seen_at)}. Không có tác vụ lỗi trong 24 giờ qua.`, ...ops,
  };
}

const LOOK = {
  good: { Icon: CircleCheck, chip: "bg-good-soft text-good" },
  warn: { Icon: TriangleAlert, chip: "bg-accent-soft text-accent-ink" },
  bad: { Icon: CircleX, chip: "bg-bad-soft text-bad" },
};

type Task = { key: string; title: string; why: string; count: number; href: string; now?: boolean };

/** What waits for a person, the things students rely on first. The order is fixed by consequence, not by count. */
function tasks({ review, competitions: c, queue, ...d }: Dashboard): Task[] {
  const examples = d.auto_published_unreviewed.examples.slice(0, 2).map((x) => x.title).join(" · ");
  const all: Task[] = [
    { key: "critical", now: true, title: "Nguồn ghi khác nhau về hạn, điều kiện hoặc link đăng ký", why: "Sinh viên có thể lỡ hạn vì thông tin này", count: review.critical_conflicts, href: "/admin/review?priority=high" },
    { key: "reports", now: true, title: "Báo cáo chưa xử lý", why: "Người dùng báo sai thông tin hoặc vi phạm", count: review.reports_open, href: "/admin/reports" },
    { key: "disputed", now: true, title: "Cuộc thi đang tranh chấp thông tin", why: "Vẫn hiển thị cho sinh viên", count: c.disputed, href: "/admin/competitions?view=disputed" },
    { key: "claims", title: "Ban tổ chức xin quản lý trang", why: "Đang chờ xác nhận", count: review.claims_pending, href: "/admin/reports" },
    { key: "auto", title: "Đã đăng tự động, chưa ai đối chiếu", why: examples, count: d.auto_published_unreviewed.count, href: "/admin/competitions?view=unchecked" },
    { key: "awaiting", title: "Chờ duyệt trước khi đăng", why: "Sinh viên chưa thấy các cuộc thi này", count: c.awaiting_review, href: "/admin/competitions?view=review" },
    { key: "review", title: "Mục khác trong hàng chờ duyệt", why: review.oldest_open_days ? `Lâu nhất đã chờ ${review.oldest_open_days} ngày` : "", count: review.open_total - review.critical_conflicts, href: "/admin/review" },
    { key: "sources", title: "Nguồn đọc bị lỗi", why: d.sources_failing.slice(0, 2).map((s) => s.name).join(", "), count: d.sources_failing.length, href: "/admin/sources" },
    { key: "stale", title: "Còn hạn nhưng 14 ngày chưa kiểm tra lại", why: "Hạn đăng ký có thể đã đổi", count: c.stale, href: "/admin/competitions?view=published" },
    { key: "posters", title: "Poster chưa xét quyền sử dụng", why: "Chưa hiển thị cho sinh viên", count: d.posters.unreviewed ?? 0, href: "/admin/competitions?view=posters" },
    { key: "dead", title: "Tác vụ đã hết lượt thử lại", why: "Chỉ chạy lại khi có người yêu cầu", count: queue.dead_total, href: "/admin/operations?status=dead#jobs" },
  ];
  return all.filter((t) => t.count > 0);
}

const CARD = "rounded-xl border border-line bg-surface";
const H2 = "text-[17px] font-semibold tracking-tight";

export function DashboardView() {
  const { data, error, mutate } = useSWR<Dashboard>("/api/admin/dashboard", { refreshInterval: 60000 });
  const pulse = useSWR<Pulse>("/api/admin/pulse", { refreshInterval: 60000 });
  if (error && !data) return <LoadFailed className="m-6" error={error} retry={() => mutate()} />;
  if (!data || (!pulse.data && !pulse.error))
    return (
      <div className="space-y-6 px-4 py-6 sm:px-6">
        <Skeleton className="h-44 rounded-xl" />
        <div className="grid gap-6 xl:grid-cols-[7fr_5fr]"><Skeleton className="h-96 rounded-xl" /><Skeleton className="h-96 rounded-xl" /></div>
      </div>
    );

  const p = pulse.data;
  const v = verdict(data, p);
  const { Icon, chip } = LOOK[v.tone];
  const todo = tasks(data);
  const c = data.competitions;
  const delta = data.traffic.views_7d - data.traffic.views_prev_7d;
  return (
    <div className="space-y-6 px-4 py-6 sm:px-6">
      <section aria-labelledby="sys" className={clsx(CARD, "grid gap-x-10 gap-y-6 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]")}>
        <div className="flex items-start gap-4">
          <span aria-hidden className={clsx("grid size-12 shrink-0 place-items-center rounded-full", chip)}><Icon className="size-6" /></span>
          <div className="min-w-0">
            <h2 id="sys" className="text-[20px] font-semibold tracking-tight">{v.title}</h2>
            <p className="mt-1 max-w-xl text-[14px] leading-relaxed text-ink-2">{v.text}</p>
            <Now q={data.queue} sources={p?.sources} />
            <ButtonLink size="sm" variant={v.tone === "bad" ? "primary" : "secondary"} className="mt-3" href={v.href}>{v.action}</ButtonLink>
          </div>
        </div>
        {p && <ActivityChart days={p.jobs} />}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section aria-labelledby="recent" className={clsx(CARD, "overflow-hidden max-xl:order-last")}>
          <h2 id="recent" className={clsx(H2, "px-5 pb-2.5 pt-4")}>Vừa xảy ra</h2>
          <ActivityFeed />
        </section>

        <div className="space-y-6">
        <section aria-labelledby="todo" className={clsx(CARD, "overflow-hidden")}>
          <h2 id="todo" className={clsx(H2, "px-5 pb-3 pt-4")}>Cần xử lý</h2>
          {todo.length === 0 ? (
            <p className="px-5 pb-6 text-[14px] text-ink-2">Không có việc nào đang chờ.</p>
          ) : (
            <ol className="divide-y divide-line border-t border-line">
              {todo.map((t) => (
                <li key={t.key}>
                  <Link href={t.href} className="group flex items-center gap-4 px-5 py-3 hover:bg-surface-2 focus-visible:-outline-offset-2">
                    <span className={clsx("tabular grid h-9 min-w-9 shrink-0 place-items-center rounded-lg px-2 text-[15px] font-semibold", t.now ? "bg-bad-soft text-bad" : "bg-surface-2 text-ink group-hover:bg-surface-3")}>{t.count}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-medium text-ink">{t.title}</span>
                      {t.why && <span className="block truncate text-[13px] text-ink-3">{t.why}</span>}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </section>

          {p && <Completeness data={p.completeness} />}
          <section aria-labelledby="usage" className={clsx(CARD, "p-5")}>
            <h2 id="usage" className={H2}>Sinh viên, 7 ngày qua</h2>
            <dl className="mt-3 grid grid-cols-3 gap-4">
              <Figure label="Lượt xem cuộc thi" value={data.traffic.views_7d} note={data.traffic.views_prev_7d > 0 ? `tuần trước ${data.traffic.views_prev_7d}` : undefined} trend={data.traffic.views_prev_7d > 0 ? delta : 0} />
              <Figure label="Tài khoản mới" value={data.users.new_7d} note={`${data.users.total} tài khoản`} />
              <Figure label="Đang mở đăng ký" value={c.open} note={`${c.published} đã đăng`} />
            </dl>
          </section>
        </div>
      </div>

      {p ? (
        <section aria-labelledby="sources" className={clsx(CARD, "p-5")}>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="sources" className={H2}>Nguồn tự động</h2>
            <Link href="/admin/sources" className="text-[13px] font-medium text-brand-ink hover:underline">Quản lý nguồn</Link>
          </div>
          <SourceTable sources={p.sources} />
        </section>
      ) : (
        <LoadFailed error={pulse.error} retry={() => pulse.mutate()} />
      )}
    </div>
  );
}

/** What the worker is doing at this moment and what comes next; numbers only where there is something to say. */
function Now({ q, sources }: { q: QueueHealth; sources?: SourceHealth[] }) {
  const waiting = Object.entries(q.waiting ?? {}).sort((a, b) => b[1] - a[1]);
  const next = sources?.filter((s) => !s.blocked && s.next_run).sort((a, b) => a.next_run!.localeCompare(b.next_run!))[0];
  const rows: { name: string; text: string; bad?: boolean }[] = [
    { name: "Đang làm", text: q.now?.length ? q.now.slice(0, 2).map((j) => [jobKind(j.kind), j.about].filter(Boolean).join(": ")).join(" · ") : q.running ? `${q.running} tác vụ` : "Không có tác vụ nào" },
    ...(waiting.length ? [{ name: "Đang chờ", text: waiting.slice(0, 3).map(([k, n]) => `${n} ${jobKind(k).toLocaleLowerCase("vi")}`).join(", ") }] : []),
    ...(q.retrying ? [{ name: "Sẽ thử lại", text: `${q.retrying} tác vụ` }] : []),
    ...(q.dead_total ? [{ name: "Hết lượt thử", text: `${q.dead_total} tác vụ`, bad: true }] : []),
    ...(next ? [{ name: "Đọc nguồn tiếp", text: `${next.name}, ${nextRun(next.next_run!)}` }] : []),
  ];
  return (
    <dl className="mt-4 space-y-1.5 text-[13px]">
      {rows.map((r) => (
        <div key={r.name} className="flex gap-3"><dt className="w-28 shrink-0 text-ink-3">{r.name}</dt><dd className={clsx("line-clamp-2 min-w-0", r.bad ? "font-medium text-bad" : "text-ink")}>{r.text}</dd></div>
      ))}
    </dl>
  );
}

function Figure({ label, value, note, trend = 0 }: { label: string; value: number; note?: string; trend?: number }) {
  const Trend = trend > 0 ? TrendingUp : TrendingDown;
  return (
    <div className="flex flex-col">
      <dt className="text-[13px] text-ink-3">{label}</dt>
      <dd className="tabular order-first flex items-center gap-1.5 text-[26px] font-semibold leading-tight tracking-tight text-ink">
        {value.toLocaleString("vi-VN")}
        {trend !== 0 && <Trend className={clsx("size-4", trend > 0 ? "text-good" : "text-ink-3")} aria-label={trend > 0 ? "tăng" : "giảm"} />}
      </dd>
      {note && <dd className="text-[12px] text-ink-3">{note}</dd>}
    </div>
  );
}

/** Of the competitions students can still enter, how many have each fact; a bar opens the ones that do not. */
function Completeness({ data }: { data: Pulse["completeness"] }) {
  if (data.total === 0) return null;
  const fields = [...data.fields].sort((a, b) => b.missing - a.missing);
  return (
    <section aria-labelledby="quality" className={clsx(CARD, "p-5")}>
      <h2 id="quality" className={H2}>Thông tin còn thiếu</h2>
      <p className="mt-0.5 text-[13px] text-ink-3">Trên {data.total} cuộc thi sinh viên còn tham gia được</p>
      <ul className="-mx-2 mt-3">
        {fields.map((f) => {
          const have = (data.total - f.missing) / data.total;
          const row = (
            <>
              <span className="w-32 shrink-0 text-[13px] text-ink-2">{f.label}</span>
              <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
                <span className={clsx("block h-full rounded-full", have < 0.5 ? "bg-accent" : "bg-brand")} style={{ width: `${have * 100}%` }} />
              </span>
              <span className="tabular w-16 shrink-0 text-right text-[13px] text-ink-2">{f.missing ? `thiếu ${f.missing}` : "đủ"}</span>
            </>
          );
          return (
            <li key={f.key}>
              {f.missing ? (
                <Link href={`/admin/competitions?view=missing&field=${f.key}`} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-2">{row}</Link>
              ) : (
                <span className="flex items-center gap-3 px-2 py-1.5">{row}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
