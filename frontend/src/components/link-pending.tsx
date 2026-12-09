"use client";

import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";

import { LoaderMark } from "./brand";

/**
 * Placed inside a <Link>: while the navigation it started is waiting for the server, a thin bar runs along the top
 * of the nearest positioned ancestor, so the click visibly registered. With `wait`, a navigation that is still
 * pending after ~0.45 s also shows that text with the animated mark under the site header, where it stays visible
 * if the link scrolls away. Nothing renders once the page is ready, the navigation fails or another one replaces it.
 */
export function LinkPending({ label = "Đang mở", wait }: { label?: string; wait?: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span data-loading className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-brand-soft">
      <span className="link-pending-bar block h-full w-1/3 bg-brand" />
      <span role="status" className="sr-only">{label}</span>
      {wait &&
        createPortal(
          <div
            aria-hidden
            className="wait-reveal pointer-events-none fixed left-1/2 top-[68px] z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-full border border-line bg-surface py-1.5 pl-2 pr-3.5 text-[13px] text-ink-2 shadow-pop"
          >
            <LoaderMark className="size-5 shrink-0 text-ink-3" />
            <span className="truncate">{wait}</span>
          </div>,
          document.body,
        )}
    </span>
  );
}
