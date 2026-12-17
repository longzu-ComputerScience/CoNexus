"use client";

import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";

import { Badge, Button, EmptyState, Input, Select, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { FIELD_LABEL, formatFieldValue, timeAgo } from "@/lib/format";
import { RELIABILITY_LABEL } from "@/lib/sources";
import type { CompetitionDetail, ProvenanceEntry } from "@/lib/types";
import { LoadFailed } from "@/components/load-failed";
import { KIND, useAction } from "./common";

const PAGE = 20;
const PRIORITY = { high: "Ưu tiên cao", normal: "Thường", low: "Thấp" } as const;
type Priority = keyof typeof PRIORITY;

type ReviewItem = {
  id: string; kind: string; status: string; summary: string; created_at: string; priority: Priority;
  payload: { candidates?: { competition_id: string; title: string | null; score?: number; features?: Record<string, unknown> }[]; field?: string; current?: unknown; proposed?: unknown; url?: string; reason?: string; cues?: string[] };
  document: { id: string; url: string; title: string | null; classification: string; source: string | null; extraction: { fields?: Record<string, { value: unknown; evidence: string | null; confidence: number }> } } | null;
  competition: { id: string; slug: string; title: string } | null;
};

/** Filters live in the URL so a link to a filtered queue (from the dashboard, or shared) opens the same view. */
function useQueryState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  return [params, set] as const;
}

export function ReviewQueue() {
  const [params, set] = useQueryState();
  const kind = params.get("kind") ?? "";
  const priority = (params.get("priority") ?? "") as Priority | "";
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const query = new URLSearchParams({ limit: String(PAGE), offset: String((page - 1) * PAGE) });
  if (kind) query.set("kind", kind);
  if (priority) query.set("priority", priority);
  const { data, error, mutate } = useSWR<{ items: ReviewItem[]; counts: Partial<Record<Priority, number>>; total: number }>(`/api/admin/review?${query}`);
  const all = data ? Object.values(data.counts).reduce((a, b) => a + (b ?? 0), 0) : 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Mức ưu tiên" className="inline-flex rounded-md border border-line p-0.5 text-[13px]">
          {([["", "Tất cả", all], ...(["high", "normal", "low"] as const).map((p) => [p, PRIORITY[p], data?.counts[p] ?? 0])] as [string, string, number][]).map(([value, label, n]) => (
            <button
              key={value || "all"}
              type="button"
              aria-pressed={priority === value}
              onClick={() => set({ priority: value || null, page: null })}
              className={clsx("rounded-sm px-2.5 py-1", priority === value ? "bg-surface-2 font-medium text-ink" : "text-ink-2 hover:text-ink")}
            >
              {label} <span className="tabular text-ink-3">{data ? n : ""}</span>
            </button>
          ))}
        </div>
        <label htmlFor="rk" className="sr-only">Loại</label>
        <Select id="rk" className="h-8 w-auto text-[13px]" value={kind} onChange={(e) => set({ kind: e.target.value || null, page: null })}>
          <option value="">Mọi loại</option>
          {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <p className="text-[13px] text-ink-3">Mục ưu tiên cao nhất và chờ lâu nhất ở trên.</p>
      </div>
      {error && !data ? <LoadFailed error={error} retry={() => mutate()} /> : !data ? <Skeleton className="h-60" /> : data.items.length === 0 ? (
        <EmptyState title={priority || kind ? "Không có mục nào khớp bộ lọc" : "Hàng chờ trống"}>
          {priority || kind ? "Bỏ bộ lọc để xem các mục khác." : "Không còn mục nào cần quyết định."}
        </EmptyState>
      ) : (
        <>
          <ul className="space-y-3">{data.items.map((it) => <ReviewCard key={it.id} item={it} onDone={() => mutate()} />)}</ul>
          {pages > 1 && (
            <nav aria-label="Phân trang" className="mt-4 flex items-center justify-between text-[13px]">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => set({ page: page - 1 > 1 ? String(page - 1) : null })}>Trang trước</Button>
              <span className="tabular text-ink-3">Trang {page}/{pages} · {data.total} mục</span>
              <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Trang sau</Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

function ReviewCard({ item, onDone }: { item: ReviewItem; onDone: () => void }) {
  const act = useAction();
  const [note, setNote] = useState("");
  const resolve = (body: object, ok: string) =>
    act(() => apiSend("POST", `/api/admin/review/${item.id}/resolve`, { ...body, note: note.trim() || undefined }), ok, onDone);
  const fields = item.document?.extraction?.fields ?? {};
  return (
    <li className={clsx("rounded-lg border bg-surface p-4", item.priority === "high" ? "border-bad/40" : "border-line")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 text-[12px]">
            {item.priority === "high" && <Badge tone="bad">Ưu tiên cao</Badge>}
            <Badge>{KIND[item.kind] ?? item.kind}</Badge>
            <span className="text-ink-3">vào hàng chờ {timeAgo(item.created_at)}</span>
          </p>
          <p className="mt-1 font-medium">
            {item.kind === "field_conflict" && item.payload.field
              ? <>Các nguồn ghi khác nhau về {(FIELD_LABEL[item.payload.field] ?? item.payload.field).toLowerCase()}</>
              : item.summary}
          </p>
          <p className="text-[13px] text-ink-3">
            {item.document?.source ?? "Đóng góp"}
            {item.payload.url?.includes("#https://") && item.payload.url.startsWith("submission:") && <> · <a href={item.payload.url.slice(item.payload.url.indexOf("#") + 1)} target="_blank" rel="noopener noreferrer" className="link">mở bài đăng gốc <ArrowUpRight className="inline size-3" aria-hidden /></a></>}
            {item.payload.url && !item.payload.url.startsWith("submission:") && <> · <a href={item.payload.url} target="_blank" rel="noopener noreferrer" className="link">mở nguồn <ArrowUpRight className="inline size-3" aria-hidden /></a></>}
            {item.competition && <> · <Link className="link" href={`/admin/competitions?open=${item.competition.id}`}>{item.competition.title}</Link></>}
          </p>
        </div>
      </div>

      {item.kind === "field_conflict" && item.competition && <ConflictCompare item={item} onPick={resolve} />}

      {item.kind === "duplicate_candidate" && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-md border border-line px-3 py-2 text-[13px]">
            <p className="text-[12px] font-medium text-ink-3">Tài liệu mới</p>
            <p className="mt-0.5 font-medium">{item.document?.title ?? item.document?.url}</p>
            <ExtractedFields fields={fields} only={["title", "organizer_name", "registration_deadline", "event_starts_on"]} />
          </div>
          <div className="space-y-2">
            {!item.payload.candidates?.length && <p className="text-[13px] text-ink-3">Không còn cuộc thi nào để so sánh (có thể đã bị gộp hoặc xóa). Chọn “Là cuộc thi khác” hoặc bỏ qua.</p>}
            {(item.payload.candidates ?? []).map((c) => (
              <div key={c.competition_id} className="rounded-md border border-line px-3 py-2 text-[13px]">
                {/* A page linked from a competition's own record names that competition without a similarity score. */}
                <p className="text-[12px] font-medium text-ink-3">Cuộc thi đã có{c.score != null && ` · điểm giống ${c.score}`}</p>
                <p className="mt-0.5 font-medium">{c.title ?? c.competition_id}</p>
                {c.features && <p className="text-[12px] text-ink-3">{Object.entries(c.features).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>}
                <Button className="mt-2" size="sm" variant="secondary" onClick={() => resolve({ action: "attach", competition_id: c.competition_id }, "Đã gắn tài liệu vào cuộc thi.")}>Cùng cuộc thi này</Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {(item.kind === "low_confidence" || item.kind === "extraction_failed") && (
        <div className="mt-3 text-[13px]">
          {item.payload.cues && <p className="text-ink-3">Tín hiệu: {item.payload.cues.join(", ")}</p>}
          {Object.keys(fields).length > 0 && <ExtractedFields fields={fields} />}
        </div>
      )}

      {item.kind !== "field_conflict" && item.kind !== "duplicate_candidate" && item.kind !== "low_confidence" && item.kind !== "extraction_failed" && Object.keys(fields).length > 0 && (
        <ExtractedFields fields={fields} />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {item.kind === "duplicate_candidate" && <Button size="sm" variant="secondary" onClick={() => resolve({ action: "create_new" }, "Sẽ tạo cuộc thi mới.")}>Là cuộc thi khác</Button>}
        {(item.kind === "low_confidence" || item.kind === "extraction_failed") && (
          <>
            <Button size="sm" variant="secondary" onClick={() => resolve({ action: "approve_as_competition" }, "Đã xác nhận là cuộc thi; đang xử lý lại.")}>Đây là cuộc thi</Button>
            <Button size="sm" variant="ghost" onClick={() => resolve({ action: "dismiss" }, "Đã đánh dấu không phải cuộc thi.")}>Không phải cuộc thi</Button>
          </>
        )}
        {item.kind === "field_conflict" && <Button size="sm" variant="secondary" onClick={() => resolve({ action: "keep_current" }, "Đã giữ giá trị đang hiển thị.")}>Giữ giá trị đang hiển thị</Button>}
        {item.kind !== "low_confidence" && item.kind !== "extraction_failed" && <Button size="sm" variant="ghost" onClick={() => resolve({ action: "dismiss" }, "Đã bỏ qua.")}>Bỏ qua</Button>}
        <Input aria-label="Lý do quyết định (ghi vào nhật ký)" placeholder="Lý do (không bắt buộc, ghi vào nhật ký)" className="h-8 min-w-48 flex-1 text-[13px]" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </div>
    </li>
  );
}

function ExtractedFields({ fields, only }: { fields: Record<string, { value: unknown; evidence: string | null; confidence: number }>; only?: string[] }) {
  const rows = Object.entries(fields).filter(([k]) => !only || only.includes(k));
  if (!rows.length) return null;
  return (
    <table className="mt-2 w-full text-[13px]">
      <tbody className="divide-y divide-line">
        {rows.map(([k, f]) => (
          <tr key={k} className="align-top">
            <th scope="row" className="w-36 py-1.5 pr-2 text-left font-normal text-ink-3">{FIELD_LABEL[k] ?? k}</th>
            <td className="py-1.5 pr-2">{formatFieldValue(k, f.value)}</td>
            <td className="py-1.5 text-ink-3">{f.evidence && `“${f.evidence.slice(0, 160)}”`} <span className="tabular">({Math.round(f.confidence * 100)}%)</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const STATE_LABEL: Record<string, string> = { accepted: "Đang hiển thị", conflict: "Nguồn khác ghi", candidate: "Ứng viên" };

/** Every distinct value for the disputed field, side by side with the sources and quotes behind it, one click to choose. */
function ConflictCompare({ item, onPick }: { item: ReviewItem; onPick: (body: object, ok: string) => void }) {
  const { data, error, mutate } = useSWR<CompetitionDetail & { provenance: Record<string, ProvenanceEntry[]> }>(`/api/admin/competitions/${item.competition!.id}`);
  const field = item.payload.field!;
  if (!data) return error ? <LoadFailed error={error} retry={() => mutate()} /> : <Skeleton className="mt-3 h-24" />;
  const groups = new Map<string, ProvenanceEntry[]>();
  for (const e of data.provenance[field] ?? []) {
    if (e.state !== "conflict" && e.state !== "accepted" && e.state !== "candidate") continue;
    const key = JSON.stringify(e.value);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const options = [...groups.values()]
    .map((entries) => ({ entries, shown: entries.some((e) => e.state === "accepted") }))
    .sort((a, b) => Number(b.shown) - Number(a.shown) || b.entries.length - a.entries.length);
  return (
    <div className="mt-3">
      {options.length === 0 ? <p className="text-[13px] text-ink-3">Không còn giá trị nào đang mâu thuẫn; có thể bỏ qua mục này.</p> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {options.map(({ entries, shown }) => {
            const pick = entries.find((e) => e.state === "accepted") ?? entries[0];
            const quotes = [...new Map(entries.filter((e) => e.evidence).map((e) => [`${e.evidence}|${e.source?.url}`, e])).values()];
            return (
              <div key={pick.id} className={clsx("flex flex-col rounded-md border px-3 py-2 text-[13px]", shown ? "border-brand/50" : "border-line")}>
                <p className="text-[12px] text-ink-3">{shown ? STATE_LABEL.accepted : STATE_LABEL[pick.state] ?? pick.state} · {entries.length} lần ghi nhận{pick.reliability ? ` · ${RELIABILITY_LABEL[pick.reliability] ?? pick.reliability}` : ""}</p>
                <p className="mt-0.5 text-[15px] font-semibold">{formatFieldValue(field, pick.value)}</p>
                {quotes.slice(0, 3).map((e) => (
                  <div key={e.id} className="mt-1.5">
                    <blockquote className="border-l-2 border-line pl-2 text-ink-2">“{e.evidence!.slice(0, 240)}”</blockquote>
                    {e.source?.url && <a className="block truncate text-[12px] text-brand-ink hover:underline" href={e.source.url} target="_blank" rel="noopener noreferrer">{e.source.title ?? e.source.url}</a>}
                  </div>
                ))}
                <div className="mt-auto pt-2">
                  {shown ? <p className="text-[12px] text-ink-3">Đang hiển thị cho sinh viên</p> : (
                    <Button size="sm" variant="secondary" onClick={() => onPick({ action: "accept_value", field_value_id: pick.id }, "Đã chọn giá trị.")}>Dùng giá trị này</Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
