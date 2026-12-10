"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { LoaderMark } from "./brand";

/** Give up on a navigation that never lands (cancelled by the browser, or a link that did not navigate after all). */
const GIVE_UP_MS = 20_000;

const here = () => window.location.pathname + window.location.search;

/**
 * Feedback for page changes started anywhere: a link (header, breadcrumbs, any in-page link) or Back/Forward. Next keeps
 * the current page on screen until the next one is ready, so a slow server answer otherwise looks like a click that did
 * nothing. The same pieces as LinkPending: a thin bar along the top of the window, shown only if the wait outlasts a
 * short delay, then the CoNexus mark with a word under the header if it is still waiting. Everything is removed the
 * moment the new page (or any other URL) lands.
 *
 * Links that show their own progress carry `data-own-pending` (competition cards, Discover's pagination) and are left
 * to it, so one navigation never shows two indicators. Reduced motion: the bar stands still, the word fades in.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [target, setTarget] = useState<string | null>(null);
  const giveUp = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Any URL change ends the wait: the page asked for, a redirect elsewhere, or a newer navigation landing first.
  const [landed, setLanded] = useState(pathname + search);
  if (landed !== pathname + search) {
    setLanded(pathname + search);
    if (target !== null) setTarget(null);
  } else if (target !== null && target === landed) {
    setTarget(null); // the page asked for is already the one on screen
  }
  // What is on screen, for the popstate listener: Back to a page Next still holds can render before it runs.
  const onScreen = useRef(landed);
  useEffect(() => {
    onScreen.current = landed;
  }, [landed]);

  useEffect(() => {
    const begin = (to: string) => {
      clearTimeout(giveUp.current);
      setTarget(to);
      giveUp.current = setTimeout(() => setTarget(null), GIVE_UP_MS);
    };
    const onClick = (e: MouseEvent) => {
      // Bubble phase: Next's <Link> has already called preventDefault for a client-side navigation.
      if (!e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || a.closest("[data-own-pending]") || a.target === "_blank") return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const to = url.pathname + url.search;
      if (to !== here()) begin(to);
    };
    // The browser has already moved the URL; the page catches up when Next has rendered it.
    const onPop = () => {
      if (here() !== onScreen.current) begin(here());
    };
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("popstate", onPop);
      clearTimeout(giveUp.current);
    };
  }, []);

  if (target === null) return null;
  return createPortal(
    <>
      <div data-loading className="nav-progress pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-brand-soft">
        <span className="link-pending-bar block h-full w-1/3 bg-brand" />
        <span role="status" className="sr-only">Đang mở trang</span>
      </div>
      <div
        aria-hidden
        className="wait-reveal pointer-events-none fixed left-1/2 top-[68px] z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-full border border-line bg-surface py-1.5 pl-2 pr-3.5 text-[13px] text-ink-2 shadow-pop"
      >
        <LoaderMark className="size-5 shrink-0 text-ink-3" />
        <span className="truncate">Đang mở trang…</span>
      </div>
    </>,
    document.body,
  );
}
