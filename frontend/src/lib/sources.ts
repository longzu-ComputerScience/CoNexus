import type { CompetitionDetail, ProvenanceEntry } from "@/lib/types";

export const RELIABILITY_LABEL: Record<string, string> = {
  official: "Nguồn chính thức",
  semi_official: "Đơn vị liên quan",
  aggregator: "Trang tổng hợp",
  community: "Cộng đồng",
};

type Source = CompetitionDetail["sources"][number];

/**
 * A name that tells two documents apart. Crawled documents often carry the competition's own title, so two
 * announcements from one school would read the same; their file name or path is what differs.
 */
export function documentLabel(url: string, title: string | null, competitionTitle: string): string {
  if (title && title.trim() !== competitionTitle.trim()) return title;
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
    if (/\.(pdf|docx?)$/i.test(last)) return last.replace(/[_]+/g, " ").replace(/\s+/g, " ");
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.length > 1 ? decodeURIComponent(u.pathname) : ""}`;
  } catch {
    return title ?? url;
  }
}

/** Tracking parameters identify a click, not a different document. Keep resource ids and fragments. */
export function sourceUrlKey(raw: string): string {
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href;
  } catch {
    return raw;
  }
}

/** Documents grouped by the source that published them, official sources first, one group per real source. */
export function groupSources(sources: Source[]): { name: string; reliability: string; docs: Source[] }[] {
  const order = ["official", "semi_official", "aggregator", "community"];
  const groups = new Map<string, { name: string; reliability: string; docs: Source[] }>();
  const seen = new Set<string>();
  for (const s of [...sources].sort((a, b) => order.indexOf(a.reliability) - order.indexOf(b.reliability))) {
    const url = sourceUrlKey(s.url);
    if (seen.has(url)) continue;
    seen.add(url);
    const key = `${s.source_name}|${s.reliability}`;
    if (!groups.has(key)) groups.set(key, { name: s.source_name, reliability: s.reliability, docs: [] });
    const docs = groups.get(key)!.docs;
    docs.push(s);
  }
  return [...groups.values()].sort((a, b) => order.indexOf(a.reliability) - order.indexOf(b.reliability));
}

export type Claim = { value: unknown; evidence: string | null; url: string | null; title: string | null; conflict: boolean; origin: string };

/**
 * What the sources say about one field: current and disputed values only (superseded and rejected values are
 * history), each (value, document, quote) once. Re-extracting the same document records a new version of the same
 * claim, which is not a second source.
 */
export function claims(entries: ProvenanceEntry[] | undefined): Claim[] {
  const seen = new Set<string>();
  const out: Claim[] = [];
  for (const e of entries ?? []) {
    if (e.state !== "accepted" && e.state !== "conflict" && e.state !== "candidate") continue;
    const key = JSON.stringify([e.value, e.source?.url ?? e.origin, e.evidence ?? ""]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value: e.value, evidence: e.evidence, url: e.source?.url ?? null, title: e.source?.title ?? null, conflict: e.state === "conflict", origin: e.origin });
  }
  return out;
}

/** Distinct values for a disputed field, each with the documents that state it. */
export function disputedValues(entries: ProvenanceEntry[] | undefined): { value: unknown; urls: string[] }[] {
  const byValue = new Map<string, { value: unknown; urls: string[] }>();
  for (const c of claims(entries)) {
    const k = JSON.stringify(c.value);
    if (!byValue.has(k)) byValue.set(k, { value: c.value, urls: [] });
    if (c.url && !byValue.get(k)!.urls.includes(c.url)) byValue.get(k)!.urls.push(c.url);
  }
  return [...byValue.values()];
}

/** Where to read the full rules: an explicit rules link, the official page, else the first official document. */
export function rulesHref(c: CompetitionDetail): string | null {
  return c.rules_url ?? c.official_url ?? c.sources.find((s) => s.reliability === "official")?.url ?? null;
}
