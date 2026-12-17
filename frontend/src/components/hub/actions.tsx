"use client";

import { ArrowUpRight, Bell, Flag, MessageSquare, Plus, UserCheck, Users } from "lucide-react";
import clsx from "clsx";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useSWRConfig } from "swr";

import { useAssistant } from "@/components/assistant/session";
import { openRegistrationForms, REGISTRATION_ANCHOR } from "@/components/hub/registration";
import { openTeammates } from "@/components/hub/teammates";
import { Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, ButtonLink, buttonClass, Field, Select, Textarea } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { authHref, useMe } from "@/lib/auth";
import { individualOnly, type RegistrationForm } from "@/lib/registration";
import { rulesHref } from "@/lib/sources";
import { track } from "@/lib/track";
import type { CompetitionDetail } from "@/lib/types";
import { cheer } from "@/components/assistant/ask";

export function CompetitionActions({ competition: c, forms }: { competition: CompetitionDetail; forms: RegistrationForm[] }) {
  const { loggedIn } = useMe();
  const assistant = useAssistant();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [watching, setWatching] = useState(c.me?.watching ?? false);
  const [rang, setRang] = useState(false);
  const [busy, setBusy] = useState(false);
  const closed = ["closed", "ended", "cancelled"].includes(c.status);
  // Entered alone only: no team to build or join, and no one to look for. An entry already made is still linked.
  const solo = individualOnly(c);

  function requireLogin(): boolean {
    if (!loggedIn) {
      router.push(authHref(pathname));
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
    setRang(next);
    try {
      if (next) await apiSend("PUT", `/api/competitions/${c.slug}/watch`, { notify_deadline: true, notify_changes: true });
      else await apiSend("DELETE", `/api/competitions/${c.slug}/watch`);
      void mutate("/api/me/watchlist"); // the "Đang theo dõi" list, if it was read before
      if (next) cheer();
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
  // On a phone the primary action has its own full-width row; the others share rows two by two, always with their
  // labels, and a label too long for half a row takes the whole row instead of being cut. From `sm` up they sit in
  // one line at their natural width.
  const lead = "w-full sm:w-auto max-sm:h-11";
  const shared = "max-w-full max-sm:h-11 max-sm:grow max-sm:basis-[calc(50%-0.25rem)] max-sm:min-w-[min(100%,max-content)]";
  const teamCta = !closed && !c.me?.team && !solo;
  const primaryTeam = !register && teamCta;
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
        teamCta && (
          <ButtonLink
            href={loggedIn ? `/teams/new?competition=${c.slug}` : authHref(`/teams/new?competition=${c.slug}`)}
            variant={primaryTeam ? "primary" : "secondary"}
            className={primaryTeam ? lead : shared}
          >
            <Plus className="size-4" aria-hidden /> Tạo đội
          </ButtonLink>
        )
      )}
      {teamCta && (
        // The recruiting teams, open to everyone; joining the list of people looking is offered in the next tab.
        <a
          href="#teammates"
          className={buttonClass("secondary", "md", shared)}
          onClick={(e) => {
            e.preventDefault();
            openTeammates("teams");
          }}
        >
          <UserCheck className="size-4 shrink-0" aria-hidden /> Tìm đồng đội
        </a>
      )}
      {!register && rules && (
        <a href={rules} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "md", shared)} onClick={() => track("rules_click", c.slug)}>
          Xem thể lệ <ArrowUpRight className="size-4" aria-hidden />
        </a>
      )}
      <Button variant="ghost" className={shared} onClick={toggleWatch} optimistic aria-pressed={watching}>
        {/* Filled while following; it rings when the person turns it on, not when the page loads that way. */}
        <Bell key={String(watching)} className={clsx("size-4", watching && "fill-current text-brand-ink", watching && rang && "bell-ring")} aria-hidden />
        {watching ? "Đang theo dõi" : "Theo dõi"}
      </Button>
      {/* Asks beside the page, about this competition (the page declared it), without leaving it. */}
      <Button variant="ghost" className={shared} onClick={() => assistant.openWith()}>
        <MessageSquare className="size-4" aria-hidden /> Hỏi trợ lý
      </Button>
      {singleForm?.label && <p id="registration-audience" className="w-full text-[13px] text-ink-2">{singleForm.label}</p>}
    </div>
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
        onClick={() => (loggedIn ? setOpen(true) : router.push(authHref(pathname)))}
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
