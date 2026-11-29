"use client";

import Link from "next/link";
import useSWR from "swr";

import { useMe } from "@/lib/auth";
import { formatDeadline } from "@/lib/format";
import type { CompetitionCard } from "@/lib/types";
import { StatusLabel } from "./competition-row";
import { Skeleton } from "./ui";

export function Recommendations() {
  const { loggedIn, me } = useMe();
  const { data, isLoading } = useSWR<{ items: CompetitionCard[] }>(loggedIn ? "/api/me/recommendations" : null);
  if (!loggedIn) return null;
  if (isLoading) {
    return (
      <div className="mt-6 grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}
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
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="rec-title" className="text-[15px] font-semibold text-ink">Gợi ý cho bạn</h2>
        <Link href="/settings#privacy" className="text-[13px] text-ink-3 hover:text-ink">Tùy chỉnh gợi ý</Link>
      </div>
      <ul className="grid gap-3 md:grid-cols-3">
        {data.items.slice(0, 3).map((c) => (
          <li key={c.id} className="relative rounded-lg border border-line bg-surface p-4 hover:border-line-strong">
            <StatusLabel status={c.status} />
            <h3 className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug">
              <Link href={`/competitions/${c.slug}`} className="after:absolute after:inset-0">{c.title}</Link>
            </h3>
            <p className="tabular mt-1 text-[13px] text-ink-3">Hạn {formatDeadline(c.deadline)}</p>
            <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
              {(c.reasons ?? []).slice(0, 2).map((r) => <li key={r}>{r}</li>)}
              {(c.cautions ?? []).slice(0, 1).map((r) => <li key={r} className="text-accent">{r}</li>)}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
