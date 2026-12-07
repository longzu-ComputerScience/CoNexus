import clsx from "clsx";
import { CheckCircle2, CircleHelp, XCircle } from "lucide-react";
import Link from "next/link";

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
 * When the competition admits several alternative groups, conditions are listed under their group. A condition the
 * rules cannot evaluate is named by its own wording ("Cựu sinh viên Trường X"), never as a bare "Điều kiện khác".
 */
export function EligibilityVerdict({ e, sourcesHref, profileHref = "/settings" }: { e: EligibilityData; sourcesHref?: string; profileHref?: string }) {
  const h = HEADLINE[e.status];
  // One qualifier for the whole verdict, decided by the API: "verified" only if every met condition is.
  const basis = e.basis ?? null;
  const seen = new Set<string>();
  const shown = e.rules
    .filter((r) => (e.status === "ineligible" ? r.status === "not_met" : true))
    .filter((r) => {
      const key = `${r.group ?? ""}|${r.kind}|${r.requirement ?? r.raw_text ?? ""}|${r.status}`;
      return !seen.has(key) && seen.add(key);
    });
  const order = { not_met: 0, unknown: 1, met: 2 } as const;
  shown.sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || order[a.status] - order[b.status]);
  const groups = [...new Set(shown.map((r) => r.group ?? ""))];
  const grouped = groups.filter(Boolean).length > 1;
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
      {grouped && <p className="mt-2 pl-[26px] text-[13px] text-ink-3">Chỉ cần đáp ứng một trong các nhóm sau.</p>}
      {!grouped && e.status === "eligible" && shown.find((r) => r.group_label)?.group_label && (
        <p className="mt-1 pl-[26px] text-[13px] text-ink-3">Theo nhóm: {shown.find((r) => r.group_label)!.group_label}</p>
      )}
      {groups.map((g) => {
        const rules = shown.filter((r) => (r.group ?? "") === g);
        const label = rules[0]?.group_label;
        return (
          <div key={g || "common"} className={clsx("mt-2 pl-[26px]", grouped && g && "border-l-2 border-line ml-[26px] pl-3")}>
            {grouped && g && label && <p className="text-[14px] text-ink">{label}</p>}
            <ul className="space-y-1.5">
              {rules.map((r, i) => (
                <li key={`${r.kind}-${i}`}>
                  <RuleLine r={r} groupLabel={grouped ? label : null} />
                  {r.status !== "met" && <RuleDetail r={r} sourcesHref={sourcesHref} profileHref={profileHref} />}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function RuleLine({ r, groupLabel }: { r: RuleResult; groupLabel?: string | null }) {
  const own = r.kind === "other" ? r.requirement ?? r.raw_text : null;
  // Under a group heading that already says it, the condition's own wording would only repeat the heading.
  const label = own && own !== groupLabel ? own : own ? "Điều kiện của nhóm này" : RULE_LABEL[r.kind] ?? "Điều kiện";
  const word = r.kind === "other" && r.status === "unknown" ? "Cần tự đối chiếu" : STATUS_WORD[r.status];
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-ink-2">{label}</span>
      {r.kind !== "rules_unstated" && <span className={clsx("font-medium", STATUS_TONE[r.status])}>{word}</span>}
    </p>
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
      {r.requirement && r.kind !== "other" ? <>“{r.requirement}”. </> : null}Hồ sơ CoNexus chưa có thông tin này; hãy đối chiếu với thể lệ.{sourcesHref && <> <a href={sourcesHref} className="link">Xem nguồn</a></>}
    </p>
  );
}
