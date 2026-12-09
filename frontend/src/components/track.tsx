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

// Search updates while the person types; only a result that stays on screen this long counts as a search they made.
const SETTLED_MS = 1500;

/**
 * One event per search the person settled on: whether it came back empty and which category filter was on, never
 * the text. Intermediate results shown while typing are replaced before they settle and are not counted.
 */
export function TrackSearch({ signature, empty, hasQuery, category }: { signature: string; empty: boolean; hasQuery: boolean; category?: string }) {
  useEffect(() => {
    const t = setTimeout(() => track("search", undefined, { empty, has_query: hasQuery, ...(category ? { category } : {}) }), SETTLED_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return null;
}
