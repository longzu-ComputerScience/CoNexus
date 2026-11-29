"use client";

import { CheckCircle2, CircleHelp, XCircle } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

import { SectionTitle, Skeleton } from "@/components/ui";
import { useMe } from "@/lib/auth";
import type { CompetitionDetail, EligibilityStatus, RuleResult } from "@/lib/types";

const RULE_LABEL: Record<string, string> = {
  student_status: "Tư cách sinh viên", institution_in: "Trường", city_in: "Khu vực học tập", study_year_range: "Năm học",
  discipline_in: "Ngành học", age_range: "Độ tuổi", nationality: "Quốc tịch", team_size: "Quy mô đội",
  cross_university: "Liên trường", other: "Điều kiện khác",
};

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
      return r.raw_text ?? RULE_LABEL[r.kind] ?? r.kind;
  }
}

const STATUS_VIEW: Record<EligibilityStatus, { label: string; icon: typeof CheckCircle2; tone: string }> = {
  eligible: { label: "Bạn đáp ứng các điều kiện đã biết", icon: CheckCircle2, tone: "text-good" },
  ineligible: { label: "Bạn chưa đáp ứng điều kiện tham gia", icon: XCircle, tone: "text-bad" },
  unknown: { label: "Cần kiểm tra thêm", icon: CircleHelp, tone: "text-accent" },
};

function RuleIcon({ status }: { status: RuleResult["status"] }) {
  if (status === "met") return <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-label="Đạt" />;
  if (status === "not_met") return <XCircle className="mt-0.5 size-4 shrink-0 text-bad" aria-label="Không đạt" />;
  return <CircleHelp className="mt-0.5 size-4 shrink-0 text-accent" aria-label="Chưa rõ" />;
}

export function EligibilityPanel({ competition: c }: { competition: CompetitionDetail }) {
  const { loggedIn } = useMe();
  const { data, isLoading } = useSWR<{ status: EligibilityStatus; rules: RuleResult[] }>(
    loggedIn ? `/api/competitions/${c.slug}/eligibility` : null,
  );
  const hasRules = c.eligibility_rules.length > 0;
  const view = data ? STATUS_VIEW[data.status] : null;
  return (
    <section aria-labelledby="eligibility">
      <SectionTitle id="eligibility">Điều kiện tham gia</SectionTitle>
      {!hasRules && (
        <p className="text-sm text-ink-2">
          Chưa trích xuất được điều kiện có cấu trúc từ nguồn. Hãy đọc thể lệ chính thức để biết đối tượng được tham gia.
        </p>
      )}
      {hasRules && !loggedIn && (
        <ul className="space-y-1.5 text-[15px]">
          {c.eligibility_rules.map((r, i) => <li key={i} className="flex gap-2"><span className="text-ink-3">•</span>{describeRule(r)}</li>)}
          <li className="pt-1 text-[13px] text-ink-3">
            <Link href={`/login?next=/competitions/${c.slug}`} className="link">Đăng nhập</Link> để CoNexus đối chiếu với hồ sơ của bạn.
          </li>
        </ul>
      )}
      {hasRules && loggedIn && isLoading && <Skeleton className="h-24" />}
      {hasRules && loggedIn && data && view && (
        <div className="rounded-lg border border-line bg-surface">
          <p className={`flex items-center gap-2 border-b border-line px-4 py-3 text-[15px] font-medium ${view.tone}`}>
            <view.icon className="size-[18px]" aria-hidden /> {view.label}
          </p>
          <ul className="divide-y divide-line">
            {data.rules.map((r, i) => (
              <li key={i} className="flex gap-3 px-4 py-2.5 text-sm">
                <RuleIcon status={r.status} />
                <div className="min-w-0">
                  <p className="text-ink">
                    <span className="text-ink-3">{RULE_LABEL[r.kind] ?? r.kind}: </span>
                    {r.message}
                    {r.basis === "declared" && <span className="ml-1 text-ink-3">(theo hồ sơ tự khai báo)</span>}
                  </p>
                  {r.raw_text && <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-3">Nguồn: “{r.raw_text}”</p>}
                </div>
              </li>
            ))}
          </ul>
          {data.status === "unknown" && (
            <p className="border-t border-line px-4 py-2.5 text-[13px] text-ink-3">
              Bổ sung <Link href="/settings" className="link">trường và năm học</Link> trong hồ sơ để kiểm tra chính xác hơn.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
