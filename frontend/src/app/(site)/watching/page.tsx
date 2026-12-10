import type { Metadata } from "next";

import { CompetitionTabs } from "@/components/competition-tabs";
import { WatchlistView } from "@/components/watchlist";

export const metadata: Metadata = { title: "Cuộc thi đang theo dõi" };

export default function WatchingPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8">
      <h1 className="text-[26px] font-semibold tracking-tight text-ink sm:text-[28px]">Cuộc thi cho sinh viên</h1>
      <CompetitionTabs current="/watching" />
      <WatchlistView />
    </div>
  );
}
