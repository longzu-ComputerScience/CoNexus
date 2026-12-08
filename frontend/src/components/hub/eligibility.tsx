"use client";

import { AlertTriangle, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import useSWR from "swr";

import { EligibilityVerdict, type EligibilityData } from "@/components/eligibility-verdict";
import { Button, Panel, SectionTitle, Skeleton } from "@/components/ui";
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
function ruleLayout(rules: Rule[]) {
  const param = (r: Rule, k: string) => (r.params as Record<string, unknown>)[k];
  const exclusions = rules.filter((r) => param(r, "exclusion"));
  const team = rules.filter((r) => !param(r, "exclusion") && (
    param(r, "scope") === "team" || ["team_size", "cross_university"].includes(r.kind)
  ));
  const personal = rules.filter((r) => !team.includes(r) && !exclusions.includes(r));
  const common = personal.filter((r) => !param(r, "group"));
  const groups = new Map<string, { id: string; label: string; rules: Rule[] }>();
  for (const r of personal) {
    const g = param(r, "group") as string | undefined;
    if (!g) continue;
    const entry = groups.get(g) ?? { id: g, label: (param(r, "group_label") as string) ?? "", rules: [] };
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

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[13px] text-ink-3">{label}</p>
      {children}
    </div>
  );
}

/**
 * Who may enter, in one compact panel. Signed in: the verdict against the profile (one of three), one line that
 * matters for it, and every detail behind one disclosure. Signed out, or while the check cannot run: who the
 * competition is for in one line, the conditions behind the same disclosure. Team rules are about the team being
 * formed and never decide the personal verdict; they are listed apart.
 */
export function EligibilityPanel({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const { data, error, isLoading, mutate } = useSWR<EligibilityData>(loggedIn ? `/api/competitions/${c.slug}/eligibility` : null);
  const layout = ruleLayout(c.eligibility_rules);
  const described = new Set([...layout.groups.map((g) => norm(g.label)), ...c.eligibility_rules.map((r) => norm(r.raw_text))]);
  const wording = c.target_participants
    ?.split(/\n+|\s+-\s+/)
    .map((l) => l.replace(/^[-•]\s*/, "").trim())
    .filter((l) => l && !described.has(norm(l)));
  const stated = c.eligibility_rules.length > 0 || Boolean(c.target_participants);

  const teamRules = layout.team.length > 0 && (
    <Labeled label="Quy định về đội (áp dụng cho cả đội, không phải điều kiện cá nhân)"><RuleList rules={layout.team} /></Labeled>
  );
  const organiserWording = wording && wording.length > 0 && (
    <Labeled label="Nguyên văn ban tổ chức">
      <p className="mt-1 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{wording.map((l) => (wording.length > 1 ? `- ${l}` : l)).join("\n")}</p>
    </Labeled>
  );
  // The competition's own conditions, for when there is no personal verdict to show them against.
  const conditions = (
    <>
      {layout.common.length > 0 && <Labeled label="Áp dụng cho mọi thí sinh"><RuleList rules={layout.common} /></Labeled>}
      {layout.groups.length > 0 && (
        <Labeled label={layout.groups.length > 1 ? "Thuộc một trong các nhóm sau" : "Đối tượng"}>
          <ul className="mt-1 space-y-1.5 text-[14px]">
            {layout.groups.map((g) => (
              <li key={g.id}>
                {g.label && <p className="text-ink">{g.label}</p>}
                <RuleList rules={g.rules} />
              </li>
            ))}
          </ul>
        </Labeled>
      )}
      {layout.exclusions.length > 0 && <Labeled label="Không áp dụng cho"><RuleList rules={layout.exclusions} /></Labeled>}
    </>
  );

  const audience = [
    ...layout.common.slice(0, 2).map(describeRule),
    layout.groups.length === 1 ? layout.groups[0].label : layout.groups.length > 1 ? `một trong ${layout.groups.length} nhóm đối tượng` : null,
  ].filter(Boolean).join("; ");
  const disputed = c.conflicts.includes("target_participants");

  let body: ReactNode;
  if (data) {
    body = (
      <EligibilityVerdict
        e={data}
        sourcesHref="#sources"
        details={(teamRules || organiserWording) && <>{teamRules}{organiserWording}</>}
      />
    );
  } else if (loggedIn && isLoading) {
    body = <div aria-busy className="space-y-2"><Skeleton className="h-5 w-64" /><Skeleton className="h-4 w-48" /></div>;
  } else {
    body = (
      <div className="space-y-1.5 text-sm">
        {!stated ? (
          <p className="flex items-center gap-2 text-[15px] text-ink-2"><Users className="size-[18px] shrink-0 text-ink-3" aria-hidden />Nguồn hiện có chưa nêu rõ đối tượng tham gia.</p>
        ) : (
          <p className="flex items-start gap-2 text-[15px] text-ink">
            <Users className="mt-0.5 size-[18px] shrink-0 text-ink-3" aria-hidden />
            <span>{audience ? `Dành cho: ${audience.charAt(0).toLowerCase()}${audience.slice(1)}` : "Có điều kiện riêng, xem chi tiết bên dưới"}</span>
          </p>
        )}
        {disputed && (
          <a href="#field-target_participants" className="inline-flex items-center gap-1 pl-[26px] text-[13px] text-accent hover:underline">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> Các nguồn ghi khác nhau về đối tượng tham gia
          </a>
        )}
        {stated && (
          <details className="pl-[26px]">
            <summary className="w-fit cursor-pointer rounded-sm py-0.5 text-[13px] font-medium text-brand-ink hover:underline">Xem chi tiết điều kiện</summary>
            <div className="mt-2 space-y-3 border-l-2 border-line pl-3">{conditions}{teamRules}{organiserWording}</div>
          </details>
        )}
        {!loggedIn && (
          <p className="pl-[26px] text-[13px] text-ink-3">
            <Link href={`/login?next=/competitions/${c.slug}`} className="link">Đăng nhập</Link> để kiểm tra với hồ sơ của bạn.
          </p>
        )}
        {loggedIn && error && (
          <p className="flex flex-wrap items-center gap-x-2 pl-[26px] text-[13px] text-ink-3">
            Chưa kiểm tra được với hồ sơ của bạn lúc này.
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => mutate()}>Thử lại</Button>
          </p>
        )}
      </div>
    );
  }
  return (
    <section aria-labelledby="eligibility">
      <SectionTitle id="eligibility">Điều kiện tham gia</SectionTitle>
      <Panel as="div" className="px-4 py-3.5">{body}</Panel>
    </section>
  );
}
