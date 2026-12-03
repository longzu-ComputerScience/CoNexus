"use client";

import Link from "next/link";
import useSWR from "swr";

import { useMe } from "@/lib/auth";
import type { CompetitionCard as Card } from "@/lib/types";
import { CompetitionCard, CompetitionCardSkeleton } from "./competition-card";

export function Recommendations() {
  const { loggedIn, me } = useMe();
  const { data, isLoading } = useSWR<{ items: Card[] }>(loggedIn ? "/api/me/recommendations" : null);
  if (!loggedIn) return null;
  if (isLoading) {
    return (
      <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Đang tải gợi ý">
        {[0, 1, 2].map((i) => <CompetitionCardSkeleton key={i} />)}
      </div>
    );
  }
  if (!data || data.items.length === 0) {
    return me && !me.onboarded ? (
      <p className="mt-6 rounded-md border border-line bg-surface px-4 py-3 text-sm text-ink-2">
        Hoàn thiện <Link className="link" href="/onboarding">hồ sơ và kỹ năng</Link> để nhận gợi ý cuộc thi phù hợp với bạn.
      </p>
    ) : null;
  }
  return (
    <section aria-labelledby="rec-title" className="mt-7">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 id="rec-title" className="text-[15px] font-semibold text-ink">Gợi ý cho bạn</h2>
        <Link href="/settings#privacy" className="text-[13px] text-ink-3 hover:text-ink">Tùy chỉnh gợi ý</Link>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.items.slice(0, 3).map((c) => (
          <li key={c.id} className="min-w-0">
            <CompetitionCard c={c}>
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
