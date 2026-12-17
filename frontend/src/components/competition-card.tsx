import clsx from "clsx";
import { BadgeCheck, MapPin, Trophy, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { CATEGORY_LABEL, daysUntil, formatDate, formatVND, MODE_LABEL, relativeDeadline, STATUS_LABEL, teamSize, timeAgo, todayVN } from "@/lib/format";
import { teammatesHref } from "@/lib/registration";
import type { CompetitionCard as Card, CompetitionStatus } from "@/lib/types";
import { posterMorphName } from "@/lib/motion";
import { askable } from "./assistant/ask";
import { Mark } from "./brand";
import { PosterBand, PosterThumb } from "./cover-image";
import { IntentLink } from "./intent-link";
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

/** A competition's poster as a small square beside its name: filled, since at this size it is recognised, not read. */
export function CompetitionThumb({ c, className }: { c: Pick<Card, "image">; className?: string }) {
  if (c.image) return <div aria-hidden className={clsx("shrink-0", className)}><PosterThumb image={c.image} className="size-full [&_img]:object-cover" /></div>;
  return (
    <div aria-hidden className={clsx("grid shrink-0 place-items-center rounded-md bg-gradient-to-br from-brand-soft to-surface-2", className)}>
      <Mark title="" className="size-1/2 opacity-60" />
    </div>
  );
}

const UNCONFIRMED_LABEL: Record<string, string> = {
  location: "địa điểm/hình thức",
  team_size: "quy mô đội",
  fee: "lệ phí",
};

/** Sources are re-checked daily; only a stale check is worth a line on the card. */
const STALE_DAYS = 14;

/** The registration deadline as a calendar tile: the one fact a student scans the grid for. */
function DeadlineTile({ c }: { c: Card }) {
  const live = c.status === "open" || c.status === "closing_soon";
  const tone =
    c.status === "closing_soon" ? "bg-accent-soft text-accent-ink" : live ? "bg-brand-soft text-brand-ink" : "bg-surface-2 text-ink-3";
  if (!c.deadline) {
    return (
      <div aria-hidden className="grid size-12 shrink-0 place-items-center rounded-md border border-dashed border-line-strong text-[11px] leading-tight text-ink-3">
        <span className="text-center">Chưa<br />rõ hạn</span>
      </div>
    );
  }
  const [, m, d] = c.deadline.date.split("-");
  return (
    <div aria-hidden className={clsx("flex size-12 shrink-0 flex-col items-center justify-center rounded-md leading-none", tone)}>
      <span className="text-[10px] font-medium uppercase tracking-wide">Thg {Number(m)}</span>
      <span className="tabular mt-0.5 text-[20px] font-semibold">{d}</span>
    </div>
  );
}

/** Day and month, plus the year when it is not this year. */
function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}${y !== todayVN().slice(0, 4) ? `/${y}` : ""}`;
}

/** When a past day was: how long ago within a year, the year beyond that. */
function ago(iso: string, days: number): string {
  if (days < 1) return "hôm nay";
  if (days < 31) return `${days} ngày trước`;
  if (days < 365) return `${Math.round(days / 30)} tháng trước`;
  return `năm ${iso.slice(0, 4)}`;
}

/** The line under the status. The tile shows the deadline's day and month and the status label says where
 *  registration stands, so the line says what neither can: while registration is live, the time of day and how long
 *  is left; before it opens, when it opens; after it closes, how long ago, or when the event ended. The full deadline
 *  is always read out (the tile is hidden from assistive technology). */
function DeadlineLine({ c }: { c: Card }) {
  if (!c.deadline) {
    return <>{c.status === "upcoming" && c.opens_on ? `Mở đăng ký ${shortDate(c.opens_on)}` : "Chưa rõ hạn đăng ký"}</>;
  }
  const { date, time } = c.deadline;
  const left = daysUntil(date);
  const year = date.slice(0, 4) !== todayVN().slice(0, 4) ? `năm ${date.slice(0, 4)}` : null;
  let parts: (string | null)[];
  if (c.status === "open" || c.status === "closing_soon") {
    parts = [time ? `Hạn ${time}` : null, relativeDeadline(c.deadline), year];
  } else if (c.status === "upcoming") {
    parts = c.opens_on ? [`Mở đăng ký ${shortDate(c.opens_on)}`] : [time ? `Hạn ${time}` : null, year];
  } else if (c.status === "ended" && c.event_ends_on) {
    parts = [`Kết thúc ${shortDate(c.event_ends_on)}`];
  } else if (left < 0 && (c.status === "closed" || c.status === "ended")) {
    parts = [`Đóng đăng ký ${ago(date, -left)}`];
  } else {
    parts = [];
  }
  const visible = parts.filter(Boolean).join(" · ") || `Hạn ${shortDate(date)}`;
  return (
    <>
      <span className="sr-only">{`Hạn đăng ký ${time ? `${time} ` : ""}${formatDate(date)}. `}</span>
      <span aria-hidden>{visible}</span>
    </>
  );
}

/** What a card shows in its poster frame when there is no poster, or it did not load: the frame keeps its size, so
 *  the rest of the card stays level with its neighbours. Decorative; the card's title says what it is. */
function NoPoster({ failed }: { failed?: boolean }) {
  return (
    <div aria-hidden className="flex size-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-brand-soft to-surface-2 text-ink-3">
      <Mark title="" className="size-9 opacity-50" />
      <span className="text-[12.5px]">{failed ? "Không tải được poster" : "Chưa có poster"}</span>
    </div>
  );
}

/**
 * morph: this card's poster moves into the competition page's header on opening (unique names: one list per page).
 * frame (Discover): every card keeps a poster frame of the same height, with a stand-in when there is no poster or it
 * fails to load, so in a grid the frame, status, deadline and title start at the same height across a row; the poster
 * frame also opens the card. Without it a card with no poster starts with its status and only the text area opens it.
 */
export function CompetitionCard({ c, priority, morph, frame, children }: { c: Card; priority?: boolean; morph?: boolean; frame?: boolean; children?: ReactNode }) {
  const size = teamSize(c.team_min, c.team_max, c.solo_allowed);
  const prize = c.prize_total_vnd ? formatVND(c.prize_total_vnd) : null;
  const where = c.participation_mode === "unknown" ? c.venue_city : [MODE_LABEL[c.participation_mode], c.venue_city].filter(Boolean).join(" · ");
  const unconfirmed = (c.unconfirmed ?? []).map((u) => UNCONFIRMED_LABEL[u]).filter(Boolean);
  const teams = c.teams_recruiting ?? 0;
  const pool = c.pool_size ?? 0;
  const stale = c.last_checked_at && daysUntil(c.last_checked_at.slice(0, 10)) <= -STALE_DAYS;
  const verified = c.verification === "organizer_verified";
  const href = `/competitions/${c.slug}`;
  const teammates = teammatesHref(c);
  const seeking = (teams > 0 || pool > 0) && teammates.section;
  const footer = seeking || verified || stale || unconfirmed.length > 0;

  return (
    <article
      {...askable({ kind: "competition", slug: c.slug, title: c.title, lines: [[STATUS_LABEL[c.status], c.deadline && (c.status === "open" || c.status === "closing_soon") && relativeDeadline(c.deadline), size].filter(Boolean).join(" · ")] })}
      className={clsx(
        "group relative flex h-full flex-col overflow-hidden rounded-lg border border-line bg-surface",
        "transition-[border-color,box-shadow,translate] duration-200 ease-(--motion-ease-out) hover:-translate-y-1 hover:border-line-strong hover:shadow-pop has-[[data-loading]]:border-brand",
        "has-[.card-link:focus-visible]:outline-2 has-[.card-link:focus-visible]:outline-offset-2 has-[.card-link:focus-visible]:outline-[color:var(--focus)]",
      )}
    >
      {c.image ? (
        <PosterBand
          image={c.image}
          priority={priority}
          morph={morph ? posterMorphName(c.slug) : undefined}
          fallback={frame ? <NoPoster failed /> : undefined}
          className={clsx(frame ? "h-40 shrink-0" : "h-32", "border-b border-line")}
        />
      ) : (
        frame && <div data-card-frame className="h-40 shrink-0 overflow-hidden border-b border-line"><NoPoster /></div>
      )}
      {/* With a frame this is not positioned, so the title link's stretched area and its pending bar take the whole
          card, poster frame included; without one they stay within the text area. */}
      <div className={clsx(!frame && "relative", "flex flex-1 flex-col p-4")}>
        <div>
        <div className="flex items-center gap-3">
          <DeadlineTile c={c} />
          <div className="min-w-0">
            <p className="flex items-center gap-2">
              <StatusLabel status={c.status} />
              {c.is_new && <span className="rounded-sm bg-brand-soft px-1.5 text-[12px] font-medium leading-5 text-brand-ink">Mới</span>}
            </p>
            <p className="tabular mt-0.5 truncate text-[13px] text-ink-2"><DeadlineLine c={c} /></p>
          </div>
        </div>
        <h3 className="mt-3 line-clamp-3 text-[16px] font-semibold leading-snug text-ink">
          <IntentLink href={href} data-own-pending className="card-link after:absolute after:inset-0 focus-visible:outline-none group-hover:underline decoration-1 underline-offset-4">
            {c.title}
            <LinkPending wait="Đang mở cuộc thi…" />
          </IntentLink>
        </h3>
        {!c.image && c.has_overview && c.summary && <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink-2">{c.summary}</p>}
        {c.organizer && <p className="mt-1 line-clamp-1 text-[13px] text-ink-2" title={c.organizer}>{c.organizer}</p>}
        </div>
        {(where || size || prize || c.fee_vnd === 0) && (
          <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink-2">
            {where && <li className="inline-flex min-w-0 items-center gap-1"><MapPin className="size-3.5 shrink-0 text-ink-3" aria-hidden />{where}</li>}
            {size && <li className="inline-flex items-center gap-1"><Users className="size-3.5 shrink-0 text-ink-3" aria-hidden />{size}</li>}
            {prize && <li className="inline-flex items-center gap-1"><Trophy className="size-3.5 shrink-0 text-ink-3" aria-hidden />{prize}</li>}
            {c.fee_vnd === 0 && <li>Miễn phí</li>}
          </ul>
        )}
        {children}
        {c.categories.length > 0 && (
          <p className="mt-auto flex flex-wrap gap-1.5 pt-3 text-[12px]">
            {c.categories.slice(0, 3).map((k) => (
              <span key={k} className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-ink-2">{CATEGORY_LABEL[k] ?? k}</span>
            ))}
          </p>
        )}
      </div>
      {footer && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2.5 text-[12.5px]">
          {seeking && (
            // A real link above the card's stretched link, not nested inside it. Not for an individual-only
            // competition: its page has no teammates section (the card itself still opens the page).
            <Link href={teammates.href} className="relative z-10 font-medium text-brand-ink hover:underline underline-offset-4">
              {[teams > 0 && `${teams} đội đang tuyển`, pool > 0 && `${pool} người tìm đội`].filter(Boolean).join(" · ")}
            </Link>
          )}
          {unconfirmed.length > 0 && <span className="text-ink-3">Chưa công bố {unconfirmed.join(", ")}</span>}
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
