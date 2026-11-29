import clsx from "clsx";
import { CalendarClock, MapPin, Trophy, Users } from "lucide-react";
import Link from "next/link";

import { CATEGORY_LABEL, formatDeadline, formatVND, MODE_LABEL, relativeDeadline, STATUS_LABEL, teamSize, timeAgo } from "@/lib/format";
import type { CompetitionCard, CompetitionStatus } from "@/lib/types";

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

export function StatusLabel({ status, className }: { status: CompetitionStatus; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5 text-[13px] font-medium", STATUS_TONE[status], className)}>
      <span
        aria-hidden
        className={clsx(
          "size-1.5 rounded-full",
          status === "open" ? "bg-good" : status === "closing_soon" || status === "postponed" ? "bg-accent" : status === "cancelled" ? "bg-bad" : status === "upcoming" ? "bg-brand" : "bg-line-strong",
        )}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

const UNCONFIRMED_LABEL: Record<string, string> = {
  location: "chưa rõ địa điểm/hình thức",
  team_size: "chưa rõ quy mô đội",
  fee: "chưa rõ lệ phí",
};

export function CompetitionRow({ c }: { c: CompetitionCard }) {
  const rel = relativeDeadline(c.deadline);
  const size = teamSize(c.team_min, c.team_max);
  const prize = formatVND(c.prize_total_vnd);
  const where = c.participation_mode === "unknown" ? c.venue_city : [MODE_LABEL[c.participation_mode], c.venue_city].filter(Boolean).join(" · ");
  const unconfirmed = (c.unconfirmed ?? []).filter((u) => u !== "deadline").map((u) => UNCONFIRMED_LABEL[u]).filter(Boolean);
  return (
    <article className="group relative py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusLabel status={c.status} />
        <span className="tabular inline-flex items-center gap-1.5 text-[13px] text-ink-2">
          <CalendarClock className="size-3.5 text-ink-3" aria-hidden />
          {c.deadline ? <>Hạn {formatDeadline(c.deadline)}</> : <span className="text-ink-3">Chưa xác định hạn đăng ký</span>}
          {rel && (c.status === "open" || c.status === "closing_soon") && <span className="text-ink-3">· {rel}</span>}
        </span>
      </div>
      <h3 className="mt-1.5 text-[16px] font-semibold leading-snug text-ink">
        <Link href={`/competitions/${c.slug}`} className="after:absolute after:inset-0 group-hover:underline decoration-1 underline-offset-4">
          {c.title}
        </Link>
      </h3>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-2">
        {c.organizer && <span className="max-w-[28rem] truncate">{c.organizer}</span>}
        {where && (
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3.5 text-ink-3" aria-hidden /> {where}
          </span>
        )}
        {size && (
          <span className="inline-flex items-center gap-1">
            <Users className="size-3.5 text-ink-3" aria-hidden /> {size}
          </span>
        )}
        {prize && c.prize_total_vnd ? (
          <span className="inline-flex items-center gap-1">
            <Trophy className="size-3.5 text-ink-3" aria-hidden /> {prize}
          </span>
        ) : null}
        {c.fee_vnd === 0 && <span>Miễn phí</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink-3">
        {c.categories.map((k) => (
          <span key={k} className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-ink-2">{CATEGORY_LABEL[k] ?? k}</span>
        ))}
        {(c.teams_recruiting ?? 0) > 0 && (
          <span className="font-medium text-brand-ink">{c.teams_recruiting} đội đang tuyển</span>
        )}
        {(c.pool_size ?? 0) > 0 && <span>{c.pool_size} người đang tìm đội</span>}
        {unconfirmed.length > 0 && <span className="text-accent">Cần kiểm tra: {unconfirmed.join(", ")}</span>}
        <span className="ml-auto hidden sm:inline">
          {c.verification === "organizer_verified" ? "Ban tổ chức xác nhận" : c.data_origin === "ingested" ? "Tổng hợp tự động" : "Đóng góp"}
          {c.last_checked_at && ` · kiểm tra ${timeAgo(c.last_checked_at)}`}
        </span>
      </div>
      {c.reasons && c.reasons.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[13px] text-ink-2">
          {c.reasons.slice(0, 3).map((r) => (
            <li key={r} className="flex gap-2"><span className="text-brand" aria-hidden>•</span>{r}</li>
          ))}
        </ul>
      )}
    </article>
  );
}
