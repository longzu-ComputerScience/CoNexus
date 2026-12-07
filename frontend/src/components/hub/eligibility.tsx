"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { EligibilityVerdict, type EligibilityData } from "@/components/eligibility-verdict";
import { SectionTitle, Skeleton } from "@/components/ui";
import { useMe } from "@/lib/auth";
import type { CompetitionDetail } from "@/lib/types";

type Rule = CompetitionDetail["eligibility_rules"][number];

function describeRule(r: Rule): string {
  const p = r.params as Record<string, unknown>;
  switch (r.kind) {
    case "student_status": {
      const levels = (p.levels as string[]) ?? [];
      if (levels.length === 1 && levels[0] === "high_school") return "Học sinh trung học";
      return levels.includes("high_school") ? "Học sinh, sinh viên" : levels.includes("graduate") ? "Sinh viên đại học và sau đại học" : "Sinh viên đại học, cao đẳng";
    }
    case "study_year_range":
      return `Sinh viên năm ${p.min ?? "?"}–${p.max ?? "?"}`;
    case "city_in":
      return `Đang học tại ${((p.cities as string[]) ?? []).join(", ")}`;
    case "institution_in":
      return `Chỉ dành cho: ${((p.institutions as string[]) ?? []).join(", ")}`;
    case "age_range":
      return `Độ tuổi ${p.min ?? ""}–${p.max ?? ""}`;
    default:
      return r.raw_text ?? "Điều kiện khác trong thể lệ";
  }
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[\s.,;:–-]+/g, " ").trim();

/** Rules split by what they apply to: everyone, one of several alternative groups, the team, or exclusions. */
export function ruleLayout(rules: Rule[]) {
  const param = (r: Rule, k: string) => (r.params as Record<string, unknown>)[k];
  const team = rules.filter((r) => param(r, "scope") === "team");
  const exclusions = rules.filter((r) => param(r, "exclusion"));
  const personal = rules.filter((r) => !team.includes(r) && !exclusions.includes(r));
  const common = personal.filter((r) => !param(r, "group"));
  const groups = new Map<string, { label: string; rules: Rule[] }>();
  for (const r of personal) {
    const g = param(r, "group") as string | undefined;
    if (!g) continue;
    const entry = groups.get(g) ?? { label: (param(r, "group_label") as string) ?? "", rules: [] };
    // A condition that only repeats the group's own description adds nothing under that heading.
    if (norm(describeRule(r)) !== norm(entry.label)) entry.rules.push(r);
    groups.set(g, entry);
  }
  return { common, groups: [...groups.values()], team, exclusions };
}

function RuleList({ rules }: { rules: Rule[] }) {
  const seen = new Set<string>();
  const lines = rules.map(describeRule).filter((t) => !seen.has(norm(t)) && seen.add(norm(t)));
  if (!lines.length) return null;
  return (
    <ul className="mt-1 space-y-1 text-[14px] text-ink-2">
      {lines.map((t) => <li key={t} className="flex gap-2"><span className="text-ink-3" aria-hidden>•</span>{t}</li>)}
    </ul>
  );
}

/**
 * Who may enter. Alternative audiences are shown as "one of these groups"; conditions on the team and exclusions are
 * listed apart from personal conditions. For a signed-in student the check against their profile comes first. The
 * organiser's own wording is shown only when it says more than the structured conditions.
 */
export function EligibilityPanel({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const { data, error, isLoading } = useSWR<EligibilityData>(loggedIn ? `/api/competitions/${c.slug}/eligibility` : null);
  const layout = ruleLayout(c.eligibility_rules);
  const personal = layout.common.length + layout.groups.length > 0;
  const hasRules = c.eligibility_rules.length > 0;
  const described = new Set([...layout.groups.map((g) => norm(g.label)), ...c.eligibility_rules.map((r) => norm(r.raw_text))]);
  const wording = c.target_participants
    ?.split(/\n+|\s+-\s+/)
    .map((l) => l.replace(/^[-•]\s*/, "").trim())
    .filter((l) => l && !described.has(norm(l)));
  const disputed = c.conflicts.includes("target_participants");
  return (
    <section aria-labelledby="eligibility">
      <SectionTitle id="eligibility">Điều kiện tham gia</SectionTitle>
      {!hasRules && !c.target_participants && <p className="text-[15px] text-ink-2">Nguồn hiện có chưa nêu rõ đối tượng tham gia.</p>}

      {personal && loggedIn && isLoading && <Skeleton className="h-16" />}
      {personal && loggedIn && error && !data && <p className="text-sm text-ink-3">Chưa kiểm tra được điều kiện lúc này. Tải lại trang để thử lại.</p>}
      {personal && loggedIn && data && <EligibilityVerdict e={data} sourcesHref="#sources" />}

      {personal && !loggedIn && (
        <div className="space-y-3 text-[15px]">
          {layout.common.length > 0 && <RuleList rules={layout.common} />}
          {layout.groups.length > 1 && <p className="text-[14px] text-ink-2">Thuộc một trong các nhóm sau:</p>}
          {layout.groups.map((g, i) => (
            <div key={i} className={layout.groups.length > 1 ? "border-l-2 border-line pl-3" : undefined}>
              {g.label && <p className="text-[15px] text-ink">{g.label}</p>}
              <RuleList rules={g.rules} />
            </div>
          ))}
        </div>
      )}

      {(layout.team.length > 0 || layout.exclusions.length > 0) && (
        <dl className="mt-4 space-y-2 text-[14px]">
          {layout.team.length > 0 && (
            <div>
              <dt className="text-[13px] text-ink-3">Quy định về đội</dt>
              <dd><RuleList rules={layout.team} /></dd>
            </div>
          )}
          {layout.exclusions.length > 0 && (
            <div>
              <dt className="text-[13px] text-ink-3">Không áp dụng cho</dt>
              <dd><RuleList rules={layout.exclusions} /></dd>
            </div>
          )}
        </dl>
      )}

      {wording && wording.length > 0 && (
        <p className={`whitespace-pre-line text-[14px] leading-relaxed text-ink-2 ${hasRules ? "mt-4" : ""}`}>{wording.map((l) => (wording.length > 1 ? `- ${l}` : l)).join("\n")}</p>
      )}
      {disputed && (
        <a href="#field-target_participants" className="mt-2 inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> Các nguồn ghi khác nhau về đối tượng tham gia
        </a>
      )}
      {personal && !loggedIn && (
        <p className="mt-3 text-[13px] text-ink-3">
          <Link href={`/login?next=/competitions/${c.slug}`} className="link">Đăng nhập</Link> để đối chiếu với hồ sơ của bạn.
        </p>
      )}
    </section>
  );
}
