"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef } from "react";

/**
 * A page opened inside the app settles into place: the new content rises a few pixels, once. Not on the first load
 * (the page is already there), not where the poster itself carries the move from card to page, and not under reduced
 * motion. It animates <main> as it is, so no page gains a wrapper and nothing after it changes position.
 */
export function PageEnter() {
  const pathname = usePathname();
  const last = useRef(pathname);
  useLayoutEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    if (document.getElementById("poster-stage") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const main = document.getElementById("main");
    const run = main?.animate([{ opacity: 0.35, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], {
      duration: 240,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
    return () => run?.cancel();
  }, [pathname]);
  return null;
}
