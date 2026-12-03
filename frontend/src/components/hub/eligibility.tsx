"use client";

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

export function EligibilityPanel({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const { data, error, isLoading } = useSWR<EligibilityData>(loggedIn ? `/api/competitions/${c.slug}/eligibility` : null);
  const hasRules = c.eligibility_rules.length > 0;
  return (
    <section aria-labelledby="eligibility">
      <SectionTitle id="eligibility">Điều kiện tham gia</SectionTitle>
      {!hasRules && (
        <p className="text-sm text-ink-2">
          Nguồn chưa nêu đối tượng được tham gia. Hãy xem thể lệ chính thức trong mục <a href="#sources" className="link">Nguồn</a>.
        </p>
      )}
      {hasRules && !loggedIn && (
        <ul className="space-y-1.5 text-[15px]">
          {c.eligibility_rules.map((r, i) => <li key={i} className="flex gap-2"><span className="text-ink-3">•</span>{describeRule(r)}</li>)}
          <li className="pt-1 text-[13px] text-ink-3">
            <Link href={`/login?next=/competitions/${c.slug}`} className="link">Đăng nhập</Link> để đối chiếu với hồ sơ của bạn.
          </li>
        </ul>
      )}
      {hasRules && loggedIn && isLoading && <Skeleton className="h-20" />}
      {hasRules && loggedIn && error && !data && <p className="text-sm text-ink-3">Chưa kiểm tra được điều kiện lúc này. Tải lại trang để thử lại.</p>}
      {hasRules && loggedIn && data && (
        <div className="rounded-lg border border-line bg-surface px-4 py-3">
          <EligibilityVerdict e={data} sourcesHref="#sources" />
        </div>
      )}
    </section>
  );
}
