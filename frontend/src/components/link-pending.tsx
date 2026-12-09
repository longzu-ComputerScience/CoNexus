"use client";

import { useLinkStatus } from "next/link";

/**
 * Placed inside a <Link>: while the navigation it started is waiting for the server, a thin bar runs along the top
 * of the nearest positioned ancestor, so the click visibly registered. Nothing renders once the page is ready.
 */
export function LinkPending({ label = "Đang mở" }: { label?: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span data-loading className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-brand-soft">
      <span className="link-pending-bar block h-full w-1/3 bg-brand" />
      <span role="status" className="sr-only">{label}</span>
    </span>
  );
}
