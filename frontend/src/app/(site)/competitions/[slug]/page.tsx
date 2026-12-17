import { AlertTriangle, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AssistantSubject } from "@/components/assistant/session";
import { StatusLabel } from "@/components/competition-card";
import { PosterHeader } from "@/components/cover-image";
import { posterMorphName } from "@/lib/motion";
import { CompetitionActions } from "@/components/hub/actions";
import { EligibilityPanel } from "@/components/hub/eligibility";
import { KeyFacts } from "@/components/hub/facts";
import { CompetitionOverview } from "@/components/hub/overview";
import { RegistrationForms } from "@/components/hub/registration";
import { RoleSection } from "@/components/hub/role-coverage";
import { SourcesAndRules } from "@/components/hub/sources";
import { activityNote } from "@/components/hub/submission";
import { TeammateTabs } from "@/components/hub/teammates";
import { TrackView } from "@/components/track";
import { Badge, Note, SectionTitle } from "@/components/ui";
import { CATEGORY_LABEL, FIELD_LABEL, formatDate, formatDeadline, MODE_LABEL, relativeDeadline, todayVN } from "@/lib/format";
import { individualOnly, registrationForms } from "@/lib/registration";
import { serverGet } from "@/lib/server-api";
import type { CompetitionDetail } from "@/lib/types";

// generateMetadata and the page call this with the same URL; Next.js memoizes the GET within one render, so the
// API is called once per request (measured with scripts/perf.mjs).
async function load(slug: string) {
  return serverGet<CompetitionDetail>(`/api/competitions/${encodeURIComponent(decodeURIComponent(slug))}?compact=true`);
}

export async function generateMetadata(props: PageProps<"/competitions/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const c = await load(slug).catch(() => null);
  if (!c) return { title: "Không tìm thấy cuộc thi" };
  return { title: c.title, description: c.summary ?? undefined };
}

// Disagreements on these change whether or how a student can take part; they get a notice at the top of the page.
const CRITICAL = ["registration_deadline", "registration_opens_on", "target_participants", "fee_vnd", "fee_text", "team_size", "participation_mode"];

export default async function CompetitionPage(props: PageProps<"/competitions/[slug]">) {
  const { slug } = await props.params;
  const c = await load(slug);
  if (!c) notFound();
  const rel = relativeDeadline(c.deadline);
  // Today in Vietnam, where every listed competition's dates are stated.
  const today = todayVN();
  const forms = registrationForms(c);
  const showFormChooser = forms.length > 1;
  const timeline: Milestone[] = [
    c.opens_on && { key: "opens", field: "registration_opens_on", label: "Mở đăng ký", day: c.opens_on, end: c.opens_on, date: formatDate(c.opens_on) },
    c.deadline && { key: "deadline", field: "registration_deadline", label: "Hạn đăng ký", day: c.deadline.date, end: c.deadline.date, date: formatDeadline(c.deadline), strong: true },
    ...c.rounds.map((r, i) => ({
      key: `round-${i}`,
      field: "",
      label: r.name,
      day: r.starts_on ?? r.ends_on ?? "9999",
      end: r.ends_on ?? r.starts_on ?? "9999",
      status: r.schedule_status ?? undefined,
      date: [
        r.starts_on && r.ends_on && r.starts_on !== r.ends_on ? `${formatDate(r.starts_on)} – ${formatDate(r.ends_on)}` : formatDate(r.ends_on ?? r.starts_on),
        r.time,
      ].filter(Boolean).join(" · "),
      extra: [r.mode !== "unknown" ? MODE_LABEL[r.mode] : null, r.location].filter(Boolean).join(" · ") || undefined,
      note: activityNote(r) ?? undefined,
    })),
    c.event_ends_on && (c.actual_final_source || !c.rounds.some((r) => r.ends_on === c.event_ends_on)) && {
      key: "end",
      field: "event_ends_on",
      label: c.actual_final_source ? "Chung kết đã diễn ra" : "Kết thúc",
      day: c.event_ends_on,
      end: c.event_ends_on,
      date: formatDate(c.event_ends_on),
      status: c.actual_final_source ? "actual" : undefined,
      announcement: c.actual_final_source?.url,
    },
  ].filter(Boolean) as Milestone[];
  // A round without a known date comes after the dated milestones, but the end is always last.
  timeline.sort((a, b) => Number(a.key === "end") - Number(b.key === "end") || a.day.localeCompare(b.day));
  const formsAt = c.opens_on ? "opens" : c.deadline ? "deadline" : "registration";
  if (showFormChooser && formsAt === "registration") {
    timeline.unshift({ key: "registration", field: "", label: "Đăng ký", day: "9999", end: "9999", date: "" });
  }
  const next = c.status === "cancelled" || c.status === "ended" ? undefined : timeline.find(
    (t) => (t.day > today || (t.day === today && t.key === "deadline")) && t.day !== "9999" && t.status !== "actual" &&
      !(c.status === "closed" && (t.key === "opens" || t.key === "deadline")),
  );
  const critical = c.conflicts.filter((f) => CRITICAL.includes(f));

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-5 sm:px-6">
      <nav aria-label="Đường dẫn" className="flex items-center gap-1 text-[13px] text-ink-3">
        <Link href="/" className="shrink-0 hover:text-ink">Cuộc thi</Link>
        <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{c.title}</span>
      </nav>

      <header className="mt-4">
        <PosterHeader image={c.image} morph={posterMorphName(c.slug)} actions={<CompetitionActions competition={c} forms={forms} />}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusLabel status={c.status} />
            {rel && c.status !== "cancelled" && <span className="tabular text-[13px] text-ink-2">{rel}</span>}
            {c.verification === "organizer_verified" && <Badge tone="brand">Ban tổ chức xác nhận</Badge>}
          </div>
          <h1 className="mt-2 max-w-4xl text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">{c.title}</h1>
          {(c.organizer || c.categories.length > 0) && (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-ink-2">
              {c.organizer && <span>{c.organizer}</span>}
              {c.categories.map((category) => (
                <span key={category} className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-[12px]">
                  {CATEGORY_LABEL[category] ?? category}
                </span>
              ))}
            </p>
          )}
        </PosterHeader>
      </header>

      {c.status === "cancelled" && <Note tone="bad" className="mt-5" title="Cuộc thi đã bị hủy theo thông báo mới nhất." />}
      {critical.length > 0 && (
        <Note tone="warn" className="mt-5" title={`Các nguồn ghi khác nhau về ${critical.map((f) => (FIELD_LABEL[f] ?? f).toLowerCase()).join(", ")}`}>
          Hãy đối chiếu văn bản mới nhất trước khi đăng ký. <a href="#sources" className="link">Xem chi tiết</a>
        </Note>
      )}

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <aside aria-label="Thông tin chính" className="lg:col-start-2 lg:row-start-1">
          <div className="space-y-8">
            <KeyFacts competition={c} />
            <EligibilityPanel competition={c} />
            <TrackView slug={c.slug} />
            <AssistantSubject kind="competition" slug={c.slug} label={c.title} />
          </div>
        </aside>

        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
          <CompetitionOverview competition={c} />

          {timeline.length > 0 && (
            <section aria-labelledby="timeline">
              <SectionTitle id="timeline">Thời gian</SectionTitle>
              <ol className="relative border-l border-line pl-5">
                {timeline.map((t) => {
                  const past = t.end < today;
                  const upcoming = t === next;
                  return (
                    <li key={t.key} className="relative pb-5 last:pb-0" aria-current={upcoming ? "step" : undefined}>
                      <span aria-hidden className={`absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 ${upcoming || (t.strong && !past) ? "border-brand bg-brand" : past ? "border-ink-3 bg-ink-3" : "border-line-strong bg-surface"}`} />
                      {(t.date || upcoming || (t.status && STATUS_NOTE[t.status])) && <p className="tabular flex flex-wrap items-center gap-x-2 text-[13px] text-ink-3">
                        {t.date && <span>{t.date}</span>}
                        {upcoming && <span className="font-medium text-brand-ink">· Sắp tới</span>}
                        {t.status && STATUS_NOTE[t.status] && <Badge tone={t.status === "rescheduled" ? "accent" : "neutral"}>{STATUS_NOTE[t.status]}</Badge>}
                      </p>}
                      <p className={`text-[15px] ${t.strong ? "font-semibold" : ""} ${past ? "text-ink-2" : ""}`}>
                        <span>{t.label}</span>
                        {t.extra && <> <span className="ml-1.5 text-[13px] font-normal text-ink-3">{t.extra}</span></>}
                      </p>
                      {t.note && <p className="text-[13px] text-ink-3">{t.note}</p>}
                      {t.announcement && <a className="link text-sm" href={t.announcement} target="_blank" rel="noopener noreferrer">Thông báo kết quả</a>}
                      {t.key === formsAt && showFormChooser && <RegistrationForms forms={forms} slug={c.slug} />}
                      {/* The deadline is marked in the key facts already. */}
                      {t.field && t.field !== "registration_deadline" && c.conflicts.includes(t.field) && (
                        <a href={`#field-${t.field}`} className="mt-0.5 inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
                          <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> Các nguồn ghi khác nhau
                        </a>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {((c.role_plan?.roles.length ?? 0) > 0 || c.skill_requirements.some((s) => s.origin === "official") || c.me?.team) && (
            <section aria-labelledby="roles">
              <SectionTitle id="roles">Vai trò và kỹ năng nên có trong đội</SectionTitle>
              <RoleSection competition={c} />
            </section>
          )}

          {/* A competition entered alone has no teams to join and no teammates to find. */}
          {!individualOnly(c) && <TeammateTabs competition={c} />}

          <SourcesAndRules competition={c} />
        </div>
      </div>
    </div>
  );
}

type Milestone = {
  key: string; field: string; label: string; date: string; day: string; end: string; strong?: boolean; extra?: string;
  announcement?: string | null; status?: string; note?: string;
};

const STATUS_NOTE: Record<string, string> = { tentative: "Dự kiến", rescheduled: "Đã dời lịch" };
