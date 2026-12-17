"use client";

import { BellOff } from "lucide-react";
import { useRef } from "react";
import useSWR from "swr";

import { CompetitionCard, CompetitionCardSkeleton } from "@/components/competition-card";
import { LoadFailed } from "@/components/load-failed";
import { RequireLogin } from "@/components/require-login";
import { useToast } from "@/components/toast";
import { Button, ButtonLink, EmptyState } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { CompetitionCard as Card, CompetitionStatus } from "@/lib/types";

export const WATCHLIST = "/api/me/watchlist";
type Watchlist = { items: Card[] };
const ACTIVE = new Set<CompetitionStatus>(["upcoming", "open", "closing_soon"]);

/**
 * The competitions the person follows, from the same list the server keeps for reminders and change notices: those
 * that can still be entered first (nearest deadline first), then the rest. Nothing is suggested here; a competition
 * taken down is not shown, though the server keeps the watch should it come back.
 */
function Watching() {
  const list = useSWR<Watchlist>(WATCHLIST);
  const toast = useToast();
  const heading = useRef<HTMLParagraphElement>(null);

  // Optimistic: the card leaves at once and comes back, with the error, if the server refuses.
  async function unwatch(c: Card) {
    const without = (cur?: Watchlist) => ({ items: (cur?.items ?? []).filter((x) => x.id !== c.id) });
    heading.current?.focus(); // the button is about to go: keep keyboard focus on the list, not the page top
    try {
      await list.mutate(
        async (cur) => {
          await apiSend("DELETE", `/api/competitions/${c.slug}/watch`);
          return without(cur);
        },
        { optimisticData: without, rollbackOnError: true, revalidate: false },
      );
      toast("good", `Đã bỏ theo dõi: ${c.title}`);
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }

  if (!list.data) {
    if (list.error) return <LoadFailed className="mt-6" error={list.error} retry={() => list.mutate()} />;
    return (
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Đang tải danh sách theo dõi">
        {[0, 1, 2].map((i) => <CompetitionCardSkeleton key={i} />)}
      </div>
    );
  }
  const items = list.data.items;
  if (items.length === 0) {
    return (
      <div className="mt-6">
        <EmptyState title="Bạn chưa theo dõi cuộc thi nào" action={<ButtonLink href="/" variant="secondary" size="sm">Khám phá cuộc thi</ButtonLink>}>
          Bấm “Theo dõi” trên trang một cuộc thi để nhận nhắc hạn đăng ký và thông báo khi thông tin cuộc thi thay đổi.
        </EmptyState>
      </div>
    );
  }
  const open = items.filter((c) => ACTIVE.has(c.status));
  const rest = items.filter((c) => !ACTIVE.has(c.status));
  return (
    <div className="mt-6">
      <p ref={heading} tabIndex={-1} className="tabular text-[15px] font-semibold text-ink focus-visible:outline-none">
        {items.length} cuộc thi đang theo dõi
      </p>
      {/* Older data stays on screen when a refresh fails; say so instead of replacing it. */}
      {list.error && <LoadFailed className="mt-3" error={list.error} retry={() => list.mutate()} />}
      {open.length > 0 && <Group title="Còn có thể đăng ký" items={open} onUnwatch={unwatch} first />}
      {rest.length > 0 && <Group title="Đã đóng đăng ký, đã kết thúc hoặc chưa rõ lịch" items={rest} onUnwatch={unwatch} first={open.length === 0} />}
    </div>
  );
}

function Group({ title, items, onUnwatch, first }: { title: string; items: Card[]; onUnwatch: (c: Card) => Promise<void>; first?: boolean }) {
  return (
    <section className={first ? "mt-3" : "mt-8"} aria-label={title}>
      <h2 className="mb-3 text-[13.5px] font-medium text-ink-2">{title}</h2>
      <ul className="card-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((c, i) => (
          <li key={c.id} className="min-w-0">
            <CompetitionCard c={c} priority={first && i < 3}>
              <div className="relative z-10 mt-3">
                <Button variant="ghost" size="sm" className="-ml-2" optimistic onClick={() => onUnwatch(c)} aria-label={`Bỏ theo dõi ${c.title}`}>
                  <BellOff className="size-4" aria-hidden />
                  Bỏ theo dõi
                </Button>
              </div>
            </CompetitionCard>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WatchlistView() {
  return <RequireLogin>{() => <Watching />}</RequireLogin>;
}
