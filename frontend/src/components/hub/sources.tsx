import { AlertTriangle, ArrowUpRight, ChevronDown } from "lucide-react";

import { ReportInfoButton } from "@/components/hub/actions";
import { SectionTitle } from "@/components/ui";
import { FIELD_LABEL, formatDate, formatFieldValue, timeAgo } from "@/lib/format";
import { claims, disputedValues, documentLabel, groupSources, RELIABILITY_LABEL } from "@/lib/sources";
import type { CompetitionDetail } from "@/lib/types";

// Fields whose evidence a student may want to check, in reading order. Classification fields (categories,
// disciplines, scope) are CoNexus's own labels and are not listed.
const EVIDENCE_FIELDS = [
  "registration_deadline", "registration_opens_on", "event_starts_on", "event_ends_on", "target_participants",
  "participation_mode", "venue_city", "venue_detail", "team_size", "cross_university", "fee_vnd", "fee_text",
  "prize_total_vnd", "prize_text", "organizer_name", "registration_url", "rules_url",
];
const ORIGIN_SOURCE: Record<string, string> = {
  organizer: "Ban tổ chức cập nhật trên CoNexus",
  moderator: "Người kiểm duyệt CoNexus",
  community: "Thành viên cộng đồng",
};
const CHANGE_LABEL: Record<string, string> = {
  deadline_extended: "Gia hạn đăng ký", deadline_moved_earlier: "Hạn đăng ký sớm hơn", venue_changed: "Đổi địa điểm",
  mode_changed: "Đổi hình thức thi", team_size_changed: "Đổi quy mô đội", rules_changed: "Cập nhật thể lệ",
  cancelled: "Cuộc thi bị hủy", postponed: "Tạm hoãn", field_updated: "Cập nhật thông tin",
};

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function DocLink({ url, title, c }: { url: string; title: string | null; c: CompetitionDetail }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="group inline-flex items-start gap-1 text-ink hover:text-brand-ink">
      <span className="line-clamp-2 break-words">{documentLabel(url, title, c.title)}</span>
      <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-ink-3 group-hover:text-brand-ink" aria-hidden />
    </a>
  );
}

/**
 * Everything about where the information comes from, in one place: the documents grouped by the source that
 * published them, any disagreement between them (always visible), and, on request, the quote behind each field.
 */
export function SourcesAndRules({ competition: c }: { competition: CompetitionDetail }) {
  const titleOf = new Map(c.sources.map((s) => [s.url, s.title]));
  const groups = groupSources(c.sources);
  const manyDocs = c.sources.length > 1;
  const listed = new Set(c.sources.map((s) => s.url));
  const extraLinks = [
    c.official_url && !listed.has(c.official_url) && { label: "Trang chính thức", url: c.official_url },
    c.rules_url && !listed.has(c.rules_url) && c.rules_url !== c.official_url && { label: "Thể lệ", url: c.rules_url },
  ].filter(Boolean) as { label: string; url: string }[];
  const disputed = EVIDENCE_FIELDS.filter((f) => c.conflicts.includes(f));
  const fields = EVIDENCE_FIELDS.filter((f) => !c.conflicts.includes(f) && claims(c.provenance[f]).length > 0);
  const unstated = c.unknown_fields.filter((f) => FIELD_LABEL[f] && f !== "registration_url").map((f) => FIELD_LABEL[f].toLowerCase());

  return (
    <section aria-labelledby="sources" className="scroll-mt-20">
      <SectionTitle id="sources">Nguồn và thể lệ</SectionTitle>

      {disputed.length > 0 && (
        <div className="mb-5 border-l-2 border-accent pl-4">
          <p className="flex items-center gap-2 text-[14px] font-medium text-accent">
            <AlertTriangle className="size-4 shrink-0" aria-hidden /> Các nguồn ghi khác nhau
          </p>
          <ul className="mt-2 space-y-3 text-[14px]">
            {disputed.map((f) => (
              <li key={f} id={`field-${f}`} className="scroll-mt-24">
                <p className="text-ink-2">{FIELD_LABEL[f] ?? f}</p>
                <ul className="mt-1 space-y-1.5">
                  {disputedValues(c.provenance[f]).map((v, i) => (
                    <li key={i}>
                      <span className="font-medium text-ink">{formatFieldValue(f, v.value)}</span>
                      {v.urls.length > 0 && (
                        <span className="text-[13px] text-ink-3">
                          {" "}theo{" "}
                          {v.urls.map((u, j) => (
                            <span key={u}>
                              {j > 0 && ", "}
                              <a href={u} target="_blank" rel="noopener noreferrer" className="link inline-block max-w-full truncate align-bottom sm:max-w-[26rem]" title={documentLabel(u, titleOf.get(u) ?? null, c.title)}>{documentLabel(u, titleOf.get(u) ?? null, c.title)}</a>
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-ink-3">Hãy đối chiếu với văn bản mới nhất của ban tổ chức trước khi đăng ký.</p>
        </div>
      )}

      {c.sources.length === 0 && extraLinks.length === 0 ? (
        <p className="text-[14px] text-ink-2">Thông tin do ban tổ chức cung cấp trực tiếp trên CoNexus.</p>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={`${g.name}|${g.reliability}`}>
              <p className="text-[14px] font-medium text-ink">
                {g.name} <span className="font-normal text-ink-3">· {RELIABILITY_LABEL[g.reliability] ?? g.reliability}</span>
              </p>
              <ul className="mt-1 space-y-1.5 text-[14px]">
                {g.docs.map((d) => (
                  <li key={d.url}>
                    <DocLink url={d.url} title={d.title} c={c} />
                    {(d.published_at || d.fetched_at) && (
                      <span className="block text-[12.5px] text-ink-3">
                        {d.published_at ? `Đăng ${formatDate(d.published_at)}` : `Đọc ${timeAgo(d.fetched_at!)}`}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {extraLinks.map((l) => (
            <p key={l.url} className="text-[14px]">
              <span className="text-ink-3">{l.label}: </span>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="link break-all">{new URL(l.url).hostname.replace(/^www\./, "")}</a>
            </p>
          ))}
        </div>
      )}

      {fields.length > 0 && (
        <details className="group mt-5 border-t border-line pt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[14px] font-medium text-brand-ink hover:underline [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
            Đối chiếu từng thông tin với nguồn
          </summary>
          <dl className="mt-3 space-y-4 text-[14px]">
            {fields.map((f) => (
              <div key={f} id={`field-${f}`} className="scroll-mt-24">
                <dt className="text-ink-3">{FIELD_LABEL[f] ?? f}</dt>
                {claims(c.provenance[f]).map((cl, i) => {
                  const value = formatFieldValue(f, cl.value);
                  const quote = cl.evidence && norm(cl.evidence) !== norm(value) ? cl.evidence : null;
                  // With a single document there is nothing to tell apart; naming it under every field is noise.
                  const from = cl.url ? (manyDocs ? documentLabel(cl.url, cl.title, c.title) : null) : ORIGIN_SOURCE[cl.origin] ?? "CoNexus";
                  return (
                    <dd key={i} className="mt-1">
                      <span className="text-ink">{value}</span>
                      {quote && <q className="mt-0.5 block border-l-2 border-line-strong pl-2 text-[13px] text-ink-2 [quotes:none]">{quote}</q>}
                      {from && (
                        <span className="mt-0.5 block truncate text-[12.5px] text-ink-3">
                          {cl.url ? <a href={cl.url} target="_blank" rel="noopener noreferrer" className="link">{from}</a> : from}
                        </span>
                      )}
                    </dd>
                  );
                })}
              </div>
            ))}
          </dl>
          {unstated.length > 0 && <p className="mt-4 text-[13px] text-ink-3">Nguồn chưa nêu: {unstated.join(", ")}.</p>}
        </details>
      )}

      {c.changes.length > 0 && (
        <div className="mt-5 border-t border-line pt-3">
          <h3 className="text-[14px] font-medium text-ink">Cập nhật gần đây</h3>
          <ul className="mt-2 space-y-2 text-[13px]">
            {c.changes.map((ch, i) => (
              <li key={i}>
                <span className="text-ink">{(ch.kind === "field_updated" && FIELD_LABEL[ch.field]) || CHANGE_LABEL[ch.kind] || ch.kind}: </span>
                <span className="text-ink-2">{formatFieldValue(ch.field, ch.old)} → {formatFieldValue(ch.field, ch.new)}</span>
                <span className="text-ink-3"> · {timeAgo(ch.detected_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px] text-ink-3">
        {c.last_checked_at && <span>Kiểm tra lần cuối {timeAgo(c.last_checked_at)}</span>}
        <ReportInfoButton competitionId={c.id} />
      </p>
    </section>
  );
}
