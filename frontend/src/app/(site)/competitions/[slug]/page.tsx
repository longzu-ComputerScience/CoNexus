import { AlertTriangle, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { StatusLabel } from "@/components/competition-card";
import { PosterHeader } from "@/components/cover-image";
import { CompetitionActions, EntryFormLink } from "@/components/hub/actions";
import { EligibilityPanel } from "@/components/hub/eligibility";
import { KeyFacts, prizeHeadline } from "@/components/hub/facts";
import { RoleSection } from "@/components/hub/role-coverage";
import { SourcesAndRules } from "@/components/hub/sources";
import { TeammateTabs } from "@/components/hub/teammates";
import { TrackView } from "@/components/track";
import { Badge, Note, SectionTitle } from "@/components/ui";
import { CATEGORY_LABEL, FIELD_LABEL, formatDate, formatDeadline, MODE_LABEL, relativeDeadline } from "@/lib/format";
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
  const hasForms = c.entry_forms.length > 0;
  const registrationField = c.opens_on ? "registration_opens_on" : c.deadline ? "registration_deadline" : "registration";
  const timeline = [
    hasForms && !c.opens_on && !c.deadline && { field: "registration", label: "Đăng ký dự thi", day: "", date: "" },
    c.opens_on && { field: "registration_opens_on", label: "Mở đăng ký", day: c.opens_on, date: formatDate(c.opens_on) },
    c.deadline && { field: "registration_deadline", label: "Hạn đăng ký", day: c.deadline.date, date: formatDeadline(c.deadline), strong: true },
    ...c.rounds.map((r) => ({
      field: "",
      label: r.name,
      day: r.starts_on ?? r.ends_on ?? "9999",
      resource: r.resource_url,
      instructions: r.instructions,
      date: r.starts_on && r.ends_on && r.starts_on !== r.ends_on ? `${formatDate(r.starts_on)} – ${formatDate(r.ends_on)}` : formatDate(r.ends_on ?? r.starts_on),
      extra: [r.mode !== "unknown" ? MODE_LABEL[r.mode] : null, r.location].filter(Boolean).join(" · ") || undefined,
    })),
    c.event_ends_on && (c.actual_final_source || !c.rounds.some((r) => r.ends_on === c.event_ends_on)) && {
      field: "event_ends_on",
      label: c.actual_final_source ? "Chung kết đã diễn ra" : "Kết thúc",
      day: c.event_ends_on,
      date: formatDate(c.event_ends_on),
      resource: c.actual_final_source?.url,
    },
  ].filter(Boolean) as { field: string; label: string; date: string; strong?: boolean; extra?: string; day: string; resource?: string; instructions?: string }[];
  timeline.sort((a, b) => a.day.localeCompare(b.day));
  const critical = c.conflicts.filter((f) => CRITICAL.includes(f));
  const prizeShort = prizeHeadline(c.prize_text);
  const tiers = c.award_tiers ?? [];
  const tierText = new Set(tiers.map((t) => t.text));
  const prizeNotes = c.prize_text?.split(/\n+/).filter((line) => !tierText.has(line.trim().replace(/^[-•] ?/, ""))).join("\n");
  const prizeMore = c.prize_text && (c.prize_total_vnd || prizeShort !== c.prize_text.replace(/^[\s-]+/, "").trim());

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
                {timeline.map((t, i) => (
                  <li key={i} id={hasForms && t.field === registrationField ? "entry-forms" : undefined}
                    tabIndex={hasForms && t.field === registrationField ? -1 : undefined} className="relative scroll-mt-24 pb-4 last:pb-0">
                    <span aria-hidden className={`absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 ${t.strong ? "border-brand bg-brand" : "border-line-strong bg-surface"}`} />
                    {t.date && <p className="tabular text-[13px] text-ink-3">{t.date}</p>}
                    <p className={`text-[15px] ${t.strong ? "font-semibold" : ""}`}>
                      {t.label}
                      {t.extra && <span className="ml-2 text-[13px] font-normal text-ink-3">{t.extra}</span>}
                    </p>
                    {hasForms && t.field === registrationField && (
                      <ul aria-label="Biểu mẫu đăng ký" className="mt-2 space-y-1.5 text-sm">
                        {c.entry_forms.map((form) => (
                          <li key={form.url}><EntryFormLink form={form} slug={c.slug} /></li>
                        ))}
                      </ul>
                    )}
                    {t.instructions && <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{t.instructions}</p>}
                    {t.resource && <a className="link text-sm" href={t.resource} target="_blank" rel="noopener noreferrer">Mở tài liệu của mốc này</a>}
                    {/* The deadline is marked in the key facts already. */}
                    {t.field && t.field !== "registration_deadline" && c.conflicts.includes(t.field) && (
                      <a href={`#field-${t.field}`} className="mt-0.5 inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
                        <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> Các nguồn ghi khác nhau
                      </a>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {(tiers.length > 0 || prizeMore || c.deliverables || c.judging_criteria) && (
            <section aria-labelledby="details" className="space-y-4">
              <SectionTitle id="details">{c.deliverables || c.judging_criteria ? (prizeMore || tiers.length ? "Giải thưởng và yêu cầu bài thi" : "Yêu cầu bài thi") : "Giải thưởng"}</SectionTitle>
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

function Detail({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-[13px] text-ink-3">{label}</p>
      <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{text.replace(/\s+-\s+/g, "\n- ").trim()}</p>
    </div>
  );
}
