import clsx from "clsx";
import { CheckCircle2, CircleHelp, XCircle } from "lucide-react";
import Link from "next/link";

import { normalizeRequirement } from "@/lib/participation";
import type { EligibilityStatus, RuleResult } from "@/lib/types";

export const RULE_LABEL: Record<string, string> = {
  student_status: "Tư cách sinh viên",
  institution_in: "Trường",
  city_in: "Nơi học tập",
  study_year_range: "Năm học",
  discipline_in: "Ngành học",
  age_range: "Độ tuổi",
  nationality: "Quốc tịch",
  team_size: "Quy mô đội",
  cross_university: "Liên trường",
  other: "Điều kiện khác",
  rules_unstated: "Điều kiện tham gia",
};

const PROFILE_FIELD: Record<string, string> = {
  student_status: "trường đang học",
  institution_in: "trường đang học",
  city_in: "nơi học tập",
  study_year_range: "năm học",
  discipline_in: "lĩnh vực học",
  age_range: "ngày sinh",
};

export type EligibilityData = { status: EligibilityStatus; rules_stated?: boolean; basis?: "verified" | "declared" | null; rules: RuleResult[] };

const HEADLINE: Record<EligibilityStatus, { text: string; tone: string; Icon: typeof CheckCircle2 }> = {
  eligible: { text: "Bạn đáp ứng điều kiện tham gia", tone: "text-good", Icon: CheckCircle2 },
  ineligible: { text: "Bạn không đáp ứng điều kiện tham gia", tone: "text-bad", Icon: XCircle },
  unknown: { text: "Chưa xác định đủ điều kiện", tone: "text-accent", Icon: CircleHelp },
};
const STATUS_WORD = { met: "Đạt", not_met: "Không đạt", unknown: "Chưa rõ" } as const;
const STATUS_TONE = { met: "text-good", not_met: "text-bad", unknown: "text-accent" } as const;

/**
 * The conclusion first, then one line per condition that matters for it. Conditions already met are listed only
 * when the verdict is positive or still open; for an ineligible verdict only the failed conditions are shown.
 * Source quotes stay in the competition's sources, except for conditions rules cannot evaluate, whose wording is the
 * condition itself.
 */
export function EligibilityVerdict({ e, sourcesHref, profileHref = "/settings", statedRequirements = [] }: {
  e: EligibilityData; sourcesHref?: string; profileHref?: string; statedRequirements?: string[];
}) {
  const h = HEADLINE[e.status];
  // One qualifier for the whole verdict, decided by the API: "verified" only if every met condition is.
  const basis = e.basis ?? null;
  const shown = e.rules.filter((r) => (e.status === "ineligible" ? r.status === "not_met" : true));
  const order = { not_met: 0, unknown: 1, met: 2 } as const;
  shown.sort((a, b) => order[a.status] - order[b.status]);
  return (
    <div className="text-sm">
      <p className={clsx("flex items-center gap-2 text-[15px] font-medium", h.tone)}>
        <h.Icon className="size-[18px] shrink-0" aria-hidden /> {h.text}
      </p>
      {e.status === "eligible" && basis && (
        <p className="mt-0.5 pl-[26px] text-[13px] text-ink-3">
          {basis === "verified" ? "Theo hồ sơ đã xác minh." : "Theo thông tin bạn khai báo; ban tổ chức có thể yêu cầu giấy tờ."}
        </p>
      )}
      <ul className="mt-2 space-y-1.5 pl-[26px]">
        {shown.map((r, i) => (
          <li key={`${r.kind}-${i}`}>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-ink-2">{r.kind === "other" && r.status === "unknown" ? "Cần đối chiếu với thể lệ" : RULE_LABEL[r.kind] ?? "Điều kiện"}</span>
              {r.kind !== "rules_unstated" && !(r.kind === "other" && r.status === "unknown") && <span className={clsx("font-medium", STATUS_TONE[r.status])}>{STATUS_WORD[r.status]}</span>}
            </p>
            {r.status !== "met" && <RuleDetail r={r.requirement && statedRequirements.includes(normalizeRequirement(r.requirement)) ? { ...r, requirement: null } : r} sourcesHref={sourcesHref} profileHref={profileHref} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RuleDetail({ r, sourcesHref, profileHref }: { r: RuleResult; sourcesHref?: string; profileHref: string }) {
  if (r.status === "not_met") return r.requirement ? <p className="text-[13px] text-ink-3">Yêu cầu: {r.requirement}.</p> : null;
  if (r.gap === "profile")
    return (
      <p className="text-[13px] text-ink-3">
        {r.requirement && <>Yêu cầu: {r.requirement}. </>}
        <Link href={profileHref} className="link">Thêm {PROFILE_FIELD[r.kind] ?? "thông tin"} vào hồ sơ</Link>
      </p>
    );
  if (r.gap === "source")
    return (
      <p className="text-[13px] text-ink-3">
        Chưa công bố điều kiện này.{sourcesHref && <> <a href={sourcesHref} className="link">Xem nguồn</a></>}
      </p>
    );
  return (
    <p className="text-[13px] text-ink-3">
      {r.requirement ? <>“{r.requirement}”. </> : null}{r.kind !== "other" && "Cần đối chiếu với thể lệ."}{sourcesHref && <> <a href={sourcesHref} className="link">Xem nguồn</a></>}
    </p>
  );
}
