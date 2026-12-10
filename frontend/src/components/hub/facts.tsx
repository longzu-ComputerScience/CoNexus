import { AlertTriangle } from "lucide-react";

import { SectionTitle } from "@/components/ui";
import { formatDeadline, formatVND, MODE_LABEL, teamSize } from "@/lib/format";
import type { CompetitionDetail } from "@/lib/types";

/** First prize line of a free-text prize description, short enough for a fact row. */
export function prizeHeadline(text: string | null): string | null {
  if (!text) return null;
  const first = text.split(/\n|(?:^|\s)-\s/).map((s) => s.trim()).find(Boolean) ?? "";
  return first.length > 70 ? `${first.slice(0, 68).trimEnd()}…` : first || null;
}

/** The prize in a few words: the total when stated, else the top prize's value from the breakdown, else the text. */
function prizeFact(c: CompetitionDetail): string | null {
  if (c.prize_total_vnd) return `Tổng ${formatVND(c.prize_total_vnd)}`;
  if (c.prize_breakdown?.total) return `Tổng ${c.prize_breakdown.total}`;
  const top = c.prize_breakdown?.tiers.find((t) => t.value);
  if (top) return `${top.name}: ${top.value}`;
  return prizeHeadline(c.prize_text);
}

type Row ={ field: string; label: string; value: string | null; required?: boolean };

/**
 * The facts a student decides on, in that order. Fields everyone asks about (deadline, format, team size, fee) say
 * "Chưa công bố" when the sources do not state them; the others are left out. Evidence and disagreements between
 * sources live in one place, "Nguồn và thể lệ"; a disputed field here only links there.
 */
export function KeyFacts({ competition: c }: { competition: CompetitionDetail }) {
  const venue = [c.venue_detail, c.venue_city].filter(Boolean).join(", ") || null;
  const rows: Row[] = [
    { field: "registration_deadline", label: "Hạn đăng ký", value: c.deadline ? formatDeadline(c.deadline) : null, required: true },
    { field: "participation_mode", label: "Hình thức", value: c.participation_mode !== "unknown" ? MODE_LABEL[c.participation_mode] : null, required: true },
    { field: "venue_city", label: "Địa điểm", value: c.participation_mode === "online" ? null : venue },
    { field: "team_size", label: "Quy mô đội", value: teamSize(c.team_min, c.team_max, c.solo_allowed), required: true },
    { field: "cross_university", label: "Đội liên trường", value: c.cross_university === "allowed" ? "Được phép" : c.cross_university === "same_institution_only" ? "Chỉ cùng trường" : null },
    { field: "fee_vnd", label: "Lệ phí", value: c.fee_vnd !== null ? formatVND(c.fee_vnd) : c.fee_text, required: true },
    { field: "prize_total_vnd", label: "Giải thưởng", value: prizeFact(c) },
  ];
  const disputed = new Map(c.conflicts.map((f) => [f === "venue_detail" ? "venue_city" : f === "fee_text" ? "fee_vnd" : f === "prize_text" ? "prize_total_vnd" : f, f]));
  const shown = rows.filter((r) => r.value || r.required || disputed.has(r.field));
  return (
    <section aria-labelledby="facts">
      <SectionTitle id="facts">Thông tin chính</SectionTitle>
      <dl className="divide-y divide-line rounded-lg border border-line bg-surface px-3.5">
        {shown.map((r) => (
          <div key={r.field} className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-3 py-2.5 text-[14px]">
            <dt className="text-ink-3">{r.label}</dt>
            <dd className="wrap-anywhere">
              {r.value ? <span className="text-ink">{r.value}</span> : <span className="text-ink-3">Chưa rõ</span>}
              {disputed.has(r.field) && (
                <a href={`#field-${disputed.get(r.field)}`} className="mt-0.5 flex items-center gap-1 text-[13px] text-accent hover:underline">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> Các nguồn ghi khác nhau
                </a>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
