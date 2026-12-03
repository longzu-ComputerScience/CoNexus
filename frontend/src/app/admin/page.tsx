"use client";

import { ArrowUpRight, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

import { CompetitionEditor } from "@/components/competition-editor";
import { ImagePanel, type ImageRecord } from "@/components/image-panel";
import { Dialog, Tabs, TabPanel } from "@/components/overlay";
import { RequireLogin } from "@/components/require-login";
import { useToast } from "@/components/toast";
import { Badge, Button, EmptyState, Input, Panel, Select, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { FIELD_LABEL, formatDateTime, formatFieldValue, timeAgo } from "@/lib/format";
import type { CompetitionCard, CompetitionDetail, Me, ProvenanceEntry } from "@/lib/types";

const KIND: Record<string, string> = {
  duplicate_candidate: "Có thể trùng", field_conflict: "Mâu thuẫn thông tin", low_confidence: "Cần xác nhận là cuộc thi",
  submission: "Đóng góp", organizer_claim: "Yêu cầu BTC", report: "Báo cáo", extraction_failed: "Lỗi trích xuất",
};

function useAction() {
  const toast = useToast();
  return async (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    try {
      await fn();
      toast("good", ok);
      after?.();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  };
}

function Admin({ me }: { me: Me }) {
  const [tab, setTab] = useState("review");
  const { data: ov } = useSWR<{ competitions: Record<string, number>; review: Record<string, number>; jobs: Record<string, number>; reports_open: number; claims_pending: number; users: number }>("/api/admin/overview", { refreshInterval: 15000 });
  const reviewCount = ov ? Object.values(ov.review).reduce((a, b) => a + b, 0) : undefined;
  const isAdmin = me.role === "admin";
  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Quản trị</h1>
      {ov && (
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Đã đăng", ov.competitions.published ?? 0], ["Chờ duyệt", (ov.competitions.review ?? 0) + (ov.competitions.draft ?? 0)],
            ["Đang tranh chấp", ov.competitions.disputed ?? 0], ["Tác vụ lỗi", (ov.jobs.failed ?? 0) + (ov.jobs.dead ?? 0)],
            ["Báo cáo mở", ov.reports_open], ["Người dùng", ov.users],
          ].map(([l, v]) => (
            <div key={l as string} className="rounded-md border border-line bg-surface px-3 py-2"><dt className="text-[12px] text-ink-3">{l}</dt><dd className="tabular text-[20px] font-semibold">{v}</dd></div>
          ))}
        </dl>
      )}
      <Tabs className="mt-6" value={tab} onValueChange={setTab} items={[
        { value: "review", label: "Hàng chờ", count: reviewCount },
        { value: "competitions", label: "Cuộc thi" },
        { value: "sources", label: "Nguồn" },
        { value: "jobs", label: "Tác vụ" },
        { value: "claims", label: "Yêu cầu BTC", count: ov?.claims_pending || undefined },
        { value: "reports", label: "Báo cáo", count: ov?.reports_open || undefined },
        ...(isAdmin ? [{ value: "users", label: "Người dùng" }, { value: "audit", label: "Nhật ký" }] : []),
      ]}>
        <TabPanel value="review">{tab === "review" && <ReviewQueue />}</TabPanel>
        <TabPanel value="competitions">{tab === "competitions" && <Competitions />}</TabPanel>
        <TabPanel value="sources">{tab === "sources" && <Sources canEdit={isAdmin} />}</TabPanel>
        <TabPanel value="jobs">{tab === "jobs" && <Jobs />}</TabPanel>
        <TabPanel value="claims">{tab === "claims" && <Claims />}</TabPanel>
        <TabPanel value="reports">{tab === "reports" && <Reports />}</TabPanel>
        <TabPanel value="users">{tab === "users" && <Users />}</TabPanel>
        <TabPanel value="audit">{tab === "audit" && <Audit />}</TabPanel>
      </Tabs>
    </div>
  );
}

type ReviewItem = {
  id: string; kind: string; status: string; summary: string; created_at: string;
  payload: { candidates?: { competition_id: string; title: string; score: number; features: Record<string, unknown> }[]; field?: string; current?: unknown; proposed?: unknown; url?: string; reason?: string; cues?: string[] };
  document: { id: string; url: string; title: string | null; classification: string; source: string | null; extraction: { fields?: Record<string, { value: unknown; evidence: string | null; confidence: number }> } } | null;
  competition: { id: string; slug: string; title: string } | null;
};

function ReviewQueue() {
  const [kind, setKind] = useState("");
  const { data, mutate } = useSWR<{ items: ReviewItem[] }>(`/api/admin/review${kind ? `?kind=${kind}` : ""}`);
  if (!data) return <Skeleton className="h-60" />;
  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <label htmlFor="rk" className="text-sm text-ink-3">Loại</label>
        <Select id="rk" className="h-9 w-auto text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Tất cả</option>
          {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </div>
      {data.items.length === 0 ? <EmptyState title="Hàng chờ trống" /> : (
        <ul className="space-y-3">{data.items.map((it) => <ReviewCard key={it.id} item={it} onDone={() => mutate()} />)}</ul>
      )}
    </div>
  );
}

function ReviewCard({ item, onDone }: { item: ReviewItem; onDone: () => void }) {
  const act = useAction();
  const resolve = (body: object, ok: string) => act(() => apiSend("POST", `/api/admin/review/${item.id}/resolve`, body), ok, onDone);
  const fields = item.document?.extraction?.fields ?? {};
  return (
    <li className="rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Badge tone="accent">{KIND[item.kind] ?? item.kind}</Badge>
          <p className="mt-1 font-medium">{item.summary}</p>
          <p className="text-[13px] text-ink-3">
            {item.document?.source ?? "Đóng góp"} · {timeAgo(item.created_at)}
            {item.payload.url && !item.payload.url.startsWith("submission:") && <> · <a href={item.payload.url} target="_blank" rel="noopener noreferrer" className="link">mở nguồn <ArrowUpRight className="inline size-3" /></a></>}
            {item.competition && <> · <Link className="link" href={`/competitions/${item.competition.slug}`}>{item.competition.title}</Link></>}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => resolve({ action: "dismiss" }, "Đã bỏ qua.")}>Bỏ qua</Button>
      </div>

      {item.kind === "field_conflict" && item.competition && <ConflictPicker item={item} onDone={onDone} />}

      {Object.keys(fields).length > 0 && item.kind !== "field_conflict" && (
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] text-ink-2">Thông tin trích xuất ({Object.keys(fields).length} trường)</summary>
          <table className="mt-2 w-full text-[13px]">
            <tbody className="divide-y divide-line">
              {Object.entries(fields).map(([k, f]) => (
                <tr key={k} className="align-top">
                  <td className="w-36 py-1.5 pr-2 text-ink-3">{FIELD_LABEL[k] ?? k}</td>
                  <td className="py-1.5 pr-2">{formatFieldValue(k, f.value)}</td>
                  <td className="py-1.5 text-ink-3">{f.evidence && `“${f.evidence.slice(0, 160)}”`} <span className="tabular">({Math.round(f.confidence * 100)}%)</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {item.kind === "duplicate_candidate" && (
        <div className="mt-3 space-y-2">
          {(item.payload.candidates ?? []).map((c) => (
            <div key={c.competition_id} className="flex flex-col gap-2 rounded-md border border-line px-3 py-2 text-sm sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{c.title}</p>
                <p className="text-[12px] text-ink-3">Điểm {c.score} · {Object.entries(c.features).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => resolve({ action: "attach", competition_id: c.competition_id }, "Đã gắn tài liệu vào cuộc thi.")}>Cùng cuộc thi</Button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => resolve({ action: "create_new" }, "Sẽ tạo cuộc thi mới.")}>Là cuộc thi khác</Button>
        </div>
      )}
      {(item.kind === "low_confidence" || item.kind === "extraction_failed") && (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.payload.cues && <p className="w-full text-[12px] text-ink-3">Tín hiệu: {item.payload.cues.join(", ")}</p>}
          <Button size="sm" variant="secondary" onClick={() => resolve({ action: "approve_as_competition" }, "Đã xác nhận là cuộc thi; đang xử lý lại.")}>Đây là cuộc thi</Button>
          <Button size="sm" variant="ghost" onClick={() => resolve({ action: "dismiss" }, "Đã đánh dấu không phải cuộc thi.")}>Không phải cuộc thi</Button>
        </div>
      )}
    </li>
  );
}

function ConflictPicker({ item, onDone }: { item: ReviewItem; onDone: () => void }) {
  const act = useAction();
  const { data } = useSWR<CompetitionDetail & { provenance: Record<string, ProvenanceEntry[]> }>(`/api/admin/competitions/${item.competition!.id}`);
  const field = item.payload.field!;
  const entries = (data?.provenance[field] ?? []).filter((e) => e.state === "conflict" || e.state === "accepted" || e.state === "candidate");
  return (
    <div className="mt-3 space-y-2">
      <p className="text-[13px] text-ink-3">Trường: <strong className="text-ink">{FIELD_LABEL[field] ?? field}</strong></p>
      {entries.map((e) => (
        <div key={e.id} className="flex flex-col gap-2 rounded-md border border-line px-3 py-2 text-sm sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{formatFieldValue(field, e.value)} <span className="text-[12px] font-normal text-ink-3">· {e.state} · {e.reliability ?? e.origin}</span></p>
            {e.evidence && <p className="text-[12px] text-ink-3">“{e.evidence.slice(0, 200)}”</p>}
            {e.source?.url && <a className="text-[12px] text-brand-ink hover:underline" href={e.source.url} target="_blank" rel="noopener noreferrer">{e.source.title ?? e.source.url}</a>}
          </div>
          <Button size="sm" variant="secondary" onClick={() => act(() => apiSend("POST", `/api/admin/review/${item.id}/resolve`, { action: "accept_value", field_value_id: e.id }), "Đã chọn giá trị.", onDone)}>Dùng giá trị này</Button>
        </div>
      ))}
    </div>
  );
}

function Competitions() {
  const [state, setState] = useState("review");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { data, mutate } = useSWR<{ items: CompetitionCard[] }>(`/api/admin/competitions?${new URLSearchParams({ ...(state ? { state } : {}), ...(q ? { q } : {}) })}`);
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select aria-label="Trạng thái" className="h-9 w-auto text-sm" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">Tất cả</option><option value="review">Chờ duyệt</option><option value="draft">Nháp</option><option value="published">Đã đăng</option><option value="disputed">Tranh chấp</option><option value="archived">Lưu trữ</option>
        </Select>
        <Input aria-label="Tìm theo tên" placeholder="Tìm theo tên" className="h-9 max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!data ? <Skeleton className="h-40" /> : data.items.length === 0 ? <EmptyState title="Không có cuộc thi" /> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {data.items.map((c) => (
            <li key={c.id} className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate font-medium">{c.title}</p>
                <p className="text-[12px] text-ink-3">{c.publication_state} · {c.data_origin} · {c.deadline?.date ?? "chưa rõ hạn"}{c.last_checked_at ? ` · kiểm tra ${timeAgo(c.last_checked_at)}` : ""}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setOpen(c.id)}>Mở</Button>
            </li>
          ))}
        </ul>
      )}
      {open && <CompetitionModeration id={open} onClose={() => { setOpen(null); mutate(); }} />}
    </div>
  );
}

function CompetitionModeration({ id, onClose }: { id: string; onClose: () => void }) {
  const act = useAction();
  const { data, mutate } = useSWR<CompetitionDetail & { image_record: ImageRecord | null; documents: { id: string; url: string; title: string | null; state: string; match_score: number | null; match_method: string | null }[] }>(`/api/admin/competitions/${id}`);
  const [split, setSplit] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const setState = (body: object, ok: string) => act(() => apiSend("POST", `/api/admin/competitions/${id}/state`, body), ok, () => mutate());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={data?.title ?? "Cuộc thi"}>
      {!data ? <Skeleton className="h-60" /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Badge>{data.publication_state}</Badge><Badge>{data.verification}</Badge>
            <Link className="link text-sm" href={`/competitions/${data.slug}`} target="_blank">Xem trang công khai</Link>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setState({ publication_state: "published", verification: "source_verified" }, "Đã đăng và đánh dấu đã đối chiếu nguồn.")}>Đăng (đã đối chiếu nguồn)</Button>
            <Button size="sm" variant="secondary" onClick={() => setState({ publication_state: "review" }, "Đã chuyển về chờ duyệt.")}>Chờ duyệt</Button>
            <Button size="sm" variant="secondary" onClick={() => setState({ publication_state: "archived" }, "Đã lưu trữ.")}>Lưu trữ</Button>
            <Button size="sm" variant="danger" onClick={() => setState({ lifecycle_flag: "cancelled" }, "Đã đánh dấu hủy và thông báo người theo dõi.")}>Đánh dấu hủy</Button>
            <Button size="sm" variant="secondary" onClick={() => setState({ lifecycle_flag: "postponed" }, "Đã đánh dấu tạm hoãn.")}>Tạm hoãn</Button>
          </div>
          <Panel className="p-4">
            <ImagePanel key={data.image_record?.url ?? "none"} record={data.image_record} endpoint={`/api/admin/competitions/${id}`} mode="moderator" onSaved={() => mutate()} />
          </Panel>
          <Panel className="p-4">
            <CompetitionEditor competition={data} onSubmit={async (patch) => act(() => apiSend("PATCH", `/api/admin/competitions/${id}`, patch), "Đã lưu (nguồn: người kiểm duyệt).", () => mutate())} />
          </Panel>
          <section>
            <h3 className="text-sm font-semibold">Tài liệu nguồn ({data.documents.length})</h3>
            <ul className="mt-2 space-y-1.5 text-[13px]">
              {data.documents.map((d) => (
                <li key={d.id} className="flex items-start gap-2">
                  <input type="checkbox" aria-label={`Tách ${d.title ?? d.url}`} className="mt-1" checked={split.includes(d.id)} onChange={(e) => setSplit(e.target.checked ? [...split, d.id] : split.filter((x) => x !== d.id))} />
                  <span className="min-w-0"><a href={d.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{d.title ?? d.url}</a><span className="block text-ink-3">{d.match_method} · {d.match_score ?? "—"}</span></span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={!split.length} onClick={() => act(() => apiSend("POST", `/api/admin/competitions/${id}/split`, { document_ids: split }), "Đang tách thành cuộc thi riêng.", () => { setSplit([]); mutate(); })}>Tách tài liệu đã chọn</Button>
              <Input aria-label="ID cuộc thi đích để gộp" placeholder="ID cuộc thi đích để gộp vào" className="h-8 max-w-xs text-[13px]" value={target} onChange={(e) => setTarget(e.target.value.trim())} />
              <Button size="sm" variant="secondary" disabled={!/^[0-9a-f-]{36}$/.test(target)} onClick={() => confirm("Gộp cuộc thi này vào cuộc thi đích? Thao tác không hoàn tác.") && act(() => apiSend("POST", `/api/admin/competitions/${id}/merge`, { target_id: target }), "Đã gộp.", onClose)}>Gộp</Button>
            </div>
          </section>
        </div>
      )}
    </Dialog>
  );
}

type Source = { id: string; key: string; name: string; homepage: string; access_method: string; reliability: string; permission: string; permission_note: string | null; status: string; crawl_delay_s: number; update_interval_hours: number; last_run_at: string | null; last_success_at: string | null; last_error: string | null; consecutive_failures: number; total_documents: number; linked_competitions: number };

function Sources({ canEdit }: { canEdit: boolean }) {
  const act = useAction();
  const { data, mutate } = useSWR<{ sources: Source[] }>("/api/admin/sources");
  if (!data) return <Skeleton className="h-60" />;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-[13px]">
        <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
          <tr><th className="px-3 py-2 font-medium">Nguồn</th><th className="px-3 py-2 font-medium">Cách lấy</th><th className="px-3 py-2 font-medium">Quyền</th><th className="px-3 py-2 font-medium">Lần chạy</th><th className="px-3 py-2 font-medium">Tài liệu / cuộc thi</th><th className="px-3 py-2" /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {data.sources.map((s) => (
            <tr key={s.id} className="align-top">
              <td className="px-3 py-2"><a className="font-medium hover:underline" href={s.homepage} target="_blank" rel="noopener noreferrer">{s.name}</a><span className="block text-ink-3">{s.reliability} · {s.status}</span></td>
              <td className="px-3 py-2 text-ink-2">{s.access_method}<span className="block text-ink-3">{s.crawl_delay_s}s · mỗi {s.update_interval_hours}h</span></td>
              <td className="max-w-xs px-3 py-2 text-ink-3">{s.permission}</td>
              <td className="px-3 py-2 text-ink-3">{s.last_success_at ? timeAgo(s.last_success_at) : "—"}{s.last_error && <span className="block text-bad">{s.last_error.slice(0, 80)}</span>}{s.consecutive_failures > 0 && <span className="block">{s.consecutive_failures} lần lỗi liên tiếp</span>}</td>
              <td className="tabular px-3 py-2 text-ink-2">{s.total_documents} / {s.linked_competitions}</td>
              <td className="px-3 py-2">
                <div className="flex gap-1.5">
                  {s.access_method !== "manual" && s.status === "active" && <Button size="sm" variant="secondary" onClick={() => act(() => apiSend("POST", `/api/admin/sources/${s.id}/sync`), "Đã xếp hàng đồng bộ.")}><RefreshCw className="size-3.5" /></Button>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => act(() => apiSend("PATCH", `/api/admin/sources/${s.id}`, { status: s.status === "active" ? "paused" : "active" }), "Đã cập nhật nguồn.", () => mutate())}>{s.status === "active" ? "Tạm dừng" : "Bật"}</Button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Job = { id: string; kind: string; status: string; attempts: number; max_attempts: number; payload: Record<string, unknown>; last_error: string; result: Record<string, unknown>; created_at: string; finished_at: string | null };

function Jobs() {
  const act = useAction();
  const [status, setStatus] = useState("");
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
                <p><span className="font-medium">{j.kind}</span> <Badge tone={j.status === "succeeded" ? "good" : j.status === "failed" || j.status === "dead" ? "bad" : "neutral"}>{j.status}</Badge> <span className="text-ink-3">· {j.attempts}/{j.max_attempts} lượt · {formatDateTime(j.created_at)}</span></p>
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

function Claims() {
  const act = useAction();
  const { data, mutate } = useSWR<{ claims: { id: string; organization_name: string; position: string | null; work_email: string | null; evidence: string; created_at: string; competition: CompetitionCard; user: { display_name: string; handle: string } }[] }>("/api/admin/claims");
  if (!data) return <Skeleton className="h-40" />;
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

function Reports() {
  const act = useAction();
  const { data, mutate } = useSWR<{ reports: { id: string; target_type: string; target_id: string; target: Record<string, string> | null; reason: string; details: string | null; created_at: string; reporter: string | null }[] }>("/api/admin/reports");
  if (!data) return <Skeleton className="h-40" />;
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

function Users() {
  const act = useAction();
  const [q, setQ] = useState("");
  const { data, mutate } = useSWR<{ users: { id: string; email: string; role: string; status: string; display_name: string; handle: string; created_at: string; email_verified: boolean }[] }>(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  return (
    <div>
      <Input aria-label="Tìm người dùng" placeholder="Tìm theo email hoặc tên" className="mb-3 h-9 max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} />
      {!data ? <Skeleton className="h-40" /> : (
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

function Audit() {
  const { data } = useSWR<{ events: { id: string; action: string; target_type: string; target_id: string | null; data: Record<string, unknown>; created_at: string }[] }>("/api/admin/audit");
  if (!data) return <Skeleton className="h-40" />;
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

export default function Page() {
  return <RequireLogin role="moderator">{(me) => <Admin me={me} />}</RequireLogin>;
}
