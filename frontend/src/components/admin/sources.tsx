"use client";

import { RefreshCw } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Dialog } from "@/components/overlay";

import { Button, Field, Skeleton, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { useAction } from "./common";

type Source = { id: string; key: string; name: string; homepage: string; access_method: string; reliability: string; permission: string; permission_note: string | null; image_policy: string; image_policy_note: string | null; status: string; crawl_delay_s: number; update_interval_hours: number; last_run_at: string | null; last_success_at: string | null; last_error: string | null; consecutive_failures: number; total_documents: number; linked_competitions: number };

export function Sources({ canEdit }: { canEdit: boolean }) {
  const act = useAction();
  const { data, mutate } = useSWR<{ sources: Source[] }>("/api/admin/sources");
  const [policyFor, setPolicyFor] = useState<Source | null>(null);
  if (!data) return <Skeleton className="h-60" />;
  return (
    <>
    {policyFor && <ImagePolicyDialog source={policyFor} onClose={() => { setPolicyFor(null); mutate(); }} />}
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-[13px]">
        <thead className="border-b border-line bg-surface-2 text-[12px] text-ink-3">
          <tr><th className="px-3 py-2 font-medium">Nguồn</th><th className="px-3 py-2 font-medium">Cách lấy</th><th className="px-3 py-2 font-medium">Quyền</th><th className="px-3 py-2 font-medium">Ảnh bìa</th><th className="px-3 py-2 font-medium">Lần chạy</th><th className="px-3 py-2 font-medium">Tài liệu / cuộc thi</th><th className="px-3 py-2" /></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {data.sources.map((s) => (
            <tr key={s.id} className="align-top">
              <td className="px-3 py-2"><a className="font-medium hover:underline" href={s.homepage} target="_blank" rel="noopener noreferrer">{s.name}</a><span className="block text-ink-3">{s.reliability} · {s.status}</span></td>
              <td className="px-3 py-2 text-ink-2">{s.access_method}<span className="block text-ink-3">{s.crawl_delay_s}s · mỗi {s.update_interval_hours}h</span></td>
              <td className="max-w-xs px-3 py-2 text-ink-3">{s.permission}</td>
              <td className="max-w-xs px-3 py-2">
                {s.image_policy === "reuse_granted" ? <span title={s.image_policy_note ?? undefined}>Được phép dùng ảnh trên {new URL(s.homepage).hostname}</span> : <span className="text-ink-3">Duyệt từng ảnh</span>}
                {canEdit && s.reliability === "official" && <button type="button" className="link mt-0.5 block text-[12px]" onClick={() => setPolicyFor(s)}>{s.image_policy === "reuse_granted" ? "Xem hoặc thu hồi" : "Ghi nhận quyền"}</button>}
              </td>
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
    </>
  );
}

/** Reuse permission for every image on the organiser's own site, recorded once with its evidence (admin only). */
function ImagePolicyDialog({ source, onClose }: { source: Source; onClose: () => void }) {
  const act = useAction();
  const [note, setNote] = useState(source.image_policy_note ?? "");
  const granted = source.image_policy === "reuse_granted";
  const save = (body: object, ok: string) => act(() => apiSend("PATCH", `/api/admin/sources/${source.id}`, body), ok, onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Quyền dùng ảnh: ${source.name}`}>
      <div className="space-y-3 text-[14px]">
        <p className="text-ink-2">
          Khi bật, ảnh bìa tìm thấy trên các trang của {new URL(source.homepage).hostname} được hiển thị mà không cần duyệt từng ảnh. Chỉ bật khi ban tổ chức đã cho phép rõ ràng
          (văn bản, email, điều khoản sử dụng). Ảnh xuất hiện công khai trên website không phải là sự cho phép. Ảnh từ website khác vẫn phải duyệt riêng.
        </p>
        <Field label="Căn cứ cấp quyền (ai cấp, khi nào, văn bản hoặc đường dẫn)" htmlFor="policy-note">
          <Textarea id="policy-note" rows={4} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button disabled={note.trim().length < 20} onClick={() => save({ image_policy: "reuse_granted", image_policy_note: note.trim() }, "Đã ghi nhận quyền dùng ảnh cho nguồn này.")}>
            {granted ? "Cập nhật căn cứ" : "Ghi nhận quyền"}
          </Button>
          {granted && <Button variant="danger" onClick={() => save({ image_policy: "none" }, "Đã thu hồi. Ảnh mới từ nguồn này sẽ chờ duyệt từng ảnh.")}>Thu hồi</Button>}
        </div>
      </div>
    </Dialog>
  );
}
