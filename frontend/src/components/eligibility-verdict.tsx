import clsx from "clsx";
import { CheckCircle2, CircleHelp, XCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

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
  member: "Thành viên",
  other: "Điều kiện khác",
  rules_unstated: "Điều kiện tham gia",
  source_conflict: "Đối tượng tham gia",
};

const PROFILE_FIELD: Record<string, string> = {
  student_status: "trường hoặc năm học",
  institution_in: "trường đang học",
  city_in: "nơi học tập",
  study_year_range: "năm học",
  discipline_in: "lĩnh vực học",
};

export type EligibilityData = { status: EligibilityStatus; rules_stated?: boolean; basis?: "verified" | "declared" | null; rules: RuleResult[] };

/**
 * The three verdicts, worded once for every place that shows eligibility. "Chưa đủ thông tin" is a verdict, not a
 * loading or error state: a condition that must hold is still open and none has failed.
 */
export const VERDICT: Record<EligibilityStatus, { short: string; personal: string; tone: string; Icon: typeof CheckCircle2 }> = {
  eligible: { short: "Đủ điều kiện", personal: "Bạn đủ điều kiện tham gia", tone: "text-good", Icon: CheckCircle2 },
  ineligible: { short: "Không đủ điều kiện", personal: "Bạn không đủ điều kiện tham gia", tone: "text-bad", Icon: XCircle },
  unknown: { short: "Chưa đủ thông tin", personal: "Chưa đủ thông tin để kết luận", tone: "text-accent", Icon: CircleHelp },
};

const STATUS_TONE = { met: "text-good", not_met: "text-bad", unknown: "text-accent" } as const;

function statusWord(r: RuleResult): string {
  if (r.status === "met") return "Đạt";
  if (r.status === "not_met") return "Không đạt";
  if (r.exclusion) return "Cần tự xác nhận";
  return r.gap === "profile" ? "Thiếu thông tin" : r.gap === "source" ? "Chưa công bố" : "Cần tự đối chiếu";
}

function ruleLabel(r: RuleResult, groupLabel?: string | null): string {
  if (r.exclusion) return "Không thuộc trường hợp bị loại trừ";
  const own = r.kind === "other" ? r.requirement ?? r.raw_text : null;
  // Under a group heading that already says it, the condition's own wording would only repeat the heading.
  if (own) return own !== groupLabel ? own : "Điều kiện của nhóm này";
  return RULE_LABEL[r.kind] ?? "Điều kiện";
}

/** Rules worth listing, without repeats; for an ineligible verdict only the failed ones decide it. */
function shownRules(e: EligibilityData): RuleResult[] {
  const seen = new Set<string>();
  const order = { not_met: 0, unknown: 1, met: 2 } as const;
  return e.rules
    .filter((r) => (e.status === "ineligible" ? r.status === "not_met" : true))
    .filter((r) => {
      const key = `${r.group ?? ""}|${r.kind}|${r.requirement ?? r.raw_text ?? ""}|${r.status}`;
      return !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || order[a.status] - order[b.status]);
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** One line under the verdict: what it rests on, what failed, or what is still missing and how to fix it. */
function Summary({ e, rules, profileHref }: { e: EligibilityData; rules: RuleResult[]; profileHref: string }) {
  if (e.status === "eligible") {
    const group = rules.find((r) => r.group_label)?.group_label;
    const basis = e.basis === "verified" ? "theo hồ sơ đã xác minh" : e.basis === "declared" ? "theo thông tin bạn khai báo" : null;
    const text = [group && `nhóm ${lowerFirst(group)}`, basis].filter(Boolean).join(", ");
    return text ? <>{text.charAt(0).toUpperCase() + text.slice(1)}.</> : null;
  }
  if (e.status === "ineligible") {
    const failed = rules.find((r) => r.status === "not_met");
    if (!failed) return null;
    return <>{failed.exclusion || !failed.requirement ? failed.message : `Yêu cầu: ${failed.requirement}.`}</>;
  }
  const open = rules.filter((r) => r.status === "unknown");
  if (open.some((r) => r.gap === "conflict")) return <>Các nguồn ghi khác nhau về đối tượng tham gia.</>;
  if (e.rules_stated === false) return <>Nguồn chưa nêu điều kiện tham gia.</>;
  const profile = [...new Set(open.filter((r) => r.gap === "profile").map((r) => PROFILE_FIELD[r.kind] ?? "thông tin"))];
  if (profile.length)
    return <>Hồ sơ chưa có {profile.join(", ")}. <Link href={profileHref} className="link">Cập nhật hồ sơ</Link></>;
  return <>{open.length > 1 ? `Còn ${open.length} điều kiện` : "Còn một điều kiện"} cần tự đối chiếu với thể lệ.</>;
}

/**
 * A verdict in one compact block: icon and headline, one line that matters for it, and everything else behind one
 * "Xem chi tiết điều kiện" disclosure (each condition by group, exclusions, profile actions). `details` adds
 * competition-level content to that disclosure: team rules and the organiser's own wording.
 */
export function EligibilityVerdict({ e, sourcesHref, profileHref = "/settings", details }: {
  e: EligibilityData;
  sourcesHref?: string;
  profileHref?: string;
  details?: ReactNode;
}) {
  const v = VERDICT[e.status];
  const rules = shownRules(e);
  const listed = rules.filter((r) => r.kind !== "rules_unstated" && r.kind !== "source_conflict");
  const groups = [...new Set(listed.map((r) => r.group ?? ""))];
  const grouped = groups.filter(Boolean).length > 1;
  const conflict = rules.some((r) => r.gap === "conflict");
  const hasDetails = listed.length > 0 || Boolean(details) || Boolean(conflict && sourcesHref);
  return (
    <div className="text-sm">
      <p className={clsx("flex items-center gap-2 text-[15px] font-medium", v.tone)}>
        <v.Icon className="size-[18px] shrink-0" aria-hidden />
        {v.personal}
      </p>
      <p className="mt-0.5 pl-[26px] text-[13px] leading-relaxed text-ink-2 empty:hidden">
        <Summary e={e} rules={rules} profileHref={profileHref} />
      </p>
      {hasDetails && (
        <details className="mt-2 pl-[26px]">
          <summary className="w-fit cursor-pointer rounded-sm py-0.5 text-[13px] font-medium text-brand-ink hover:underline">Xem chi tiết điều kiện</summary>
          <div className="mt-2 space-y-3 border-l-2 border-line pl-3">
            {grouped && <p className="text-[13px] text-ink-3">Chỉ cần đáp ứng một trong các nhóm dưới đây.</p>}
            {groups.map((g) => {
              const inGroup = listed.filter((r) => (r.group ?? "") === g);
              const label = inGroup[0]?.group_label;
              return (
                <div key={g || "common"}>
                  {g && label && <p className="text-[14px] text-ink">{grouped ? label : `Nhóm: ${label}`}</p>}
                  <ul className="space-y-1.5">
                    {inGroup.map((r, i) => (
                      <li key={`${r.kind}-${i}`}>
                        <p className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-ink-2">{ruleLabel(r, label)}</span>
                          <span className={clsx("text-[13px] font-medium", STATUS_TONE[r.status])}>{statusWord(r)}</span>
                        </p>
                        <RuleDetail r={r} sourcesHref={sourcesHref} profileHref={profileHref} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {conflict && sourcesHref && (
              <p className="text-[13px] text-ink-3">Các nguồn ghi khác nhau về đối tượng tham gia. <a href={sourcesHref} className="link">Xem nguồn</a></p>
            )}
            {details}
          </div>
        </details>
      )}
    </div>
  );
}

function RuleDetail({ r, sourcesHref, profileHref }: { r: RuleResult; sourcesHref?: string; profileHref: string }) {
  const source = sourcesHref && <> <a href={sourcesHref} className="link">Xem nguồn</a></>;
  if (r.exclusion) return r.raw_text ? <p className="text-[13px] text-ink-3">Không áp dụng cho: {r.raw_text}</p> : null;
  if (r.status === "met") return r.requirement && r.kind !== "other" ? <p className="text-[13px] text-ink-3">{r.requirement}</p> : null;
  if (r.status === "not_met")
    return <p className="text-[13px] text-ink-3">{r.requirement && r.kind !== "other" ? `Yêu cầu: ${r.requirement}. ` : ""}{r.message}</p>;
  if (r.gap === "profile")
    return (
      <p className="text-[13px] text-ink-3">
        {r.requirement && <>Yêu cầu: {r.requirement}. </>}
        <Link href={profileHref} className="link">Thêm {PROFILE_FIELD[r.kind] ?? "thông tin"} vào hồ sơ</Link>
      </p>
    );
  if (r.gap === "source") return <p className="text-[13px] text-ink-3">Nguồn chưa công bố điều kiện này.{source}</p>;
  return (
    <p className="text-[13px] text-ink-3">
      {r.requirement && r.kind !== "other" ? <>“{r.requirement}”. </> : null}
      CoNexus không kiểm tra được điều kiện này từ hồ sơ; hãy đối chiếu với thể lệ.{source}
    </p>
  );
}

type TeamEligibility = EligibilityData & { you?: { status: EligibilityStatus; profile_missing: string[] } };

const TEAM_HEADLINE: Record<EligibilityStatus, string> = {
  eligible: "Đội đủ điều kiện tham gia",
  ineligible: "Đội không đủ điều kiện tham gia",
  unknown: "Chưa đủ thông tin để kết luận",
};

function teamStatusWord(r: RuleResult): string {
  if (r.status === "met") return "Đạt";
  if (r.status === "not_met") return "Không đạt";
  return r.gap === "team" ? "Cần thêm người" : r.gap === "profile" ? "Thiếu thông tin" : r.gap === "source" ? "Chưa công bố" : r.gap === "conflict" ? "Nguồn khác nhau" : r.gap === "organizer" ? "Cần tự đối chiếu" : "Chưa rõ";
}

/**
 * The team's verdict in the same shape as a person's: headline, the one line that matters, the rest in a disclosure.
 * A team that only lacks members says so: it is not missing information. Members are counted, never named; the
 * viewer alone is told whether one of the open results is theirs and what to add.
 */
export function TeamVerdict({ e, profileHref = "/settings", competitionHref }: { e: TeamEligibility; profileHref?: string; competitionHref?: string }) {
  const open = e.rules.filter((r) => r.status === "unknown");
  const onlySeats = e.status === "unknown" && open.length > 0 && open.every((r) => r.gap === "team");
  const v = VERDICT[e.status];
  const youMissing = e.you?.status === "unknown" ? e.you.profile_missing.map((k) => PROFILE_FIELD[k] ?? "thông tin") : [];
  const first = (pred: (r: RuleResult) => boolean) => e.rules.find(pred);
  const summary: ReactNode =
    e.status === "ineligible"
      ? first((r) => r.status === "not_met")?.message
      : e.status === "eligible"
        ? "Quy mô đội và điều kiện của từng thành viên đều đạt."
        : youMissing.length
          ? <>Hồ sơ của bạn chưa có {[...new Set(youMissing)].join(", ")}. <Link href={profileHref} className="link">Cập nhật hồ sơ</Link></>
          : (first((r) => r.status === "unknown" && r.gap === "team") ??
              first((r) => r.kind === "source_conflict" || r.kind === "rules_unstated") ??
              first((r) => r.status === "unknown" && r.kind === "member") ??
              open[0])?.message;
  const youWord = e.you && e.you.status !== "eligible" ? (e.you.status === "ineligible" ? "Không đạt" : youMissing.length ? "Thiếu thông tin" : "Chưa rõ") : null;
  return (
    <div className="text-sm">
      <p className={clsx("flex items-center gap-2 text-[15px] font-medium", v.tone)}>
        <v.Icon className="size-[18px] shrink-0" aria-hidden />
        {onlySeats ? "Đội cần thêm thành viên" : TEAM_HEADLINE[e.status]}
      </p>
      {summary && <p className="mt-0.5 pl-[26px] text-[13px] leading-relaxed text-ink-2">{summary}</p>}
      <details className="mt-2 pl-[26px]">
        <summary className="w-fit cursor-pointer rounded-sm py-0.5 text-[13px] font-medium text-brand-ink hover:underline">Xem chi tiết điều kiện</summary>
        <ul className="mt-2 space-y-1.5 border-l-2 border-line pl-3">
          {e.rules.map((r, i) => (
            <li key={`${r.kind}-${i}`}>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-ink-2">{RULE_LABEL[r.kind] ?? "Điều kiện"}</span>
                <span className={clsx("text-[13px] font-medium", STATUS_TONE[r.status])}>{teamStatusWord(r)}</span>
              </p>
              <p className="text-[13px] text-ink-3">{r.message}</p>
            </li>
          ))}
          {/* Only when it adds something: with every member met, "Bạn: Đạt" would repeat the line above. */}
          {e.you && youWord && (
            <li>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-ink-2">Bạn</span>
                <span className={clsx("text-[13px] font-medium", STATUS_TONE[e.you.status === "ineligible" ? "not_met" : "unknown"])}>{youWord}</span>
              </p>
              <p className="text-[13px] text-ink-3">
                Chỉ bạn thấy dòng này.{" "}
                {youMissing.length > 0 ? (
                  <Link href={profileHref} className="link">Thêm {[...new Set(youMissing)].join(", ")} vào hồ sơ</Link>
                ) : competitionHref ? (
                  <Link href={competitionHref} className="link">Xem điều kiện của bạn</Link>
                ) : null}
              </p>
            </li>
          )}
        </ul>
      </details>
    </div>
  );
}
