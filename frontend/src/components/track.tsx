"use client";

import { useEffect } from "react";

import { track } from "@/lib/track";

/** Records that a competition page was actually shown in a browser (not prefetched or rendered for a crawler). */
export function TrackView({ slug }: { slug: string }) {
  useEffect(() => {
    track("competition_view", slug);
  }, [slug]);
  return null;
}

/** One event per distinct search shown: whether it came back empty and which category filter was on, never the text. */
export function TrackSearch({ signature, empty, hasQuery, category }: { signature: string; empty: boolean; hasQuery: boolean; category?: string }) {
  useEffect(() => {
    track("search", undefined, { empty, has_query: hasQuery, ...(category ? { category } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return null;
}
