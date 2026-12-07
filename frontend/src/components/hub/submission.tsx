import { formatDate } from "@/lib/format";
import type { CompetitionDetail } from "@/lib/types";

type Round = CompetitionDetail["rounds"][number];

const normalized = (text: string | null | undefined) =>
  text?.normalize("NFC").replace(/\s+/g, " ").trim().replace(/\.$/, "") ?? "";

function resourceNote(label: string) {
  const note = label.replace(/^(?:bước\s*\d+\s*:\s*)?truy cập\s+tại đây,\s*/i, "");
  return note.charAt(0).toLocaleUpperCase("vi") + note.slice(1);
}

export function RequirementText({ text }: { text: string }) {
  const lines = text.trim().split(/\n+/).map((line) => line.trim());
  if (lines.length > 1 && lines.every((line) => /^[-•]\s+/.test(line))) {
    return <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-2">
      {lines.map((line, i) => <li key={i}>{line.replace(/^[-•]\s+/, "")}</li>)}
    </ul>;
  }
  return <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{text.trim()}</p>;
}

export function submissionRequirements(c: CompetitionDetail) {
  const rounds = c.rounds.filter((r) => r.instructions || r.deliverables || r.resources?.length || r.resource_url);
  const general = rounds.some((r) => [r.deliverables, r.instructions, ...roundResources(r).flatMap((resource) => resource.notes)]
    .some((text) => normalized(text) === normalized(c.deliverables))) ? null : c.deliverables;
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
      if (label.length > 80 || /^(?:bước|step)\s*\d/i.test(label)) notes.push(resourceNote(label));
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
    <div className="mt-2 divide-y divide-line">
      {rounds.map((r, i) => {
        const resources = roundResources(r);
        const instructions = normalized(r.instructions) !== normalized(r.deliverables) ? r.instructions : null;
        const printed = new Set([instructions, r.deliverables].map(normalized));
        const deadline = r.ends_on ?? r.starts_on;
        return (
          <div key={i} className="space-y-2 py-3">
            <h4 className="text-sm font-semibold">{r.name}</h4>
            {r.kind === "submission" && deadline && (
              <p className="tabular text-[13px] text-ink-3">
                {r.ends_on ? "Đến " : ""}{[formatDate(deadline), r.time].filter(Boolean).join(" · ")}
              </p>
            )}
            {r.deliverables && <RequirementText text={r.deliverables} />}
            {instructions && <RequirementText text={instructions} />}
            {resources.length > 0 && (
              <ul className="space-y-2 text-sm">
                {resources.map((resource) => (
                  <li key={resource.url}>
                    {resource.notes.filter((note) => !printed.has(normalized(note)) && printed.add(normalized(note))).map((note) => (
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
