"use client";

import * as Popover from "@radix-ui/react-popover";
import { AlertTriangle, ArrowUpRight, FileSearch } from "lucide-react";

import { SectionTitle } from "@/components/ui";
import { FIELD_LABEL, formatDateTime, formatDeadline, formatFieldValue, formatVND, MODE_LABEL, teamSize } from "@/lib/format";
import type { CompetitionDetail, ProvenanceEntry } from "@/lib/types";

const METHOD_LABEL: Record<string, string> = {
  "rules-v1": "Trích xuất tự động theo quy tắc",
  jsonld: "Dữ liệu có cấu trúc trên trang nguồn",
  manual: "Nhập bởi người quản lý",
};
const ORIGIN_LABEL: Record<string, string> = {
  extracted: "Tự động", organizer: "Ban tổ chức", moderator: "Người kiểm duyệt", community: "Cộng đồng",
};

function Provenance({ field, entries }: { field: string; entries: ProvenanceEntry[] }) {
  const conflict = entries.some((e) => e.state === "conflict");
  return (
    <Popover.Root>
      <Popover.Trigger
        className={`ml-1.5 inline-flex shrink-0 items-center rounded p-0.5 align-middle ${conflict ? "text-accent" : "text-ink-3 hover:text-ink"}`}
        aria-label={`Nguồn của trường ${FIELD_LABEL[field] ?? field}${conflict ? " (có mâu thuẫn)" : ""}`}
      >
        {conflict ? <AlertTriangle className="size-3.5" /> : <FileSearch className="size-3.5" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="left" align="start" sideOffset={8} collisionPadding={16} className="z-50 w-[min(22rem,calc(100vw-32px))] rounded-md border border-line bg-surface p-3 text-[13px] shadow-pop animate-in">
          <p className="font-medium text-ink">{FIELD_LABEL[field] ?? field}</p>
          {conflict && <p className="mt-1 text-accent">Các nguồn đang đưa ra giá trị khác nhau.</p>}
          <ul className="mt-2 space-y-3">
            {entries.map((e) => (
              <li key={e.id} className="border-t border-line pt-2 first:border-0 first:pt-0">
                <p className="font-medium text-ink">
                  {formatFieldValue(field, e.value)}
                  {e.state === "conflict" && <span className="ml-1.5 font-normal text-accent">· mâu thuẫn</span>}
                </p>
                {e.evidence && <blockquote className="mt-1 border-l-2 border-line-strong pl-2 text-ink-2">“{e.evidence}”</blockquote>}
                <p className="mt-1 text-ink-3">
                  {ORIGIN_LABEL[e.origin] ?? e.origin} · {METHOD_LABEL[e.method] ?? e.method} · {formatDateTime(e.retrieved_at)}
                </p>
                {e.source?.url && (
                  <a href={e.source.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-brand-ink hover:underline">
                    <span className="line-clamp-1">{e.source.title ?? e.source.url}</span> <ArrowUpRight className="size-3 shrink-0" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function FactList({ competition: c }: { competition: CompetitionDetail }) {
  const p = c.provenance;
  const rows: { field: string; label: string; value: string | null }[] = [
    { field: "registration_deadline", label: "Hạn đăng ký", value: c.deadline ? formatDeadline(c.deadline) : null },
    { field: "team_size", label: "Quy mô đội", value: teamSize(c.team_min, c.team_max) },
    { field: "participation_mode", label: "Hình thức", value: c.participation_mode !== "unknown" ? MODE_LABEL[c.participation_mode] : null },
    { field: "venue_city", label: "Địa điểm", value: [c.venue_detail, c.venue_city].filter(Boolean).join(", ") || null },
    { field: "cross_university", label: "Đội liên trường", value: c.cross_university === "unknown" ? null : formatFieldValue("cross_university", c.cross_university) },
    { field: "fee_vnd", label: "Lệ phí", value: c.fee_vnd !== null ? formatVND(c.fee_vnd) : c.fee_text },
    { field: "prize_total_vnd", label: "Tổng giải thưởng", value: formatVND(c.prize_total_vnd) },
    { field: "organizer_name", label: "Tổ chức bởi", value: c.organizer },
  ];
  const entriesOf = (field: string) => p[field] ?? (field === "venue_city" ? p.venue_detail : undefined) ?? [];
  // A field the sources do not state gets no row of its own (a column of "unknown" buries what is known), unless
  // there is something to inspect: a conflict or a candidate value.
  const shown = rows.filter((r) => r.value || entriesOf(r.field).length > 0);
  const missing = rows.filter((r) => !shown.includes(r));
  return (
    <section aria-labelledby="facts">
      <SectionTitle id="facts">Thông tin chính</SectionTitle>
      <dl className="divide-y divide-line rounded-lg border border-line bg-surface px-3.5">
        {shown.map((r) => {
          const entries = entriesOf(r.field);
          return (
            <div key={r.field} className="grid grid-cols-[7.5rem_1fr] gap-3 py-2.5 text-[14px]">
              <dt className="text-ink-3">{r.label}</dt>
              <dd className="min-w-0">
                {r.value ? <span className="text-ink">{r.value}</span> : <span className="text-ink-3">Chưa xác định</span>}
                {entries.length > 0 && <Provenance field={r.field} entries={entries} />}
              </dd>
            </div>
          );
        })}
        {missing.length > 0 && (
          <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2.5 text-[14px]">
            <dt className="text-ink-3">Nguồn chưa nêu</dt>
            <dd className="text-ink-2">{missing.map((r) => r.label.toLowerCase()).join(", ")}</dd>
          </div>
        )}
      </dl>
      <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
        Biểu tượng <FileSearch className="inline size-3" aria-hidden /> cho biết câu trích dẫn, nguồn và cách lấy từng thông tin.
        CoNexus không tự suy đoán điều nguồn không nêu. Hãy hỏi ban tổ chức nếu điều đó quan trọng với bạn.
      </p>
    </section>
  );
}
