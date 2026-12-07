"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { EligibilityVerdict, type EligibilityData } from "@/components/eligibility-verdict";
import { SectionTitle, Skeleton } from "@/components/ui";
import { useMe } from "@/lib/auth";
import type { CompetitionDetail } from "@/lib/types";

function describeRule(r: CompetitionDetail["eligibility_rules"][number]): string {
  const p = r.params as Record<string, unknown>;
  switch (r.kind) {
    case "student_status": {
      const levels = (p.levels as string[]) ?? [];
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

/**
 * Who may enter. Structured rules come first (and, for a signed-in student, the check against their profile); the
 * organiser's own wording follows, because it often says more than the rules capture.
 */
export function EligibilityPanel({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const { data, error, isLoading } = useSWR<EligibilityData>(loggedIn ? `/api/competitions/${c.slug}/eligibility` : null);
  const hasRules = c.eligibility_rules.length > 0;
  const additionalRules = c.eligibility_rules.filter((r) => !c.target_participants || !r.raw_text || !c.target_participants.includes(r.raw_text));
  const disputed = c.conflicts.includes("target_participants");
  return (
    <section aria-labelledby="eligibility">
      <SectionTitle id="eligibility">Điều kiện tham gia</SectionTitle>
      {!hasRules && !c.target_participants && <p className="text-[15px] text-ink-2">Nguồn hiện có chưa nêu rõ đối tượng tham gia.</p>}
      {additionalRules.length > 0 && !loggedIn && (
        <ul className="space-y-1.5 text-[15px]">
          {additionalRules.map((r, i) => <li key={i} className="flex gap-2"><span className="text-ink-3" aria-hidden>•</span>{describeRule(r)}</li>)}
        </ul>
      )}
      {hasRules && loggedIn && isLoading && <Skeleton className="h-16" />}
      {hasRules && loggedIn && error && !data && <p className="text-sm text-ink-3">Chưa kiểm tra được điều kiện lúc này. Tải lại trang để thử lại.</p>}
      {hasRules && loggedIn && data && <EligibilityVerdict e={data} sourcesHref="#sources" />}
      {c.target_participants && (
        <div className={hasRules ? "mt-4" : undefined}>
          <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{c.target_participants.replace(/\s+-\s+/g, "\n- ")}</p>
        </div>
      )}
      {disputed && (
        <a href="#field-target_participants" className="mt-2 inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> Các nguồn ghi khác nhau về đối tượng tham gia
        </a>
      )}
      {hasRules && !loggedIn && (
        <p className="mt-3 text-[13px] text-ink-3">
          <Link href={`/login?next=/competitions/${c.slug}`} className="link">Đăng nhập</Link> để đối chiếu với hồ sơ của bạn.
        </p>
      )}
    </section>
  );
}
