"use client";

import clsx from "clsx";
import { useState } from "react";

import { formatDateTime, timeAgo } from "@/lib/format";

export type SourceHealth = {
  key: string; name: string; last_live: string | null; last_discovery: string | null;
  published_30d: number; interval_hours: number; overdue: boolean; blocked: boolean; failures: number;
  next_run?: string | null;
  syncs?: { at: string; ok: boolean; new_urls: number; error: string | null }[];
};

/** What each kind of job does, in words; a kind not listed here shows its own name. */
const JOB_KIND: Record<string, string> = {
  "source.sync": "Đọc nguồn",
  "document.process": "Xử lý bài viết",
  "document.reread": "Đọc lại bài viết",
  "competition.reindex": "Cập nhật tìm kiếm",
  "posters.render": "Xử lý poster",
  "catalog.enrich": "Bổ sung thông tin thiếu",
  "catalog.reread": "Đọc lại danh mục",
  "catalog.refresh": "Kiểm tra lại cuộc thi",
  "notify.changes": "Báo thay đổi",
  "reminders.deadlines": "Nhắc hạn đăng ký",
  "email.send": "Gửi email",
  housekeeping: "Dọn dữ liệu cũ",
};
export const jobKind = (kind: string) => JOB_KIND[kind] ?? kind;

const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Jobs finished per day, failures on top. The day under the pointer is read out above; the numbers are in a table too. */
export function ActivityChart({ days }: { days: { day: string; succeeded: number; failed: number }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.succeeded + d.failed));
  const total = days.reduce((n, d) => n + d.succeeded, 0);
  const failed = days.reduce((n, d) => n + d.failed, 0);
  const shown = at === null ? null : days[at];
  // A day with anything at all shows something, however small beside the busiest one.
  const height = (n: number) => Math.max(3, (n / max) * 88);
  return (
    <figure>
      <figcaption className="flex items-baseline justify-between gap-3 text-[13px] text-ink-3">
        <span className="font-medium text-ink-2">{shown ? `Ngày ${short(shown.day)}` : "Tác vụ worker đã làm, 14 ngày"}</span>
        <span className="tabular">
          {(shown?.succeeded ?? total).toLocaleString("vi-VN")} xong
          {(shown?.failed ?? failed) > 0 && <span className="text-bad"> · {shown?.failed ?? failed} lỗi</span>}
        </span>
      </figcaption>
      <div aria-hidden className="mt-3 flex h-24 items-end border-b border-line" onPointerLeave={() => setAt(null)}>
        {days.map((d, i) => (
          <div key={d.day} onPointerEnter={() => setAt(i)} className={clsx("flex h-full flex-1 flex-col justify-end gap-0.5 px-[3px] transition-opacity", at !== null && at !== i && "opacity-45")}>
            {d.failed > 0 && <span className="block rounded-t-[3px] bg-bad" style={{ height: height(d.failed) }} />}
            {d.succeeded > 0 && <span className={clsx("block bg-brand", d.failed === 0 && "rounded-t-[3px]")} style={{ height: height(d.succeeded) }} />}
          </div>
        ))}
      </div>
      <div aria-hidden className="tabular mt-1.5 flex justify-between text-[12px] text-ink-3"><span>{short(days[0].day)}</span><span>hôm nay</span></div>
      <table className="sr-only">
        <caption>Tác vụ đã hoàn thành theo ngày</caption>
        <thead><tr><th>Ngày</th><th>Xong</th><th>Lỗi</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{short(d.day)}</td><td>{d.succeeded}</td><td>{d.failed}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

export function sourceState(s: SourceHealth): { tone: "good" | "warn" | "bad"; text: string } {
  if (s.blocked) return { tone: "bad", text: "Bị chặn" };
  if (s.failures > 0) return { tone: "bad", text: `Lỗi ${s.failures} lần liên tiếp` };
  if (s.overdue) return { tone: "warn", text: s.last_live ? "Quá hai chu kỳ chưa đọc" : "Chưa đọc lần nào" };
  return { tone: "good", text: "Bình thường" };
}

const DOT = { good: "bg-good", warn: "bg-accent", bad: "bg-bad" };
const INK = { good: "text-ink-3", warn: "text-accent-ink", bad: "text-bad" };
const RANK = { bad: 0, warn: 1, good: 2 };

type Sync = NonNullable<SourceHealth["syncs"]>[number];

/** The last reads of a source, oldest first: a tall mark brought new pages, a short one found nothing new, red failed. */
function Reads({ syncs }: { syncs: Sync[] }) {
  return (
    <ul className="flex h-5 items-end gap-[3px]" aria-label={`${syncs.length} lần đọc gần đây, ${syncs.filter((r) => !r.ok).length} lần lỗi`}>
      {syncs.map((r) => {
        const text = `${formatDateTime(r.at)}: ${r.ok ? (r.new_urls ? `${r.new_urls} trang mới` : "không có trang mới") : (r.error ?? "lỗi")}`;
        return (
          <li key={r.at} title={text} className={clsx("w-2 rounded-[2px]", r.ok ? (r.new_urls ? "h-5 bg-brand" : "h-2.5 bg-line-strong") : "h-5 bg-bad")}>
            <span className="sr-only">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Each automatic source in a row, the ones in trouble first. */
export const nextRun = (at: string) => (Date.parse(at) <= Date.now() ? "ngay lượt tới" : `lúc ${formatDateTime(at)}`);

export function SourceTable({ sources }: { sources: SourceHealth[] }) {
  const rows = [...sources].sort((a, b) => RANK[sourceState(a).tone] - RANK[sourceState(b).tone] || b.published_30d - a.published_30d);
  const reads = rows.some((s) => s.syncs);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead className="text-[12px] text-ink-3">
          <tr>
            <th className="py-2 pr-3 font-medium">Nguồn</th>
            {reads && <th className="px-3 py-2 font-medium max-md:hidden">Các lần đọc gần đây</th>}
            <th className="px-3 py-2 font-medium">Đọc lần cuối</th>
            <th className="py-2 pl-3 text-right font-medium"><span className="sm:hidden">Mới, 30 ngày</span><span className="max-sm:hidden">Cuộc thi mới, 30 ngày</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-t border-line">
          {rows.map((s) => {
            const st = sourceState(s);
            return (
              <tr key={s.key}>
                <th scope="row" className="py-2.5 pr-3 font-medium text-ink">
                  <span className="flex items-start gap-2.5">
                    <span aria-hidden className={clsx("mt-1.5 size-2 shrink-0 rounded-full", DOT[st.tone])} />
                    <span>{s.name}<span className={st.tone === "good" ? "sr-only" : clsx("block font-normal", INK[st.tone])}> {st.text}</span></span>
                  </span>
                </th>
                {reads && <td className="px-3 py-2.5 max-md:hidden">{s.syncs?.length ? <Reads syncs={s.syncs} /> : <span className="text-ink-3">Chưa có</span>}</td>}
                <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">
                  {s.last_live ? <time dateTime={s.last_live} title={formatDateTime(s.last_live)}>{timeAgo(s.last_live)}</time> : "Chưa có"}
                  <span className="text-ink-3 max-sm:block"><span className="max-sm:hidden"> · </span>{s.next_run && !s.blocked ? `đọc lại ${nextRun(s.next_run)}` : `mỗi ${s.interval_hours} giờ`}</span>
                </td>
                <td className="tabular py-2.5 pl-3 text-right text-ink-2">{s.published_30d}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
