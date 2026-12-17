"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";

import { CompetitionEditor } from "@/components/competition-editor";
import { ImagePanel, type ImageRecord } from "@/components/image-panel";
import { Dialog } from "@/components/overlay";
import { Badge, Button, EmptyState, Input, Panel, Select, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { formatDate, timeAgo } from "@/lib/format";
import type { CompetitionCard, CompetitionDetail } from "@/lib/types";
import { LoadFailed } from "@/components/load-failed";
import { useAction } from "./common";

const STATE_LABEL: Record<string, string> = { review: "Chờ duyệt", draft: "Nháp", published: "Đã đăng", disputed: "Tranh chấp", archived: "Lưu trữ" };
const RIGHTS_LABEL: Record<string, string> = { organizer_provided: "BTC cung cấp", permission_granted: "Đã được phép", source_preview: "Ảnh xem trước của nguồn", unreviewed: "Chưa xét quyền", rejected: "Không dùng" };

/** Presets the dashboard links to; each maps to API filters. */
const VIEWS: Record<string, { label: string; filters: Record<string, string> }> = {
  review: { label: "Chờ duyệt", filters: { state: "review" } },
  unchecked: { label: "Đăng tự động, chưa ai xem", filters: { state: "published", origin: "ingested", verification: "unverified" } },
  disputed: { label: "Tranh chấp", filters: { state: "disputed" } },
  posters: { label: "Ảnh chưa xét quyền", filters: { image_rights: "unreviewed" } },
  published: { label: "Đã đăng", filters: { state: "published" } },
  pinned: { label: "Đang ghim", filters: { pinned: "true" } },
  missing: { label: "Thiếu thông tin", filters: {} },
  all: { label: "Tất cả", filters: {} },
};

/** Facts a competition can be missing (backend competitions/completeness.py), for the "Thiếu thông tin" list. */
const FIELDS: Record<string, string> = {
  deadline: "Hạn đăng ký", registration: "Link đăng ký", eligibility: "Điều kiện tham gia", team_size: "Quy mô đội", mode: "Hình thức thi",
  organizer: "Ban tổ chức", fee: "Lệ phí", prize: "Giải thưởng", rounds: "Các vòng thi", categories: "Lĩnh vực", poster: "Poster",
};

export function Competitions({ canPin = false }: { canPin?: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const view = VIEWS[params.get("view") ?? ""] ? params.get("view")! : "review";
  const field = FIELDS[params.get("field") ?? ""] ? params.get("field")! : "deadline";
  const open = params.get("open");
  const [q, setQ] = useState("");
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  const { data, error, mutate } = useSWR<{ items: (CompetitionCard & { verification: string; image_rights: string | null; pinned_at: string | null })[] }>(
    `/api/admin/competitions?${new URLSearchParams({ ...VIEWS[view].filters, ...(view === "missing" ? { missing: field } : {}), ...(q ? { q } : {}) })}`,
  );
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select aria-label="Danh sách" className="h-9 w-auto text-sm" value={view} onChange={(e) => set({ view: e.target.value, field: null })}>
          {Object.entries(VIEWS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        {view === "missing" && (
          <Select aria-label="Thông tin còn thiếu" className="h-9 w-auto text-sm" value={field} onChange={(e) => set({ field: e.target.value })}>
            {Object.entries(FIELDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </Select>
        )}
        <Input aria-label="Tìm theo tên" placeholder="Tìm theo tên" className="h-9 max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && !data ? <LoadFailed error={error} retry={() => mutate()} /> : !data ? <Skeleton className="h-40" /> : data.items.length === 0 ? <EmptyState title="Không có cuộc thi nào trong danh sách này" /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
              <tr><th className="px-3 py-2 font-medium">Cuộc thi</th><th className="px-3 py-2 font-medium">Trạng thái</th><th className="px-3 py-2 font-medium">Hạn đăng ký</th><th className="px-3 py-2 font-medium">Ảnh</th><th className="px-3 py-2 font-medium">Kiểm tra nguồn</th><th className="px-3 py-2"><span className="sr-only">Thao tác</span></th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.items.map((c) => (
                <tr key={c.id} className="align-top">
                  <td className="max-w-md px-3 py-2"><p className="font-medium">{c.title}{c.pinned_at && <Badge className="ml-2 align-middle">Đang ghim</Badge>}</p><p className="text-[12px] text-ink-3">{c.data_origin === "ingested" ? "Thu thập tự động" : c.data_origin}{c.verification === "unverified" ? " · chưa đối chiếu" : ""}</p></td>
                  <td className="px-3 py-2 text-ink-2">{STATE_LABEL[c.publication_state] ?? c.publication_state}</td>
                  <td className="tabular px-3 py-2 text-ink-2">{c.deadline?.date ? formatDate(c.deadline.date) : "Chưa công bố"}</td>
                  <td className="px-3 py-2 text-ink-3">{c.image_rights ? RIGHTS_LABEL[c.image_rights] ?? c.image_rights : "Không có"}</td>
                  <td className="px-3 py-2 text-ink-3">{c.last_checked_at ? timeAgo(c.last_checked_at) : "Chưa"}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" onClick={() => set({ open: c.id })}>Mở</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <CompetitionModeration id={open} canPin={canPin} onClose={() => { set({ open: null }); mutate(); }} />}
    </div>
  );
}

export function CompetitionModeration({ id, canPin = false, onClose }: { id: string; canPin?: boolean; onClose: () => void }) {
  const act = useAction();
  const { data, error, mutate } = useSWR<CompetitionDetail & { pinned_at: string | null; image_record: ImageRecord | null; documents: { id: string; url: string; title: string | null; state: string; match_score: number | null; match_method: string | null }[] }>(`/api/admin/competitions/${id}`);
  const [split, setSplit] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const setState = (body: object, ok: string) => act(() => apiSend("POST", `/api/admin/competitions/${id}/state`, body), ok, () => mutate());
  const setPin = (pinned: boolean) =>
    act(() => apiSend("POST", `/api/admin/competitions/${id}/pin`, { pinned }), pinned ? "Đã ghim lên mục Cuộc thi nổi bật." : "Đã bỏ ghim.", () => mutate());
  const isPublic = data?.publication_state === "published" || data?.publication_state === "disputed";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={data?.title ?? "Cuộc thi"}>
      {error && !data ? <LoadFailed error={error} retry={() => mutate()} /> : !data ? <Skeleton className="h-60" /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Badge>{data.publication_state}</Badge><Badge>{data.verification}</Badge>
            {data.pinned_at && <Badge>{isPublic ? "Đang ghim" : "Đang ghim, ẩn vì không công khai"}</Badge>}
            <Link className="link text-sm" href={`/competitions/${data.slug}`} target="_blank">Xem trang công khai</Link>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setState({ publication_state: "published", verification: "source_verified" }, "Đã đăng và đánh dấu đã đối chiếu nguồn.")}>Đăng (đã đối chiếu nguồn)</Button>
            <Button size="sm" variant="secondary" onClick={() => setState({ publication_state: "review" }, "Đã chuyển về chờ duyệt.")}>Chờ duyệt</Button>
            <Button size="sm" variant="secondary" onClick={() => setState({ publication_state: "archived" }, "Đã lưu trữ.")}>Lưu trữ</Button>
            <Button size="sm" variant="danger" onClick={() => setState({ lifecycle_flag: "cancelled" }, "Đã đánh dấu hủy và thông báo người theo dõi.")}>Đánh dấu hủy</Button>
            <Button size="sm" variant="secondary" onClick={() => setState({ lifecycle_flag: "postponed" }, "Đã đánh dấu tạm hoãn.")}>Tạm hoãn</Button>
            {canPin && (data.pinned_at ? (
              <Button size="sm" variant="secondary" onClick={() => setPin(false)}>Bỏ ghim</Button>
            ) : (
              <Button size="sm" variant="secondary" disabled={!isPublic} title={isPublic ? undefined : "Chỉ ghim được cuộc thi đang công khai"} onClick={() => setPin(true)}>Ghim lên Khám phá</Button>
            ))}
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
