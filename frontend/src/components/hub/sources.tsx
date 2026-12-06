import { AlertTriangle, ArrowUpRight, ChevronDown } from "lucide-react";

import { ReportInfoButton } from "@/components/hub/actions";
import { SectionTitle } from "@/components/ui";
import { FIELD_LABEL, formatDate, formatFieldValue, timeAgo } from "@/lib/format";
import { disputedValues, documentLabel, groupSources, sourceUrlKey, RELIABILITY_LABEL } from "@/lib/sources";
import type { CompetitionDetail } from "@/lib/types";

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
 * published them. Disagreements stay visible even when the document list is collapsed.
 */
export function SourcesAndRules({ competition: c }: { competition: CompetitionDetail }) {
  const titleOf = new Map(c.sources.map((s) => [s.url, s.title]));
  const groups = groupSources(c.sources);
  const listed = new Set(groups.flatMap((g) => g.docs.map((s) => sourceUrlKey(s.url))));
  const extraLinks = [
    c.official_url && !listed.has(sourceUrlKey(c.official_url)) && { label: "Trang chính thức", url: c.official_url },
    c.rules_url && !listed.has(sourceUrlKey(c.rules_url)) && sourceUrlKey(c.rules_url) !== sourceUrlKey(c.official_url ?? "") && { label: "Thể lệ", url: c.rules_url },
  ].filter(Boolean) as { label: string; url: string }[];
  const disputed = c.conflicts.filter((field) => field !== "categories" && field !== "disciplines");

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
        <p className="text-[14px] text-ink-2">Chưa có tài liệu công khai để đối chiếu.</p>
      ) : (
        <details className="group">
          <summary className="flex w-fit cursor-pointer items-center gap-1.5 text-sm font-medium text-brand-ink">
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
            Xem nguồn và tài liệu ({listed.size + extraLinks.length})
          </summary>
          <div className="mt-3 space-y-4">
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
        </details>
      )}

      <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px] text-ink-3">
        {c.last_checked_at && <span>Kiểm tra lần cuối {timeAgo(c.last_checked_at)}</span>}
        <ReportInfoButton competitionId={c.id} />
      </p>
    </section>
  );
}
