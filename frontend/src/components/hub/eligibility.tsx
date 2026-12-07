"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { EligibilityVerdict, type EligibilityData } from "@/components/eligibility-verdict";
import { SectionTitle, Skeleton } from "@/components/ui";
import { useMe } from "@/lib/auth";
import { participantStatements } from "@/lib/participation";
import type { CompetitionDetail } from "@/lib/types";

/**
 * Who may enter. Structured rules come first (and, for a signed-in student, the check against their profile); the
 * organiser's own wording follows, because it often says more than the rules capture.
 */
export function EligibilityPanel({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const { data, error, isLoading } = useSWR<EligibilityData>(loggedIn ? `/api/competitions/${c.slug}/eligibility` : null);
  const hasRules = c.eligibility_rules.length > 0;
  const { conditions, stated } = participantStatements(c.target_participants, c.eligibility_rules);
  const disputed = c.conflicts.includes("target_participants");
  return (
    <section aria-labelledby="eligibility">
      <SectionTitle id="eligibility">Điều kiện tham gia</SectionTitle>
      {!hasRules && !c.target_participants && <p className="text-[15px] text-ink-2">Nguồn hiện có chưa nêu rõ đối tượng tham gia.</p>}
      {conditions.length > 0 && (
        <ul className="space-y-1.5 text-[15px]">
          {conditions.map((content, i) => <li key={i} className="flex gap-2"><span className="text-ink-3" aria-hidden>•</span>{content}</li>)}
        </ul>
      )}
      {hasRules && loggedIn && isLoading && <Skeleton className="h-16" />}
      {hasRules && loggedIn && error && !data && <p className="text-sm text-ink-3">Chưa kiểm tra được điều kiện lúc này. Tải lại trang để thử lại.</p>}
      {hasRules && loggedIn && data && !disputed && <EligibilityVerdict e={data} sourcesHref="#sources" statedRequirements={stated} />}
      {loggedIn && disputed && <p className="mt-2 text-sm text-ink-2">Chưa thể kết luận vì các nguồn nêu điều kiện khác nhau.</p>}
      {loggedIn && !hasRules && c.target_participants && !disputed && (
        <p className="mt-2 text-sm text-ink-2">Bạn cần đối chiếu hồ sơ với điều kiện ban tổ chức nêu dưới đây.</p>
      )}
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
