import { SectionTitle } from "@/components/ui";
import type { CompetitionDetail } from "@/lib/types";

import { prizeHeadline } from "./facts";
import { RoundRequirements, submissionRequirements } from "./submission";

type Tier = NonNullable<CompetitionDetail["prize_breakdown"]>["tiers"][number];

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").normalize("NFC").replace(/\s+/g, " ").trim().replace(/\.$/, "") === (b ?? "").normalize("NFC").replace(/\s+/g, " ").trim().replace(/\.$/, "");

/** Consecutive tiers that come with the same benefits, so the benefits are written once for the run. */
function benefitRuns(tiers: Tier[]) {
  const runs: { tiers: Tier[]; benefits: string | null }[] = [];
  for (const t of tiers) {
    const last = runs.at(-1);
    if (last && t.benefits && same(last.benefits, t.benefits) && (t.track ?? "") === (last.tiers[0].track ?? "")) last.tiers.push(t);
    else runs.push({ tiers: [t], benefits: t.benefits });
  }
  return runs;
}

function prizeParts(c: CompetitionDetail) {
  const breakdown = c.prize_breakdown?.tiers.length ? c.prize_breakdown : null;
  const tiers = breakdown ? [] : c.award_tiers ?? [];
  const tierText = new Set(tiers.map((t) => t.text));
  const notes = c.prize_text?.split(/\n+/).filter((line) => !tierText.has(line.trim().replace(/^[-•] ?/, ""))).join("\n").trim();
  // A one-line prize text is already in the key facts; it gets a section only when there is more to it.
  const more = Boolean(!breakdown && c.prize_text && (c.prize_total_vnd || prizeHeadline(c.prize_text) !== c.prize_text.replace(/^[\s-]+/, "").trim()));
  return { breakdown, tiers, notes, more, any: Boolean(breakdown || tiers.length || more) };
}

function Prizes({ c }: { c: CompetitionDetail }) {
  const { breakdown, tiers, notes, more, any } = prizeParts(c);
  if (!any) return null;
  return (
    <section aria-labelledby="awards">
      <h3 id="awards" className="scroll-mt-20 text-[15px] font-semibold text-ink">Giải thưởng</h3>
      {breakdown?.total && <p className="mt-1 text-[14px] text-ink-2">Tổng giá trị <span className="font-medium text-ink">{breakdown.total}</span></p>}
      {breakdown && (
        <div aria-label="Cơ cấu giải thưởng" role="group" className="mt-2 divide-y divide-line border-y border-line">
          {benefitRuns(breakdown.tiers).map((run, i) => (
            <div key={i} className="py-2.5">
              {run.tiers[0].track && <p className="text-[13px] text-ink-3">{run.tiers[0].track}</p>}
              <dl className="space-y-0.5">
                {run.tiers.map((t, j) => (
                  <div key={j} className="flex flex-wrap items-baseline justify-between gap-x-4 text-[14px]">
                    <dt className="font-medium text-ink">
                      {t.count != null && t.count > 1 && <span className="tabular">{t.count} × </span>}
                      {t.name}
                    </dt>
                    <dd className="tabular text-ink">{t.value ?? (run.benefits ? null : <span className="text-ink-3">Chưa công bố giá trị</span>)}</dd>
                  </div>
                ))}
              </dl>
              {run.benefits && <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{run.tiers.length > 1 ? "Mỗi giải: " : ""}{run.benefits}</p>}
            </div>
          ))}
        </div>
      )}
      {tiers.length > 0 && (
        <dl aria-label="Cơ cấu giải thưởng" className="mt-2 divide-y divide-line border-y border-line">
          {tiers.map((t) => (
            <div key={t.text} className="grid gap-x-4 gap-y-0.5 py-2 text-[14px] sm:grid-cols-[minmax(8rem,12rem)_1fr]">
              <dt className="font-medium">{t.count != null && t.count > 1 && `${t.count} × `}{t.name}</dt>
              <dd className="leading-relaxed text-ink-2">{t.benefit}</dd>
            </div>
          ))}
        </dl>
      )}
      {((tiers.length > 0 && notes) || (!breakdown && !tiers.length && more)) && (
        <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{(tiers.length ? notes! : c.prize_text!).replace(/\s+-\s+/g, "\n- ").trim()}</p>
      )}
    </section>
  );
}

function Requirements({ c }: { c: CompetitionDetail }) {
  const { general, rounds } = submissionRequirements(c);
  if (!general && !rounds.length && !c.judging_criteria) return null;
  return (
    <section aria-labelledby="details">
      <h3 id="details" className="scroll-mt-20 text-[15px] font-semibold text-ink">Yêu cầu bài thi</h3>
      {general && <Text label={rounds.length ? "Áp dụng cho mọi vòng" : null} text={general} />}
      {rounds.length > 0 && <div className="mt-2"><RoundRequirements rounds={rounds} /></div>}
      {c.judging_criteria && <Text label="Tiêu chí chấm" text={c.judging_criteria} />}
    </section>
  );
}

function Text({ label, text }: { label: string | null; text: string }) {
  return (
    <div className="mt-2">
      {label && <p className="text-[13px] text-ink-3">{label}</p>}
      <p className="whitespace-pre-line text-[14px] leading-relaxed text-ink-2">{text.replace(/\s+-\s+/g, "\n- ").trim()}</p>
    </div>
  );
}

/**
 * What the competition is and what taking part involves, in one place: the grounded introduction, then the prizes,
 * then what has to be submitted (general, per round, judging criteria). Dates stay in the timeline and the decision
 * facts (deadline, fee, team size) in the key facts, so neither is repeated here.
 */
export function CompetitionOverview({ competition: c }: { competition: CompetitionDetail }) {
  const hasPrizes = prizeParts(c).any;
  const { general, rounds } = submissionRequirements(c);
  const hasRequirements = Boolean(general || rounds.length || c.judging_criteria);
  if (!c.overview && !hasPrizes && !hasRequirements) return null;
  return (
    <section aria-labelledby="overview" className="space-y-6">
      <div>
        <SectionTitle id="overview">Tổng quan</SectionTitle>
        {c.overview && <p className="text-[15px] leading-relaxed text-ink-2">{c.overview}</p>}
      </div>
      <Prizes c={c} />
      <Requirements c={c} />
    </section>
  );
}
