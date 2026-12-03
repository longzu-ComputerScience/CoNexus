import { ArrowUpRight, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CompetitionActions } from "@/components/hub/actions";
import { EligibilityPanel } from "@/components/hub/eligibility";
import { FactList } from "@/components/hub/facts";
import { TeammateTabs } from "@/components/hub/teammates";
import { StatusLabel } from "@/components/competition-card";
import { PosterHeader } from "@/components/cover-image";
import { Badge, Note, SectionTitle } from "@/components/ui";
import {
  CATEGORY_LABEL,
  FIELD_LABEL,
  formatDate,
  formatDeadline,
  formatFieldValue,
  MODE_LABEL,
  relativeDeadline,
  timeAgo,
} from "@/lib/format";
import { RoleSection } from "@/components/hub/role-coverage";
import { serverGet } from "@/lib/server-api";
import type { CompetitionDetail } from "@/lib/types";

async function load(slug: string) {
  return serverGet<CompetitionDetail>(`/api/competitions/${encodeURIComponent(decodeURIComponent(slug))}`);
}

export async function generateMetadata(props: PageProps<"/competitions/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const c = await load(slug).catch(() => null);
  if (!c) return { title: "Không tìm thấy cuộc thi" };
  return { title: c.title, description: c.summary ?? undefined };
}

const CHANGE_LABEL: Record<string, string> = {
  deadline_extended: "Gia hạn đăng ký", deadline_moved_earlier: "Hạn đăng ký sớm hơn", venue_changed: "Đổi địa điểm",
  mode_changed: "Đổi hình thức thi", team_size_changed: "Đổi quy mô đội", rules_changed: "Cập nhật thể lệ",
  cancelled: "Cuộc thi bị hủy", postponed: "Tạm hoãn", field_updated: "Cập nhật thông tin",
};

export default async function CompetitionPage(props: PageProps<"/competitions/[slug]">) {
  const { slug } = await props.params;
  const c = await load(slug);
  if (!c) notFound();
  const rel = relativeDeadline(c.deadline);
  const timeline = [
    c.opens_on && { label: "Mở đăng ký", date: formatDate(c.opens_on), raw: c.opens_on },
    c.deadline && { label: "Hạn đăng ký", date: formatDeadline(c.deadline), raw: c.deadline.date, strong: true },
    ...c.rounds.map((r) => ({
      label: r.name,
      date: r.starts_on && r.ends_on && r.starts_on !== r.ends_on ? `${formatDate(r.starts_on)} – ${formatDate(r.ends_on)}` : formatDate(r.ends_on ?? r.starts_on),
      raw: r.starts_on ?? r.ends_on ?? "",
      extra: r.mode !== "unknown" ? MODE_LABEL[r.mode] : undefined,
    })),
    !c.rounds.length && c.event_ends_on && { label: "Kết thúc", date: formatDate(c.event_ends_on), raw: c.event_ends_on },
  ].filter(Boolean) as { label: string; date: string; raw: string; strong?: boolean; extra?: string }[];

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
          <span className="tabular text-[13px] text-ink-2">
            {c.deadline ? <>Hạn đăng ký {formatDeadline(c.deadline)}</> : "Chưa xác định hạn đăng ký"}
            {rel && <span className="text-ink-3"> · {rel}</span>}
          </span>
          {c.verification === "organizer_verified" && <Badge tone="brand">Ban tổ chức xác nhận</Badge>}
        </div>
        <h1 className="mt-2 max-w-4xl text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">{c.title}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-ink-2">
          {c.organizer && <span>{c.organizer}</span>}
          {c.categories.map((k) => (
            <span key={k} className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-[12px]">{CATEGORY_LABEL[k] ?? k}</span>
          ))}
        </p>
        </PosterHeader>
      </header>

      {c.publication_state === "disputed" && (
        <Note tone="warn" className="mt-5" title="Một số thông tin đang có mâu thuẫn giữa các nguồn">
          Các trường {c.conflicts.map((f) => FIELD_LABEL[f] ?? f).join(", ")} đang chờ người kiểm duyệt xác nhận. Hãy đối chiếu với
          nguồn chính thức trước khi đăng ký.
        </Note>
      )}
      {c.status === "cancelled" && <Note tone="bad" className="mt-5" title="Cuộc thi đã bị hủy theo thông báo mới nhất." />}

      {/* Phones read top to bottom: the key facts come right after the header, sources at the very end. Wide screens
          keep both in the right column. */}
      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr]">
        <aside className="space-y-4 lg:col-start-2 lg:row-start-1" aria-label="Thông tin chính">
          <FactList competition={c} />
        </aside>
        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <section aria-labelledby="overview">
            <SectionTitle id="overview">Tổng quan</SectionTitle>
            {c.summary && <p className="text-[15px] leading-relaxed text-ink">{c.summary}</p>}
            {c.target_participants && (
              <div className="mt-3">
                <p className="text-[13px] font-medium text-ink-3">Đối tượng tham gia (theo nguồn)</p>
                <p className="mt-0.5 text-[14px] leading-relaxed text-ink-2">{c.target_participants}</p>
              </div>
            )}
            {c.prize_text && (
              <div className="mt-3">
                <p className="text-[13px] font-medium text-ink-3">Giải thưởng</p>
                <p className="mt-0.5 text-[14px] text-ink-2">{c.prize_text}</p>
              </div>
            )}
            <p className="mt-4 text-[13px] text-ink-3">
              Tóm tắt do CoNexus viết từ các trường thông tin đã trích xuất. Thể lệ đầy đủ ở{" "}
              {c.official_url || c.sources[0] ? (
                <a className="link" href={c.official_url ?? c.sources[0].url} target="_blank" rel="noopener noreferrer">nguồn gốc</a>
              ) : "nguồn gốc"}
              .
            </p>
          </section>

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
                  </li>
                ))}
              </ol>
            </section>
          )}

          {(c.suggested_roles.length > 0 || c.skill_requirements.some((s) => s.origin === "official") || c.me?.team) && (
            <section aria-labelledby="roles">
              <SectionTitle id="roles">Vai trò và kỹ năng nên có trong đội</SectionTitle>
              <RoleSection competition={c} />
            </section>
          )}

          <TeammateTabs competition={c} />
        </div>

        <aside className="space-y-8 lg:col-start-2 lg:row-start-2" aria-label="Nguồn và thay đổi">
          <section aria-labelledby="sources">
            <SectionTitle id="sources">Nguồn</SectionTitle>
            {c.sources.length === 0 && <p className="text-sm text-ink-3">Thông tin do ban tổ chức hoặc cộng đồng cung cấp.</p>}
            <ul className="space-y-2.5">
              {c.sources.map((s) => (
                <li key={s.url} className="text-[13px]">
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="group inline-flex items-start gap-1 text-ink hover:text-brand-ink">
                    <span className="line-clamp-2">{s.title ?? s.url}</span>
                    <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-ink-3 group-hover:text-brand-ink" aria-hidden />
                  </a>
                  <p className="text-ink-3">
                    {s.source_name} · {s.reliability === "official" ? "nguồn chính thức" : s.reliability === "aggregator" ? "trang tổng hợp" : s.reliability === "semi_official" ? "đơn vị liên quan" : "cộng đồng"}
                    {s.fetched_at && <> · đọc {timeAgo(s.fetched_at)}</>}
                  </p>
                </li>
              ))}
            </ul>
            {c.last_checked_at && <p className="mt-3 text-[12px] text-ink-3">Kiểm tra lần cuối {timeAgo(c.last_checked_at)}.</p>}
          </section>
          {c.changes.length > 0 && (
            <section aria-labelledby="changes">
              <SectionTitle id="changes">Thay đổi gần đây</SectionTitle>
              <ul className="space-y-2.5 text-[13px]">
                {c.changes.map((ch, i) => (
                  <li key={i}>
                    <p className="font-medium text-ink">{CHANGE_LABEL[ch.kind] ?? ch.kind}</p>
                    <p className="text-ink-2">
                      {formatFieldValue(ch.field, ch.old)} → {formatFieldValue(ch.field, ch.new)}
                    </p>
                    <p className="text-ink-3">{timeAgo(ch.detected_at)}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
