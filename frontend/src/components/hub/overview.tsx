import { SectionTitle } from "@/components/ui";
import type { CompetitionDetail } from "@/lib/types";

import { RequirementText, RoundRequirements, submissionRequirements } from "./submission";

const prizeLine = (value: string) => value.normalize("NFC").replace(/^[-•]\s*/, "").replace(/\s+/g, " ").trim().replace(/\.$/, "");

export function CompetitionOverview({ competition: c }: { competition: CompetitionDetail }) {
  const { general, rounds } = submissionRequirements(c);
  const tiers = c.prize_breakdown?.tiers.length ? c.prize_breakdown.tiers : (c.award_tiers ?? []).map((t) => ({
    name: t.name, count: t.count, track: null, value: null, benefits: t.benefit,
  }));
  const total = c.prize_breakdown?.total || (c.prize_total_vnd ? `${c.prize_total_vnd.toLocaleString("vi-VN")} đồng` : null);
  const covered = new Set<string>();
  if (total) {
    for (const label of ["", "Tổng giá trị: ", "Tổng giải thưởng: "]) covered.add(prizeLine(label + total));
  }
  if (c.prize_breakdown?.tiers.length) {
    for (const tier of c.prize_breakdown.tiers) {
      if (tier.track) continue;
      const prefixes = tier.count ? [`${tier.count} `, `${String(tier.count).padStart(2, "0")} `] : [""];
      for (const prefix of prefixes) {
        if (tier.value) covered.add(prizeLine(`${prefix}${tier.name}: ${tier.value}`));
        if (tier.value && tier.benefits) covered.add(prizeLine(`${prefix}${tier.name}: ${tier.value} và ${tier.benefits}`));
      }
    }
  } else {
    for (const tier of c.award_tiers ?? []) covered.add(prizeLine(tier.text));
  }
  const notes = c.prize_text?.split(/\n+/).filter((line) => prizeLine(line) && !covered.has(prizeLine(line))).join("\n");
  const prizes = Boolean(total || tiers.length || notes);
  const requirements = Boolean(general || rounds.length || c.judging_criteria);
  if (!c.overview && !prizes && !requirements) return null;

  return (
    <section aria-labelledby="overview">
      <SectionTitle id="overview">Tổng quan</SectionTitle>
      {c.overview && <p className="text-[15px] leading-relaxed text-ink-2">{c.overview}</p>}
      {(prizes || requirements) && (
        <div className="divide-y divide-line">
          {prizes && (
            <section aria-labelledby="awards" className={c.overview ? "py-4" : "pb-4"}>
              <h3 id="awards" className="scroll-mt-20 text-[15px] font-semibold">Giải thưởng</h3>
              {total && <p className="mt-1 text-sm text-ink-2">Tổng giá trị <span className="font-medium text-ink">{total}</span></p>}
              {tiers.length > 0 && (
                <dl aria-label="Cơ cấu giải thưởng" className="mt-2 divide-y divide-line text-sm">
                  {tiers.map((tier, index) => (
                    <div key={index} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)]">
                      <dt className="font-medium">
                        {tier.count != null && tier.count > 1 && `${tier.count} × `}{tier.name}
                        {tier.track && <span className="block text-[13px] font-normal text-ink-3">{tier.track}</span>}
                      </dt>
                      <dd className="leading-relaxed text-ink-2">
                        {tier.value && <span className="font-medium text-ink">{tier.value}</span>}
                        {tier.value && tier.benefits && <br />}
                        {tier.benefits}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {notes && <div className="mt-2"><RequirementText text={notes} /></div>}
            </section>
          )}
          {requirements && (
            <section aria-labelledby="details" className={prizes || c.overview ? "pt-4" : undefined}>
              <h3 id="details" className="scroll-mt-20 text-[15px] font-semibold">Yêu cầu bài thi</h3>
              {general && <div className="mt-2 space-y-1">
                {rounds.length > 0 && <h4 className="text-sm font-medium">Yêu cầu chung</h4>}
                <RequirementText text={general} />
              </div>}
              <RoundRequirements rounds={rounds} />
              {c.judging_criteria && <div className="mt-3 space-y-1">
                <h4 className="text-sm font-medium">Tiêu chí chấm</h4>
                <RequirementText text={c.judging_criteria} />
              </div>}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
