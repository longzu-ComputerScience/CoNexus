"use client";

import clsx from "clsx";
import { BellRing, RefreshCw, ScanText, UserRound } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import useSWR from "swr";

import { LoadFailed } from "@/components/load-failed";
import { Skeleton } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { FIELD_LABEL, formatDateTime, timeAgo } from "@/lib/format";

type Outcome = "published" | "held" | "updated" | "unchanged" | "not_competition" | "check" | "failed" | "waiting";
type Item = { outcome: Outcome; title: string; competition_id: string | null; state: string | null; source?: string; fields?: string[] };
type Sync = {
  type: "sync"; at: string; started_at: string; new_urls: number; errors: number; traced: boolean;
  sources: { key: string; name: string; new_urls: number; error: string | null; traced: boolean }[];
  /** null: what the pages led to can no longer be traced. Never a guess, never a zero. */
  counts: Record<Outcome, number> | null; items: Item[];
};
type Reread = { type: "reread"; at: string; started_at: string; pages: number; items: Item[] };
type Staff = { type: "staff"; at: string; actions: Record<string, number>; by: string; competition_id: string | null; title: string | null };
type Change = { type: "change"; at: string; kinds: string[]; competition_id: string; title: string };
type Event = Sync | Reread | Staff | Change;

// In the order an operator asks: what students see now, what waits for a person, then the rest.
const OUTCOME: Record<Outcome, { label: string; bar: string; chip: string }> = {
  published: { label: "cuộc thi mới đã đăng", bar: "bg-brand", chip: "bg-brand-soft text-brand-ink" },
  held: { label: "cuộc thi mới chờ duyệt", bar: "bg-accent", chip: "bg-accent-soft text-accent-ink" },
  updated: { label: "trang có thông tin đổi", bar: "bg-[var(--ev-4)]", chip: "bg-surface-2 text-ink-2" },
  check: { label: "trang cần người xem", bar: "bg-accent/55", chip: "bg-accent-soft text-accent-ink" },
  failed: { label: "trang lỗi", bar: "bg-bad", chip: "bg-bad-soft text-bad" },
  waiting: { label: "đang chờ xử lý", bar: "bg-line-strong", chip: "bg-surface-2 text-ink-2" },
  unchanged: { label: "không có gì đổi", bar: "bg-surface-3", chip: "bg-surface-2 text-ink-3" },
  not_competition: { label: "không phải cuộc thi", bar: "bg-surface-3", chip: "bg-surface-2 text-ink-3" },
};
const ORDER = Object.keys(OUTCOME) as Outcome[];
const ITEM: Partial<Record<Outcome, string>> = { published: "Mới, đã đăng", held: "Mới, chờ duyệt", updated: "Đã cập nhật", check: "Cần xem", failed: "Lỗi" };

const ACTION: Record<string, string> = {
  "competition.state_changed": "đổi trạng thái đăng", "competition.edited": "sửa thông tin", "competition.pinned": "ghim lên trang chủ",
  "competition.unpinned": "bỏ ghim", "competition.merged": "gộp trang trùng", "competition.split": "tách trang", "job.retried": "cho chạy lại tác vụ",
  "source.sync_requested": "yêu cầu đọc nguồn", "source.updated": "sửa cấu hình nguồn", "review.accept": "chấp nhận mục chờ duyệt",
  "review.reject": "từ chối mục chờ duyệt", "review.dismiss": "bỏ qua mục chờ duyệt",
};
const action = (a: string) => ACTION[a] ?? (a.startsWith("review.") ? "xử lý mục chờ duyệt" : a.startsWith("report.") ? "xử lý báo cáo" : a.startsWith("claim.") ? "xét yêu cầu quản lý trang" : a);
const CHANGE: Record<string, string> = {
  deadline_extended: "Gia hạn đăng ký", deadline_moved_earlier: "Hạn đăng ký sớm hơn", venue_changed: "Đổi địa điểm", mode_changed: "Đổi hình thức thi",
  team_size_changed: "Đổi quy mô đội", rules_changed: "Cập nhật thể lệ", cancelled: "Cuộc thi bị hủy", postponed: "Cuộc thi tạm hoãn", field_updated: "Cập nhật thông tin",
};

const FILTERS = [["all", "Tất cả"], ["sync", "Đọc nguồn"], ["change", "Cuộc thi đổi"], ["staff", "Quản trị"]] as const;
type Filter = (typeof FILTERS)[number][0];
const SHOWN = 8;

/** What happened lately and to which competitions, latest first. Each line opens the record it names. */
export function ActivityFeed() {
  const { data, error, mutate } = useSWR<{ events: Event[] }>("/api/admin/activity", { refreshInterval: 60_000 });
  const [filter, setFilter] = useState<Filter>("all");
  const [all, setAll] = useState(false);
  if (error && !data) {
    // An API from before this feed existed: say so instead of an error nobody can act on.
    if (error instanceof ApiError && error.status === 404) return <p className="px-5 pb-5 text-[14px] text-ink-2">Khởi động lại API để xem hoạt động gần đây.</p>;
    return <LoadFailed className="mx-5 mb-5" error={error} retry={() => mutate()} />;
  }
  if (!data) return <div className="space-y-3 px-5 pb-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>;
  const kept = data.events.filter((e) => filter === "all" || e.type === filter || (filter === "change" && e.type === "reread"));
  const shown = all ? kept : kept.slice(0, SHOWN);
  return (
    <>
      <div role="group" aria-label="Lọc hoạt động" className="flex flex-wrap gap-1 px-5 pb-3">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setAll(false); }}
            className={clsx("h-8 rounded-full px-3 text-[13px] transition-colors", filter === k ? "bg-brand-soft font-medium text-brand-ink" : "text-ink-2 hover:bg-surface-2")}>{label}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="border-t border-line px-5 py-6 text-[14px] text-ink-2">Chưa có hoạt động nào trong 14 ngày qua.</p>}
      <ol className="border-t border-line">
        {shown.map((e, i) => (
          <li key={`${e.type}${e.at}${i}`} className="relative flex gap-3.5 px-5 py-4 not-last:before:absolute not-last:before:bottom-0 not-last:before:left-[35px] not-last:before:top-12 not-last:before:w-px not-last:before:bg-line">
            {e.type === "sync" ? <SyncEvent e={e} /> : e.type === "reread" ? <RereadEvent e={e} /> : e.type === "staff" ? <StaffEvent e={e} /> : <ChangeEvent e={e} />}
          </li>
        ))}
      </ol>
      {kept.length > SHOWN && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="w-full border-t border-line px-5 py-3 text-left text-[13px] font-medium text-brand-ink hover:bg-surface-2">
          {all ? "Thu gọn" : `Xem thêm ${kept.length - SHOWN} hoạt động`}
        </button>
      )}
    </>
  );
}

function Entry({ Icon, tone, title, at, children }: { Icon: typeof RefreshCw; tone?: "bad"; title: ReactNode; at: string; children?: ReactNode }) {
  return (
    <>
      <span aria-hidden className={clsx("relative z-10 grid size-8 shrink-0 place-items-center rounded-full", tone === "bad" ? "bg-bad-soft text-bad" : "bg-surface-2 text-ink-2")}><Icon className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="min-w-0 text-[14px] font-medium text-ink [overflow-wrap:anywhere]">{title}</p>
          <time dateTime={at} title={formatDateTime(at)} className="shrink-0 text-[12.5px] text-ink-3">{timeAgo(at)}</time>
        </div>
        {children}
      </div>
    </>
  );
}

const Name = ({ id, children }: { id: string | null; children: ReactNode }) =>
  id ? <Link href={`/admin/competitions?open=${id}`} className="hover:underline underline-offset-4">{children}</Link> : <>{children}</>;

/** Pages are not competitions: the line says how many pages were new, the bar what they turned out to be. */
function SyncEvent({ e }: { e: Sync }) {
  const n = e.sources.length;
  const name = n === 1 ? e.sources[0].name : `${n} nguồn`;
  const failed = e.sources.filter((s) => s.error);
  const counts = e.counts && ORDER.filter((o) => e.counts![o] > 0);
  const total = counts ? counts.reduce((t, o) => t + e.counts![o], 0) : 0;
  return (
    <Entry Icon={RefreshCw} tone={failed.length === n ? "bad" : undefined} at={e.at}
      title={<>Đọc {name}: {e.new_urls ? `${e.new_urls} trang mới` : "không có trang mới"}{total > e.new_urls && `, xem lại ${total - e.new_urls} trang cũ`}</>}>
      {failed.length > 0 && <p className="mt-0.5 text-[13px] text-bad">Không đọc được {failed.map((s) => s.name).join(", ")}</p>}
      {!e.counts && <p className="mt-1 text-[13px] text-ink-3">Số cuộc thi từ các trang này: chưa xác định</p>}
      {counts && total > 0 && (
        <>
          <div aria-hidden className="mt-2.5 flex h-2 gap-[2px] overflow-hidden rounded-full">
            {counts.map((o) => <span key={o} className={clsx("h-full min-w-1", OUTCOME[o].bar)} style={{ flexGrow: e.counts![o] }} />)}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-2">
            {counts.map((o) => (
              <li key={o} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={clsx("size-2 rounded-full", OUTCOME[o].bar)} />
                <span><b className="tabular font-semibold text-ink">{e.counts![o]}</b> {OUTCOME[o].label}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Items items={e.items} />
    </Entry>
  );
}

function RereadEvent({ e }: { e: Reread }) {
  return (
    <Entry Icon={ScanText} at={e.at} title={e.items.length ? `Bổ sung thông tin cho ${e.items.length} cuộc thi` : `Đọc lại ${e.pages} trang, không có gì đổi`}>
      {e.items.length > 0 && <p className="mt-0.5 text-[13px] text-ink-3">Sau khi đọc lại {e.pages} trang bằng quy tắc mới</p>}
      <Items items={e.items} />
    </Entry>
  );
}

const FEW = 4;
function Items({ items }: { items: Item[] }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  return (
    <>
      <ul className="mt-2.5 space-y-1.5 text-[13px]">
        {(all ? items : items.slice(0, FEW)).map((i, n) => (
          <li key={`${i.competition_id ?? i.title}${n}`} className="flex items-baseline gap-2">
            {i.fields ? null : <span className={clsx("shrink-0 rounded-sm px-1.5 text-[12px] leading-5", OUTCOME[i.outcome].chip)}>{ITEM[i.outcome] ?? OUTCOME[i.outcome].label}</span>}
            <span className="min-w-0 text-ink [overflow-wrap:anywhere]">
              <Name id={i.competition_id}>{i.title}</Name>
              {i.fields && <span className="text-ink-3"> · {[...new Set(i.fields.filter((f) => f !== "disciplines").map((f) => (f === "rounds" ? "các vòng thi" : (FIELD_LABEL[f] ?? f).toLowerCase())))].join(", ")}</span>}
              {!i.fields && i.state === "review" && i.outcome === "updated" && <span className="text-ink-3"> · đang chờ duyệt</span>}
            </span>
          </li>
        ))}
      </ul>
      {items.length > FEW && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="mt-1.5 text-[13px] font-medium text-brand-ink hover:underline underline-offset-4">
          {all ? "Thu gọn" : `và ${items.length - FEW} mục khác`}
        </button>
      )}
    </>
  );
}

function StaffEvent({ e }: { e: Staff }) {
  const did = [...new Set(Object.entries(e.actions).map(([a, n]) => (n > 1 ? `${action(a)} (${n} lần)` : action(a))))].join(", ");
  return <Entry Icon={UserRound} at={e.at} title={<>{e.by || "Quản trị viên"} {did}{e.title && <>: <Name id={e.competition_id}>{e.title}</Name></>}</>} />;
}

function ChangeEvent({ e }: { e: Change }) {
  return (
    <Entry Icon={BellRing} at={e.at} title={<Name id={e.competition_id}>{e.title}</Name>}>
      <p className="mt-0.5 text-[13px] text-ink-2">{e.kinds.map((k) => CHANGE[k] ?? "Cập nhật thông tin").join(", ")}</p>
    </Entry>
  );
}
