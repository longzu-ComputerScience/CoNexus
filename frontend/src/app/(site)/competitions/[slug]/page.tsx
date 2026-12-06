import { AlertTriangle, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { StatusLabel } from "@/components/competition-card";
import { PosterHeader } from "@/components/cover-image";
import { CompetitionActions } from "@/components/hub/actions";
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
  return serverGet<CompetitionDetail>(`/api/competitions/${encodeURIComponent(decodeURIComponent(slug))}`);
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
  const timeline = [
    c.opens_on && { field: "registration_opens_on", label: "Mở đăng ký", date: formatDate(c.opens_on) },
    c.deadline && { field: "registration_deadline", label: "Hạn đăng ký", date: formatDeadline(c.deadline), strong: true },
    ...c.rounds.map((r) => ({
      field: "",
      label: r.name,
      date: r.starts_on && r.ends_on && r.starts_on !== r.ends_on ? `${formatDate(r.starts_on)} – ${formatDate(r.ends_on)}` : formatDate(r.ends_on ?? r.starts_on),
      extra: [r.mode !== "unknown" ? MODE_LABEL[r.mode] : null, r.location].filter(Boolean).join(" · ") || undefined,
    })),
    !c.rounds.length && c.event_ends_on && { field: "event_ends_on", label: "Kết thúc", date: formatDate(c.event_ends_on) },
  ].filter(Boolean) as { field: string; label: string; date: string; strong?: boolean; extra?: string }[];
  const critical = c.conflicts.filter((f) => CRITICAL.includes(f));
  const prizeShort = prizeHeadline(c.prize_text);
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
          <EligibilityPanel competition={c} />

          {timeline.length > 0 && (
            <section aria-labelledby="timeline">
              <SectionTitle id="timeline">Thời gian</SectionTitle>
              <ol className="relative border-l border-line pl-5">
                {timeline.map((t, i) => (
                  <li key={i} className="relative pb-4 last:pb-0">
                    <span aria-hidden className={`absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 ${t.strong ? "border-brand bg-brand" : "border-line-strong bg-surface"}`} />
                    <p className="tabular text-[13px] text-ink-3">{t.date}</p>
                    <p className={`text-[15px] ${t.strong ? "font-semibold" : ""}`}>
                      {t.label}
                      {t.extra && <span className="ml-2 text-[13px] font-normal text-ink-3">{t.extra}</span>}
                    </p>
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

          {(prizeMore || c.deliverables || c.judging_criteria) && (
            <section aria-labelledby="details" className="space-y-4">
              <SectionTitle id="details">Giải thưởng và yêu cầu bài thi</SectionTitle>
              {prizeMore && <Detail label="Giải thưởng" text={c.prize_text!} />}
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
