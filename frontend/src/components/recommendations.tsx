import Link from "next/link";

import type { CompetitionCard as Card } from "@/lib/types";
import { CompetitionCard } from "./competition-card";
import { OnboardingNudge } from "./onboarding-nudge";

/**
 * "Gợi ý cho bạn" above the Discover list. Rendered on the server from the same response as the list, which leaves
 * these competitions out, so a card never appears twice and nothing jumps once suggestions arrive.
 */
export function Recommendations({ items }: { items: Card[] }) {
  if (items.length === 0) return <OnboardingNudge />;
  return (
    <section aria-labelledby="rec-title" className="mt-7">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 id="rec-title" className="text-[15px] font-semibold text-ink">Gợi ý cho bạn</h2>
        <Link href="/settings#privacy" className="text-[13px] text-ink-3 hover:text-ink">Tùy chỉnh gợi ý</Link>
      </div>
      <ul className="card-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((c) => (
          <li key={c.id} className="min-w-0">
            <CompetitionCard c={c} frame>
              {/* Why it is suggested, from the recommender: never a score, always reasons and cautions. */}
              <ul className="mt-3 space-y-1 border-l-2 border-brand/40 pl-2.5 text-[13px] text-ink-2">
                {(c.reasons ?? []).slice(0, 2).map((r) => <li key={r}>{r}</li>)}
                {(c.cautions ?? []).slice(0, 1).map((r) => <li key={r} className="text-accent">{r}</li>)}
              </ul>
            </CompetitionCard>
          </li>
        ))}
      </ul>
    </section>
  );
}
