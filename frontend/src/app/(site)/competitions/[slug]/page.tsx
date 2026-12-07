import { AlertTriangle, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { StatusLabel } from "@/components/competition-card";
import { PosterHeader } from "@/components/cover-image";
import { CompetitionActions } from "@/components/hub/actions";
import { EligibilityPanel } from "@/components/hub/eligibility";
import { KeyFacts, prizeHeadline } from "@/components/hub/facts";
import { EntryFormLink, RegistrationForms } from "@/components/hub/registration";
import { RoleSection } from "@/components/hub/role-coverage";
import { SourcesAndRules } from "@/components/hub/sources";
import { TeammateTabs } from "@/components/hub/teammates";
import { TrackView } from "@/components/track";
import { Badge, Note, SectionTitle } from "@/components/ui";
import { CATEGORY_LABEL, FIELD_LABEL, formatDate, formatDeadline, MODE_LABEL, relativeDeadline, todayVN } from "@/lib/format";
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
  const forms = c.entry_forms ?? [];
  const singleForm = !forms.length && c.registration_url && c.registration_url !== c.rules_url ? c.registration_url : null;
  const timeline: Milestone[] = [
    c.opens_on && { key: "opens", field: "registration_opens_on", label: "Mở đăng ký", day: c.opens_on, end: c.opens_on, date: formatDate(c.opens_on) },
    c.deadline && { key: "deadline", field: "registration_deadline", label: "Hạn đăng ký", day: c.deadline.date, end: c.deadline.date, date: formatDeadline(c.deadline), strong: true },
    ...c.rounds.map((r, i) => ({
      key: `round-${i}`,
      field: "",
      label: r.name,
      day: r.starts_on ?? r.ends_on ?? "9999",
      end: r.ends_on ?? r.starts_on ?? "9999",
      resource: r.resource_url && !(r.resources ?? []).some((x) => x.url === r.resource_url) ? r.resource_url : undefined,
      resources: r.resources ?? [],
      instructions: r.instructions ?? undefined,
      deliverables: r.deliverables ?? undefined,
      status: r.schedule_status ?? undefined,
      date: [
        r.starts_on && r.ends_on && r.starts_on !== r.ends_on ? `${formatDate(r.starts_on)} – ${formatDate(r.ends_on)}` : formatDate(r.ends_on ?? r.starts_on),
        r.time,
      ].filter(Boolean).join(" · "),
      extra: [r.mode !== "unknown" ? MODE_LABEL[r.mode] : null, r.location].filter(Boolean).join(" · ") || undefined,
    })),
    c.event_ends_on && (c.actual_final_source || !c.rounds.some((r) => r.ends_on === c.event_ends_on)) && {
      key: "end",
      field: "event_ends_on",
      label: c.actual_final_source ? "Chung kết đã diễn ra" : "Kết thúc",
      day: c.event_ends_on,
      end: c.event_ends_on,
      date: formatDate(c.event_ends_on),
      resource: c.actual_final_source?.url,
    },
  ].filter(Boolean) as Milestone[];
  timeline.sort((a, b) => a.day.localeCompare(b.day));
  // The forms belong to the moment registration opens; without that date, to the deadline; without either, to a
  // milestone of their own so the header button always has somewhere to go.
  const registrationKey = timeline.find((t) => t.key === "opens")?.key ?? timeline.find((t) => t.key === "deadline")?.key;
  if ((forms.length || singleForm) && !registrationKey) {
    timeline.unshift({ key: "opens", field: "", label: "Đăng ký", day: "0000", end: "9999", date: "Chưa công bố thời gian" });
  }
  const formsAt = registrationKey ?? "opens";
  const next = timeline.find((t) => t.end >= today && t.end !== "9999");
  const critical = c.conflicts.filter((f) => CRITICAL.includes(f));
  const prizeShort = prizeHeadline(c.prize_text);
  const breakdown = c.prize_breakdown?.tiers.length ? c.prize_breakdown : null;
  const tiers = breakdown ? [] : c.award_tiers ?? [];
  const tierText = new Set(tiers.map((t) => t.text));
  const prizeNotes = c.prize_text?.split(/\n+/).filter((line) => !tierText.has(line.trim().replace(/^[-•] ?/, ""))).join("\n");
  const prizeMore = !breakdown && c.prize_text && (c.prize_total_vnd || prizeShort !== c.prize_text.replace(/^[\s-]+/, "").trim());

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-5 sm:px-6">
      <nav aria-label="Đường dẫn" className="flex items-center gap-1 text-[13px] text-ink-3">
        <Link href="/" className="shrink-0 hover:text-ink">Cuộc thi</Link>
        <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{c.title}</span>
      </nav>

      <header className="mt-4">
        <PosterHeader image={c.image} actions={<CompetitionActions competition={c} />}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusLabel status={c.status} />
            {rel && c.status !== "cancelled" && <span className="tabular text-[13px] text-ink-2">{rel}</span>}
            {c.verification === "organizer_verified" && <Badge tone="brand">Ban tổ chức xác nhận</Badge>}
          </div>
          <h1 className="mt-2 max-w-4xl text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">{c.title}</h1>
          {(c.organizer || c.categories.length > 0) && (
            <p className="mt-2 text-[14px] text-ink-2">
              {c.organizer}
              {c.organizer && c.categories.length > 0 && <span className="text-ink-3"> · </span>}
              <span className="text-ink-3">{c.categories.map((k) => CATEGORY_LABEL[k] ?? k).join(", ")}</span>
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
          <div className="lg:sticky lg:top-20">
            <KeyFacts competition={c} />
            <TrackView slug={c.slug} />
          </div>
        </aside>

        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
          {c.overview && (
            <section aria-labelledby="overview">
              <SectionTitle id="overview">Tổng quan</SectionTitle>
              <p className="text-[15px] leading-relaxed text-ink-2">{c.overview}</p>
            </section>
          )}
          <EligibilityPanel competition={c} />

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
                      <p className="tabular flex flex-wrap items-center gap-x-2 text-[13px] text-ink-3">
                        <span>{t.date}</span>
                        {past && <span>· Đã qua</span>}
                        {upcoming && <span className="font-medium text-brand-ink">· Sắp tới</span>}
                        {t.status && STATUS_NOTE[t.status] && <Badge tone={t.status === "rescheduled" ? "accent" : "neutral"}>{STATUS_NOTE[t.status]}</Badge>}
                      </p>
                      <p className={`text-[15px] ${t.strong ? "font-semibold" : ""} ${past ? "text-ink-2" : ""}`}>
                        {t.label}
                        {t.extra && <span className="ml-2 text-[13px] font-normal text-ink-3">{t.extra}</span>}
                      </p>
                      {t.instructions && <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{t.instructions}</p>}
                      {t.deliverables && (
                        <p className="mt-1 text-[14px] leading-relaxed text-ink-2"><span className="text-ink-3">Cần nộp: </span>{t.deliverables}</p>
                      )}
                      {(t.resources?.length || t.resource) && (
                        <ul className="mt-1 space-y-0.5 text-sm">
                          {t.resources?.map((x) => <li key={x.url}><a className="link" href={x.url} target="_blank" rel="noopener noreferrer">{x.label || "Tài liệu của mốc này"}</a></li>)}
                          {t.resource && <li><a className="link" href={t.resource} target="_blank" rel="noopener noreferrer">Mở tài liệu của mốc này</a></li>}
                        </ul>
                      )}
                      {t.key === formsAt && forms.length > 0 && <RegistrationForms forms={forms} slug={c.slug} />}
                      {t.key === formsAt && singleForm && (
                        <p id="registration-forms" className="mt-1 scroll-mt-24 text-[14px]"><EntryFormLink form={{ url: singleForm, label: "Biểu mẫu đăng ký của ban tổ chức" }} slug={c.slug} /></p>
                      )}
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

          {(breakdown || tiers.length > 0 || prizeMore || c.deliverables || c.judging_criteria) && (
            <section aria-labelledby="details" className="space-y-4">
              <SectionTitle id="details">{c.deliverables || c.judging_criteria ? (breakdown || prizeMore || tiers.length ? "Giải thưởng và yêu cầu bài thi" : "Yêu cầu bài thi") : "Giải thưởng"}</SectionTitle>
              {breakdown && <PrizeTable breakdown={breakdown} />}
              {tiers.length > 0 && prizeNotes && <Detail label="Giải thưởng" text={prizeNotes} />}
              {tiers.length > 0 && <dl className="divide-y divide-line">
                {tiers.map((tier) => <div key={tier.text} className="grid gap-1 py-2 sm:grid-cols-[10rem_1fr]">
                  <dt className="font-medium">{tier.count != null && tier.count + " × "}{tier.name}</dt>
                  <dd className="text-[14px] leading-relaxed text-ink-2">{tier.benefit}</dd>
                </div>)}
              </dl>}
              {!tiers.length && prizeMore && <Detail label="Giải thưởng" text={c.prize_text!} />}
              {c.deliverables && <Detail label="Bài dự thi" text={c.deliverables} />}
              {c.judging_criteria && <Detail label="Tiêu chí chấm" text={c.judging_criteria} />}
            </section>
          )}

          {(c.suggested_roles.length > 0 || c.skill_requirements.some((s) => s.origin === "official") || c.me?.team) && (
            <section aria-labelledby="roles">
              <SectionTitle id="roles">Vai trò và kỹ năng nên có trong đội</SectionTitle>
              <RoleSection competition={c} />
            </section>
          )}

          <TeammateTabs competition={c} />

          <SourcesAndRules competition={c} />
        </div>
      </div>
    </div>
  );
}

type Milestone = {
  key: string; field: string; label: string; date: string; day: string; end: string; strong?: boolean; extra?: string;
  resource?: string; resources?: { url: string; label: string }[]; instructions?: string; deliverables?: string; status?: string;
};

const STATUS_NOTE: Record<string, string> = { tentative: "Dự kiến", rescheduled: "Đã dời lịch" };

function PrizeTable({ breakdown }: { breakdown: NonNullable<CompetitionDetail["prize_breakdown"]> }) {
  return (
    <div>
      {breakdown.total && <p className="text-[14px] text-ink-2"><span className="text-ink-3">Tổng giá trị: </span>{breakdown.total}</p>}
      <dl aria-label="Cơ cấu giải thưởng" className="mt-2 divide-y divide-line">
        {breakdown.tiers.map((t, i) => (
          <div key={i} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[minmax(9rem,13rem)_1fr]">
            <dt className="font-medium">
              {t.count != null && t.count > 1 && <span className="tabular">{t.count} × </span>}
              {t.name}
              {t.track && <span className="block text-[13px] font-normal text-ink-3">{t.track}</span>}
            </dt>
            <dd className="text-[14px] leading-relaxed text-ink-2">
              {t.value && <span className="font-medium text-ink">{t.value}</span>}
              {t.value && t.benefits && <br />}
              {t.benefits}
              {!t.value && !t.benefits && "Chưa công bố giá trị"}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Detail({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-[13px] text-ink-3">{label}</p>
      <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{text.replace(/\s+-\s+/g, "\n- ").trim()}</p>
    </div>
  );
}
