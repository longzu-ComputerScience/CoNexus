import type { CompetitionDetail } from "@/lib/types";

export type RegistrationForm = CompetitionDetail["entry_forms"][number];

function webUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function registrationForms(c: CompetitionDetail): RegistrationForm[] {
  if (["closed", "ended", "cancelled"].includes(c.status)) return [];
  const rules = webUrl(c.rules_url);
  const forms = new Map<string, Set<string>>();
  for (const form of c.entry_forms ?? []) {
    const url = webUrl(form.url);
    if (!url || url === rules) continue;
    const labels = forms.get(url) ?? new Set<string>();
    const label = form.label.trim().replace(/\s+(?:tại đây|here)\s*[.!]?$/i, "");
    if (label) labels.add(label);
    forms.set(url, labels);
  }
  if (forms.size) return [...forms].map(([url, labels]) => ({ url, label: [...labels].join(" / ") }));

  const url = webUrl(c.registration_url);
  if (!url || url === rules) return [];
  // An inherited registration URL can point at a round's submission or test. An explicitly shared signup still works.
  const matchingRounds = c.rounds.filter((r) => [r.resource_url, ...(r.resources ?? []).map((x) => x.url)]
    .some((link) => webUrl(link) === url));
  const registrationMentioned = matchingRounds.some((r) => /đăng ký|\bregist(?:er|ration)\b/i.test(
    [r.name, ...((r.resources ?? []).filter((x) => webUrl(x.url) === url).map((x) => x.label))].join(" "),
  ));
  const roundOnly = matchingRounds.some((r) => r.kind === "submission" || r.resources?.some(
    (x) => webUrl(x.url) === url && /\bsubmit\b|\bsubmission\b|nộp bài|làm bài thi|gửi bài/i.test(x.label),
  ));
  return roundOnly && !registrationMentioned ? [] : [{ url, label: "" }];
}
