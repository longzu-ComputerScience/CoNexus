"use client";

import { ArrowUpRight, Bell, BellOff, Flag, MessageSquare, Plus, UserCheck, Users } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { useAssistant } from "@/components/assistant/session";
import { openRegistrationForms, REGISTRATION_ANCHOR } from "@/components/hub/registration";
import { Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, ButtonLink, buttonClass, Checkbox, Field, Select, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { useMe, verificationPending } from "@/lib/auth";
import type { RegistrationForm } from "@/lib/registration";
import { rulesHref } from "@/lib/sources";
import { track } from "@/lib/track";
import type { CompetitionDetail, Role } from "@/lib/types";

const INTEREST_OPTIONS = [
  { value: "interested", label: "Chỉ quan tâm", hint: "Nhận nhắc hạn và cập nhật, không hiện trong danh sách tìm đội." },
  { value: "seeking_team", label: "Đang tìm đội", hint: "Đội đang tuyển có thể tìm thấy và mời bạn." },
  { value: "open_to_invites", label: "Sẵn sàng nhận lời mời", hint: "Bạn chưa chủ động tìm nhưng sẵn lòng nghe lời mời." },
  { value: "not_seeking", label: "Không còn tìm đội", hint: "" },
];

export function CompetitionActions({ competition: c, forms }: { competition: CompetitionDetail; forms: RegistrationForm[] }) {
  const { loggedIn, me } = useMe();
  const assistant = useAssistant();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [watching, setWatching] = useState(c.me?.watching ?? false);
  const [interestOpen, setInterestOpen] = useState(false);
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

  // Optimistic: watching is a reversible, idempotent setting (PUT/DELETE), so the button shows the new state at once
  // and goes back, with the error, if the server refuses. A second press while one is in flight is ignored.
  async function toggleWatch() {
    if (!requireLogin() || busy) return;
    const next = !watching;
    setBusy(true);
    setWatching(next);
    try {
      if (next) await apiSend("PUT", `/api/competitions/${c.slug}/watch`, { notify_deadline: true, notify_changes: true });
      else await apiSend("DELETE", `/api/competitions/${c.slug}/watch`);
      void mutate("/api/me/watchlist"); // the "Đang theo dõi" list, if it was read before
      toast("good", next ? "Bạn sẽ nhận nhắc hạn và thông báo khi thông tin thay đổi." : "Đã bỏ theo dõi.");
    } catch (e) {
      setWatching(!next);
      toast("bad", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // One primary action: register with the organiser when that is possible here, otherwise build a team.
  const chooseForm = forms.length > 1;
  const singleForm = forms.length === 1 ? forms[0] : null;
  const register = forms.length > 0;
  const rules = rulesHref(c);
  // On a phone: the primary action has its own full-width row; the team actions share the next row with the
  // watch and assistant buttons, which show their labels from `sm` up (screen readers always get them).
  const lead = "w-full sm:w-auto";
  // Grow to share the row but never shrink below the label: a long label wraps to its own row instead of truncating.
  const shared = "max-w-full shrink-0 flex-auto sm:flex-none";
  // Alone (an ended competition), the two utility buttons keep their labels.
  const compact = Boolean(c.me?.team) || !closed || Boolean(!register && rules);
  const iconOnPhone = compact ? "max-sm:w-10 max-sm:px-0" : undefined;
  const phoneLabel = compact ? "max-sm:sr-only" : undefined;
  return (
    <div className="mt-5 flex flex-wrap items-center gap-2">
      {chooseForm && (
        <a
          href={`#${REGISTRATION_ANCHOR}`}
          className={buttonClass("primary", "md", lead)}
          onClick={(e) => {
            e.preventDefault();
            history.replaceState(null, "", `#${REGISTRATION_ANCHOR}`);
            openRegistrationForms();
          }}
        >
          Chọn biểu mẫu đăng ký
        </a>
      )}
      {singleForm && (
        <a href={singleForm.url} aria-describedby={singleForm.label ? "registration-audience" : undefined} target="_blank" rel="noopener noreferrer" className={buttonClass("primary", "md", lead)} onClick={() => track("registration_click", c.slug)}>
          Đăng ký với ban tổ chức <ArrowUpRight className="size-4" aria-hidden />
        </a>
      )}
      {c.me?.team ? (
        <ButtonLink href={`/teams/${c.me.team.id}`} variant={register ? "secondary" : "primary"} className={register ? shared : lead}>
          <Users className="size-4 shrink-0" aria-hidden /> <span className="truncate">Đội của bạn: {c.me.team.name}</span>
        </ButtonLink>
      ) : (
        !closed && (
          <ButtonLink
            href={loggedIn ? `/teams/new?competition=${c.slug}` : `/login?next=${encodeURIComponent(`/teams/new?competition=${c.slug}`)}`}
            variant={register ? "secondary" : "primary"}
            className={register ? shared : lead}
          >
            <Plus className="size-4" aria-hidden /> Tạo đội
          </ButtonLink>
        )
      )}
      {!closed && !c.me?.team && (
        <Button variant="secondary" className={shared} onClick={() => requireLogin() && setInterestOpen(true)}>
          <UserCheck className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{interest ? INTEREST_OPTIONS.find((o) => o.value === interest.status)?.label ?? "Quan tâm" : "Tìm đồng đội"}</span>
        </Button>
      )}
      {!register && rules && (
        <a href={rules} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "md", shared)} onClick={() => track("rules_click", c.slug)}>
          Xem thể lệ <ArrowUpRight className="size-4" aria-hidden />
        </a>
      )}
      <Button variant="ghost" className={iconOnPhone} onClick={toggleWatch} optimistic aria-pressed={watching} title={watching ? "Đang theo dõi" : "Theo dõi"}>
        {watching ? <BellOff className="size-4" aria-hidden /> : <Bell className="size-4" aria-hidden />}
        <span className={phoneLabel}>{watching ? "Đang theo dõi" : "Theo dõi"}</span>
      </Button>
      {/* Asks beside the page, about this competition (the page declared it), without leaving it. */}
      <Button variant="ghost" className={iconOnPhone} title="Hỏi trợ lý" onClick={() => assistant.openWith()}>
        <MessageSquare className="size-4" aria-hidden /> <span className={phoneLabel}>Hỏi trợ lý</span>
      </Button>
      {singleForm?.label && <p id="registration-audience" className="w-full text-[13px] text-ink-2">{singleForm.label}</p>}
      {interestOpen && me && (
        <InterestDialog competition={c} onClose={() => setInterestOpen(false)} emailVerified={!verificationPending(me)} />
      )}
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

/** "Báo thông tin sai", next to the sources it is about. Signed-out visitors are sent to log in first. */
export function ReportInfoButton({ competitionId }: { competitionId: string }) {
  const { loggedIn } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => (loggedIn ? setOpen(true) : router.push(`/login?next=${encodeURIComponent(pathname)}`))}
        className="inline-flex items-center gap-1.5 text-ink-2 underline-offset-4 hover:text-ink hover:underline"
      >
        <Flag className="size-3.5" aria-hidden /> Báo thông tin sai
      </button>
      <ReportDialog open={open} onOpenChange={setOpen} targetType="competition" targetId={competitionId} />
    </>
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
