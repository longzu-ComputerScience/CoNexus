import clsx from "clsx";
import { BadgeCheck, MapPin, Trophy, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { CATEGORY_LABEL, daysUntil, formatDate, formatDeadline, formatVND, MODE_LABEL, STATUS_LABEL, teamSize, timeAgo } from "@/lib/format";
import type { CompetitionCard as Card, CompetitionStatus } from "@/lib/types";
import { CategoryTags } from "./category-tags";
import { CompetitionCover } from "./competition-cover";
import { PosterThumb } from "./cover-image";
import { LinkPending } from "./link-pending";

const STATUS_TONE: Record<CompetitionStatus, string> = {
  open: "text-good",
  closing_soon: "text-accent",
  upcoming: "text-brand-ink",
  closed: "text-ink-3",
  ended: "text-ink-3",
  unknown: "text-ink-3",
  cancelled: "text-bad",
  postponed: "text-accent",
};

const STATUS_DOT: Record<CompetitionStatus, string> = {
  open: "bg-good",
  closing_soon: "bg-accent",
  upcoming: "bg-brand",
  closed: "bg-line-strong",
  ended: "bg-line-strong",
  unknown: "bg-line-strong",
  cancelled: "bg-bad",
  postponed: "bg-accent",
};

export function StatusLabel({ status, className }: { status: CompetitionStatus; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5 text-[13px] font-medium", STATUS_TONE[status], className)}>
      <span aria-hidden className={clsx("size-1.5 rounded-full", STATUS_DOT[status])} />
      {STATUS_LABEL[status]}
    </span>
  );
}

const UNCONFIRMED_LABEL: Record<string, string> = {
  location: "địa điểm/hình thức",
  team_size: "quy mô đội",
  fee: "lệ phí",
};

/** Sources are re-checked daily; only a stale check is worth a line on the card. */
const STALE_DAYS = 14;

function DeadlineLine({ c }: { c: Card }) {
  if (c.status === "upcoming" && c.opens_on) return <>Mở đăng ký {formatDate(c.opens_on)}</>;
  if (c.deadline) return <>Hạn đăng ký {formatDeadline(c.deadline)}</>;
  if (c.status !== "unknown") return <>Chưa rõ hạn đăng ký</>;
  return null;
}

export function CompetitionCard({ c, priority, cover = false, children }: { c: Card; priority?: boolean; cover?: boolean; children?: ReactNode }) {
  const size = teamSize(c.team_min, c.team_max);
  const prize = c.prize_total_vnd ? formatVND(c.prize_total_vnd) : null;
  const where = c.participation_mode === "unknown" ? c.venue_city : [MODE_LABEL[c.participation_mode], c.venue_city].filter(Boolean).join(" · ");
  const unconfirmed = (c.unconfirmed ?? []).map((u) => UNCONFIRMED_LABEL[u]).filter(Boolean);
  const teams = c.teams_recruiting ?? 0;
  const pool = c.pool_size ?? 0;
  const stale = c.last_checked_at && daysUntil(c.last_checked_at.slice(0, 10)) <= -STALE_DAYS;
  const verified = c.verification === "organizer_verified";
  const href = `/competitions/${c.slug}`;
  const footer = teams > 0 || pool > 0 || verified || stale || unconfirmed.length > 0;

  return (
    <article
      className={clsx(
        "group relative flex h-full flex-col overflow-hidden rounded-lg border border-line bg-surface",
        "transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-pop",
        "has-[.card-link:focus-visible]:outline-2 has-[.card-link:focus-visible]:outline-offset-2 has-[.card-link:focus-visible]:outline-[var(--focus)]",
      )}
    >
      <div className="relative flex flex-1 flex-col px-4 pb-3.5 pt-4">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <StatusLabel status={c.status} />
          {(c.deadline || c.status !== "unknown") && <span className="tabular text-[12.5px] text-ink-2"><DeadlineLine c={c} /></span>}
        </div>
        <h3 className="mt-2.5 line-clamp-3 text-[16px] font-semibold leading-snug text-ink sm:text-[17px]">
          <Link href={href} className="card-link after:absolute after:inset-0 focus-visible:outline-none group-hover:underline decoration-1 underline-offset-4">
            {c.title}
            <LinkPending />
          </Link>
        </h3>
        {c.organizer && <p className="mt-1 line-clamp-1 text-[13px] text-ink-3" title={c.organizer}>{c.organizer}</p>}

        <div className="flex flex-1 items-stretch gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            {c.has_overview && c.summary && <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-ink-2">{c.summary}</p>}
            {(where || size || prize || c.fee_vnd === 0) && (
              <ul className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink-2">
                {where && <li className="inline-flex min-w-0 items-center gap-1"><MapPin className="size-3.5 shrink-0 text-ink-3" aria-hidden /><span className="wrap-anywhere">{where}</span></li>}
                {size && <li className="inline-flex items-center gap-1"><Users className="size-3.5 shrink-0 text-ink-3" aria-hidden />{size}</li>}
                {prize && <li className="inline-flex items-center gap-1"><Trophy className="size-3.5 shrink-0 text-ink-3" aria-hidden />{prize}</li>}
                {c.fee_vnd === 0 && <li>Miễn phí</li>}
              </ul>
            )}
            {children}
            <CategoryTags categories={c.categories.slice(0, 3)} className="mt-auto pt-2.5" />
          </div>
          {c.image ? (
            <PosterThumb key={c.image.thumb_url ?? c.image.url} image={c.image} priority={priority} category={c.categories[0]}
              className="mt-2.5 h-[104px] w-[80px] shrink-0 self-end sm:h-28 sm:w-[88px]" />
          ) : cover && CATEGORY_LABEL[c.categories[0]] && (
            <div role="img" aria-label="Bìa do CoNexus thiết kế" className="mt-2.5 shrink-0 self-end">
              <CompetitionCover category={c.categories[0]} className="h-[76px] w-[70px] sm:h-[84px] sm:w-[78px]" />
            </div>
          )}
        </div>
      </div>
      {footer && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2.5 text-[12.5px]">
          {(teams > 0 || pool > 0) && (
            // A real link above the card's stretched link, not nested inside it.
            <Link href={`${href}#teammates`} className="relative z-10 font-medium text-brand-ink hover:underline underline-offset-4">
              {[teams > 0 && `${teams} đội đang tuyển`, pool > 0 && `${pool} người tìm đội`].filter(Boolean).join(" · ")}
            </Link>
          )}
          {unconfirmed.length > 0 && <span className="text-ink-3">Chưa rõ {unconfirmed.join(", ")}</span>}
          {(verified || stale) && (
            <span className="ml-auto inline-flex items-center gap-1 text-ink-3">
              {verified && <><BadgeCheck className="size-3.5 text-brand" aria-hidden />Ban tổ chức xác nhận</>}
              {!verified && stale && c.last_checked_at && <>Kiểm tra {timeAgo(c.last_checked_at)}</>}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

export function CompetitionCardSkeleton() {
  return (
    <div aria-hidden className="rounded-lg border border-line bg-surface p-4">
      <div className="flex items-center gap-3">
        <div className="skeleton size-12 rounded-md" />
        <div className="flex-1 space-y-1.5"><div className="skeleton h-3 w-24" /><div className="skeleton h-3 w-36" /></div>
      </div>
      <div className="skeleton mt-4 h-4 w-11/12" />
      <div className="skeleton mt-2 h-4 w-2/3" />
      <div className="skeleton mt-3 h-3 w-1/2" />
      <div className="skeleton mt-5 h-3 w-1/3" />
    </div>
  );
}
