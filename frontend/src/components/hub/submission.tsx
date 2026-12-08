import { formatDate } from "@/lib/format";
import type { CompetitionDetail } from "@/lib/types";

type Round = CompetitionDetail["rounds"][number];

const normalized = (text: string | null | undefined) =>
  text?.normalize("NFC").replace(/\s+/g, " ").trim().replace(/\.$/, "") ?? "";

/**
 * A round whose only content is a short line about what happens in it ("Đánh giá, chọn Top 30") asks nothing of the
 * entrant; that line belongs with the round's date in the timeline, not among the submission requirements.
 */
export function activityNote(r: Round): string | null {
  if (r.deliverables || r.resources?.length || r.resource_url || r.kind === "submission") return null;
  const text = r.instructions?.trim();
  return text && text.length <= 120 && !text.includes("\n") ? text : null;
}

export function submissionRequirements(c: CompetitionDetail) {
  const rounds = c.rounds.filter((r) => (r.instructions || r.deliverables || r.resources?.length || r.resource_url) && !activityNote(r));
  const general = rounds.some((r) => [r.deliverables, r.instructions].some(
    (text) => normalized(text) === normalized(c.deliverables),
  )) ? null : c.deliverables;
  return { rounds, general };
}

function roundResources(round: Round) {
  const resources = new Map<string, Set<string>>();
  for (const { url, label } of round.resources ?? []) {
    const labels = resources.get(url) ?? new Set<string>();
    if (label.trim()) labels.add(label.trim());
    resources.set(url, labels);
  }
  if (round.resource_url && !resources.has(round.resource_url)) resources.set(round.resource_url, new Set());
  return [...resources].map(([url, labels]) => {
    const notes: string[] = [];
    const short: string[] = [];
    for (const label of labels) {
      if (label.length > 80 || /^(?:bước|step)\s*\d/i.test(label)) notes.push(label);
      else if (!/^(tại đây|here)[.!]?$/i.test(label)) short.push(label.replace(/\s+(?:tại đây|here)\s*[.!]?$/i, ""));
    }
    return {
      url,
      label: short.join(" / ") || (round.kind === "submission" ? "Mở biểu mẫu hoặc hướng dẫn nộp bài" : "Mở tài liệu của vòng này"),
      notes,
    };
  });
}

export function RoundRequirements({ rounds }: { rounds: Round[] }) {
  if (!rounds.length) return null;
  return (
    <div className="divide-y divide-line border-y border-line">
      {rounds.map((r, i) => {
        const resources = roundResources(r);
        const instructions = normalized(r.instructions) !== normalized(r.deliverables) ? r.instructions : null;
        const deadline = r.ends_on ?? r.starts_on;
        return (
          <div key={i} className="space-y-2 py-3">
            <h4 className="text-[14px] font-semibold text-ink">{r.name}</h4>
            {r.kind === "submission" && deadline && (
              <p className="tabular text-[13px] text-ink-3">
                {r.ends_on ? "Đến " : ""}{[formatDate(deadline), r.time].filter(Boolean).join(" · ")}
              </p>
            )}
            {r.deliverables && <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{r.deliverables}</p>}
            {instructions && <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{instructions}</p>}
            {resources.length > 0 && (
              <ul className="space-y-2 text-sm">
                {resources.map((resource) => (
                  <li key={resource.url}>
                    {resource.notes.filter((note) => ![instructions, r.deliverables].some(
                      (text) => normalized(text) === normalized(note),
                    )).map((note) => (
                      <p key={note} className="mb-1 leading-relaxed text-ink-2">{note}</p>
                    ))}
                    <a className="link wrap-anywhere" href={resource.url} target="_blank" rel="noopener noreferrer">{resource.label}</a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
