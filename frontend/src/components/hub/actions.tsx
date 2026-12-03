"use client";

import { ArrowUpRight, Bell, BellOff, Flag, MessageSquare, Plus, UserCheck, Users } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";

import { Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, ButtonLink, Checkbox, Field, Select, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { useMe } from "@/lib/auth";
import type { CompetitionDetail, Role } from "@/lib/types";

const INTEREST_OPTIONS = [
  { value: "interested", label: "Chỉ quan tâm", hint: "Nhận nhắc hạn và cập nhật, không hiện trong danh sách tìm đội." },
  { value: "seeking_team", label: "Đang tìm đội", hint: "Đội đang tuyển có thể tìm thấy và mời bạn." },
  { value: "open_to_invites", label: "Sẵn sàng nhận lời mời", hint: "Bạn chưa chủ động tìm nhưng sẵn lòng nghe lời mời." },
  { value: "not_seeking", label: "Không còn tìm đội", hint: "" },
];

export function CompetitionActions({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn, me } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [watching, setWatching] = useState(c.me?.watching ?? false);
  const [interestOpen, setInterestOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const interest = c.me?.interest;
  const closed = ["closed", "ended", "cancelled"].includes(c.status);

  function requireLogin(): boolean {
    if (!loggedIn) {
      router.push(`/login?next=${encodeURIComponent(pathname)}`);
      return false;
    }
    return true;
  }

  async function toggleWatch() {
    if (!requireLogin()) return;
    setBusy(true);
    try {
      if (watching) await apiSend("DELETE", `/api/competitions/${c.slug}/watch`);
      else await apiSend("PUT", `/api/competitions/${c.slug}/watch`, { notify_deadline: true, notify_changes: true });
      setWatching(!watching);
      toast("good", watching ? "Đã bỏ theo dõi." : "Bạn sẽ nhận nhắc hạn và thông báo khi thông tin thay đổi.");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 flex flex-wrap items-center gap-2">
      {c.me?.team ? (
        <ButtonLink href={`/teams/${c.me.team.id}`}>
          <Users className="size-4" /> Đội của bạn: {c.me.team.name}
        </ButtonLink>
      ) : (
        !closed && (
          <ButtonLink href={loggedIn ? `/teams/new?competition=${c.slug}` : `/login?next=${encodeURIComponent(`/teams/new?competition=${c.slug}`)}`}>
            <Plus className="size-4" /> Tạo đội
          </ButtonLink>
        )
      )}
      {!closed && (
        <Button variant="secondary" onClick={() => requireLogin() && setInterestOpen(true)}>
          <UserCheck className="size-4" />
          {interest ? INTEREST_OPTIONS.find((o) => o.value === interest.status)?.label ?? "Quan tâm" : "Tìm đồng đội"}
        </Button>
      )}
      <Button variant="secondary" onClick={toggleWatch} loading={busy} aria-pressed={watching}>
        {watching ? <BellOff className="size-4" /> : <Bell className="size-4" />}
        {watching ? "Đang theo dõi" : "Theo dõi"}
      </Button>
      <ButtonLink href={`/assistant?c=${c.slug}`} variant="secondary">
        <MessageSquare className="size-4" /> Hỏi trợ lý
      </ButtonLink>
      {c.registration_url && (
        <a href={c.registration_url} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-1.5 px-2 text-sm text-brand-ink hover:underline">
          Đăng ký với ban tổ chức <ArrowUpRight className="size-4" />
        </a>
      )}
      <button onClick={() => (loggedIn ? setReportOpen(true) : requireLogin())} className="ml-auto inline-flex items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink">
        <Flag className="size-3.5" /> Báo thông tin sai
      </button>
      {interestOpen && me && (
        <InterestDialog competition={c} onClose={() => setInterestOpen(false)} emailVerified={me.email_verified} />
      )}
      <ReportDialog open={reportOpen} onOpenChange={setReportOpen} targetType="competition" targetId={c.id} />
    </div>
  );
}

function InterestDialog({ competition: c, onClose, emailVerified }: { competition: CompetitionDetail; onClose: () => void; emailVerified: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const current = c.me?.interest;
  const [status, setStatus] = useState(current?.status ?? "seeking_team");
  const [visible, setVisible] = useState(current?.visible_in_pool ?? true);
  const [roles, setRoles] = useState<string[]>(current?.desired_roles ?? []);
  const [note, setNote] = useState(current?.note ?? "");
  const [saving, setSaving] = useState(false);
  const { data: roleList } = useSWR<{ items: Role[] }>("/api/roles");
  const poolable = status === "seeking_team" || status === "open_to_invites";

  async function save() {
    setSaving(true);
    try {
      await apiSend("PUT", `/api/competitions/${c.slug}/interest`, {
        status, visible_in_pool: poolable && visible, desired_roles: roles, note: note || null,
      });
      toast("good", "Đã lưu.");
      onClose();
      router.refresh();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    setSaving(true);
    try {
      await apiSend("DELETE", `/api/competitions/${c.slug}/interest`);
      onClose();
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Bạn muốn tham gia thế nào?"
      description="Đây không phải đăng ký dự thi với ban tổ chức. CoNexus chỉ dùng thông tin này để giúp bạn tìm đồng đội."
      footer={
        <>
          {current && <Button variant="ghost" onClick={clear} disabled={saving}>Bỏ quan tâm</Button>}
          <Button onClick={save} loading={saving}>Lưu</Button>
        </>
      }
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">Trạng thái</legend>
        {INTEREST_OPTIONS.map((o) => (
          <label key={o.value} className={`flex cursor-pointer gap-3 rounded-md border px-3 py-2.5 ${status === o.value ? "border-brand bg-brand-soft" : "border-line"}`}>
            <input type="radio" name="status" value={o.value} checked={status === o.value} onChange={() => setStatus(o.value)} className="mt-1 accent-[var(--brand-strong)]" />
            <span>
              <span className="block text-sm font-medium">{o.label}</span>
              {o.hint && <span className="block text-[13px] text-ink-3">{o.hint}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      {poolable && (
        <div className="mt-4 space-y-4">
          <Checkbox
            checked={visible && emailVerified}
            disabled={!emailVerified}
            onChange={(e) => setVisible(e.target.checked)}
            label="Hiển thị tôi trong danh sách người đang tìm đội của cuộc thi này"
            description={emailVerified ? "Người khác thấy tên, chuyên ngành và kỹ năng công khai, không thấy thông tin liên hệ." : "Cần xác nhận email trước."}
          />
          <Field label="Vai trò bạn muốn đảm nhận" htmlFor="roles" optional>
            <Select
              id="roles"
              value=""
              onChange={(e) => e.target.value && !roles.includes(e.target.value) && roles.length < 4 && setRoles([...roles, e.target.value])}
            >
              <option value="">Chọn vai trò…</option>
              {roleList?.items.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
            </Select>
          </Field>
          {roles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {roles.map((r) => (
                <button key={r} onClick={() => setRoles(roles.filter((x) => x !== r))} className="rounded-sm bg-surface-2 px-2 py-1 text-[13px] hover:bg-surface-3" aria-label={`Bỏ vai trò ${r}`}>
                  {roleList?.items.find((x) => x.key === r)?.name ?? r} ×
                </button>
              ))}
            </div>
          )}
          <Field label="Lời nhắn ngắn" htmlFor="note" optional hint="Ví dụ: ý tưởng bạn muốn làm hoặc khung giờ rảnh.">
            <Textarea id="note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

const REPORT_REASONS = [
  { value: "inaccurate_information", label: "Thông tin sai hoặc lỗi thời" },
  { value: "spam", label: "Spam / quảng cáo" },
  { value: "inappropriate", label: "Nội dung không phù hợp" },
  { value: "harassment", label: "Quấy rối" },
  { value: "fake_profile", label: "Tài khoản giả mạo" },
  { value: "other", label: "Khác" },
];

export function ReportDialog({ open, onOpenChange, targetType, targetId }: { open: boolean; onOpenChange: (o: boolean) => void; targetType: string; targetId: string }) {
  const toast = useToast();
  const [reason, setReason] = useState(targetType === "competition" ? "inaccurate_information" : "spam");
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit() {
    setSaving(true);
    try {
      await apiSend("POST", "/api/reports", { target_type: targetType, target_id: targetId, reason, details: details || null });
      toast("good", "Cảm ơn bạn. Người kiểm duyệt sẽ xem xét báo cáo.");
      onOpenChange(false);
      setDetails("");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Báo cáo" footer={<Button onClick={submit} loading={saving}>Gửi báo cáo</Button>}>
      <div className="space-y-4">
        <Field label="Lý do" htmlFor="reason">
          <Select id="reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REPORT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
        <Field label="Chi tiết" htmlFor="details" optional hint="Nếu thông tin sai, hãy cho biết giá trị đúng và nguồn.">
          <Textarea id="details" rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
