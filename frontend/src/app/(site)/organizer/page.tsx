"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

import { CompetitionEditor } from "@/components/competition-editor";
import { ImagePanel } from "@/components/image-panel";
import { StatusLabel } from "@/components/competition-card";
import { Dialog } from "@/components/overlay";
import { RequireLogin } from "@/components/require-login";
import { useToast } from "@/components/toast";
import { Badge, Button, EmptyState, Field, Input, Note, SectionTitle, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { formatDeadline, timeAgo } from "@/lib/format";
import type { CompetitionCard, CompetitionDetail, Me } from "@/lib/types";

type Claim = { id: string; status: string; review_note: string | null; created_at: string; competition: CompetitionCard };
type Insights = { interest: Record<string, number>; teams: Record<string, number>; open_roles: [string, number][] };

function Organizer({ me }: { me: Me }) {
  const toast = useToast();
  const { data: managed, mutate } = useSWR<{ items: CompetitionCard[] }>("/api/organizer/competitions");
  const { data: claims, mutate: reloadClaims } = useSWR<{ claims: Claim[] }>("/api/organizer/claims");
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const isOrganizer = ["organizer", "moderator", "admin"].includes(me.role);

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight">Dành cho ban tổ chức</h1>
          <p className="mt-1 max-w-2xl text-[15px] text-ink-2">Xác nhận quyền quản lý cuộc thi để cập nhật thông tin chính thức. Mọi chỉnh sửa được ghi nguồn “Ban tổ chức” và lưu lịch sử.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setClaimOpen(true)}>Yêu cầu quản lý cuộc thi</Button>
          {isOrganizer && <Button onClick={() => setCreating(true)}>Đăng cuộc thi mới</Button>}
        </div>
      </div>

      <section className="mt-8">
        <SectionTitle>Cuộc thi bạn quản lý</SectionTitle>
        {!managed ? null : managed.items.length === 0 ? (
          <EmptyState title="Bạn chưa quản lý cuộc thi nào">Gửi yêu cầu kèm bằng chứng (email tên miền đơn vị, văn bản phân công…). Người kiểm duyệt sẽ xác nhận trước khi bạn chỉnh sửa được.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {managed.items.map((c) => <ManagedRow key={c.id} c={c} onEdit={() => setEditing(c.slug)} />)}
          </ul>
        )}
      </section>

      {claims && claims.claims.length > 0 && (
        <section className="mt-8">
          <SectionTitle>Yêu cầu đã gửi</SectionTitle>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {claims.claims.map((c) => (
              <li key={c.id} className="px-4 py-3 text-sm">
                <p><span className="font-medium">{c.competition.title}</span> <Badge tone={c.status === "approved" ? "good" : c.status === "rejected" ? "bad" : "brand"}>{c.status === "approved" ? "Đã duyệt" : c.status === "rejected" ? "Chưa duyệt" : "Đang chờ"}</Badge></p>
                <p className="text-[13px] text-ink-3">{timeAgo(c.created_at)}{c.review_note ? ` · ${c.review_note}` : ""}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && <EditDialog slug={editing} onClose={() => { setEditing(null); mutate(); }} />}
      <Dialog open={creating} onOpenChange={setCreating} wide title="Đăng cuộc thi mới" description="Cuộc thi sẽ hiển thị sau khi người kiểm duyệt xem xét.">
        <CompetitionEditor requireTitle submitLabel="Gửi kiểm duyệt" onSubmit={async (patch) => {
          try {
            await apiSend("POST", "/api/organizer/competitions", patch);
            toast("good", "Đã gửi. Cuộc thi đang chờ kiểm duyệt.");
            setCreating(false);
            mutate();
          } catch (e) {
            toast("bad", (e as Error).message);
          }
        }} />
      </Dialog>
      <ClaimDialog open={claimOpen} onOpenChange={setClaimOpen} onDone={reloadClaims} />
    </div>
  );
}

function ManagedRow({ c, onEdit }: { c: CompetitionCard; onEdit: () => void }) {
  const { data } = useSWR<Insights>(`/api/organizer/competitions/${c.slug}/insights`);
  const seeking = (data?.interest.seeking_team ?? 0) + (data?.interest.open_to_invites ?? 0);
  return (
    <li className="rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/competitions/${c.slug}`} className="font-semibold hover:underline">{c.title}</Link>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px]"><StatusLabel status={c.status} /><span className="text-ink-3">Hạn {formatDeadline(c.deadline)}</span>{c.publication_state !== "published" && <Badge tone="accent">Chờ kiểm duyệt</Badge>}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={onEdit}>Cập nhật thông tin</Button>
      </div>
      {data && (
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-[12px] text-ink-3">Quan tâm</dt><dd className="tabular font-medium">{Object.values(data.interest).reduce((a, b) => a + b, 0)}</dd></div>
          <div><dt className="text-[12px] text-ink-3">Đang tìm đội</dt><dd className="tabular font-medium">{seeking}</dd></div>
          <div><dt className="text-[12px] text-ink-3">Đội đang lập</dt><dd className="tabular font-medium">{data.teams.forming ?? 0}</dd></div>
          <div><dt className="text-[12px] text-ink-3">Đội đủ người</dt><dd className="tabular font-medium">{data.teams.complete ?? 0}</dd></div>
          {data.open_roles.length > 0 && <div className="col-span-full text-[13px] text-ink-2"><span className="text-ink-3">Vai trò các đội đang thiếu: </span>{data.open_roles.map(([r, n]) => `${r} (${n})`).join(", ")}</div>}
        </dl>
      )}
    </li>
  );
}

function EditDialog({ slug, onClose }: { slug: string; onClose: () => void }) {
  const toast = useToast();
  const { data, mutate } = useSWR<CompetitionDetail>(`/api/competitions/${slug}`);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title="Cập nhật thông tin chính thức" description="Thay đổi quan trọng (hạn, địa điểm, quy mô đội) sẽ được thông báo cho người theo dõi.">
      {data && (
        <div className="mb-6 border-b border-line pb-6">
          <ImagePanel key={data.image?.url ?? "none"} record={data.image} endpoint={`/api/organizer/competitions/${slug}`} mode="organizer" onSaved={() => mutate()} />
        </div>
      )}
      {data && <CompetitionEditor competition={data} onSubmit={async (patch) => {
        try {
          await apiSend("PATCH", `/api/organizer/competitions/${slug}`, patch);
          toast("good", "Đã cập nhật.");
          onClose();
        } catch (e) {
          toast("bad", (e as Error).message);
        }
      }} />}
    </Dialog>
  );
}

function ClaimDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ competition_slug: "", organization_name: "", position: "", work_email: "", evidence: "" });
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      const slug = form.competition_slug.trim().split("/competitions/").pop()!.split(/[?#]/)[0];
      await apiSend("POST", "/api/organizer/claims", { ...form, competition_slug: slug, position: form.position || null, work_email: form.work_email || null });
      toast("good", "Đã gửi yêu cầu. Người kiểm duyệt sẽ liên hệ nếu cần thêm thông tin.");
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Yêu cầu quản lý cuộc thi" footer={<Button loading={busy} onClick={submit} disabled={form.evidence.length < 20 || !form.competition_slug}>Gửi yêu cầu</Button>}>
      <div className="space-y-4">
        <Note tone="info">Quyền quản lý chỉ được cấp sau khi xác minh. Thông tin bạn gửi chỉ người kiểm duyệt xem.</Note>
        <Field label="Liên kết cuộc thi trên CoNexus" htmlFor="cl-slug"><Input id="cl-slug" placeholder="https://…/competitions/…" value={form.competition_slug} onChange={(e) => setForm({ ...form, competition_slug: e.target.value })} /></Field>
        <Field label="Đơn vị" htmlFor="cl-org"><Input id="cl-org" value={form.organization_name} onChange={(e) => setForm({ ...form, organization_name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Vị trí" htmlFor="cl-pos" optional><Input id="cl-pos" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} /></Field>
          <Field label="Email công việc" htmlFor="cl-mail" optional><Input id="cl-mail" type="email" value={form.work_email} onChange={(e) => setForm({ ...form, work_email: e.target.value })} /></Field>
        </div>
        <Field label="Bằng chứng" htmlFor="cl-ev" hint="Ví dụ: bạn là thành viên BTC được phân công, link fanpage chính thức đã đăng tên bạn…"><Textarea id="cl-ev" rows={3} maxLength={3000} value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

export default function Page() {
  return <RequireLogin>{(me) => <Organizer me={me} />}</RequireLogin>;
}
