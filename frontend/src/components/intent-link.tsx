"use client";

import Link from "next/link";
import { type ComponentProps, useRef, useState } from "react";

/** How long the pointer or focus has to rest on a link before it counts as intent; a pass across the grid does not. */
const DWELL_MS = 80;

/**
 * A link to a personalised, dynamic page that prefetches the whole page once the user shows intent: the pointer rests
 * on it, it keeps keyboard focus, or a finger touches it. Until then it prefetches what the default <Link> does (the
 * shared layout), so a grid of cards costs nothing extra. The prefetch carries the viewer's own cookie, lives only in
 * this browser's router cache (5 minutes at most) and is dropped by router.refresh(), which sign-in, sign-out and the
 * page's own actions call.
 */
export function IntentLink(props: ComponentProps<typeof Link>) {
  const [intent, setIntent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const soon = () => {
    if (intent || timer.current) return;
    timer.current = setTimeout(() => setIntent(true), DWELL_MS);
  };
  const cancel = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  return (
    <Link
      {...props}
      prefetch={intent ? true : null}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") soon(); props.onPointerEnter?.(e); }}
      onPointerLeave={(e) => { cancel(); props.onPointerLeave?.(e); }}
      onFocus={(e) => { soon(); props.onFocus?.(e); }}
      onBlur={(e) => { cancel(); props.onBlur?.(e); }}
      onTouchStart={(e) => { setIntent(true); props.onTouchStart?.(e); }}
    />
  );
}
