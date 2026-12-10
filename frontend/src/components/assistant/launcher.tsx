"use client";

import clsx from "clsx";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { LoaderMark, Mark } from "../brand";
import { useAssistant } from "./session";

// The panel, the conversation view and the answer renderers load on first use (or when the pointer or focus rests
// on the launcher), so pages that never open the assistant do not carry them. Not React.lazy: a lazy panel behind
// Suspense commits its empty fallback first, and React then holds the arrived panel back until 300 ms after that
// fallback, so the first open always took about 370 ms even when the code came in 20 ms.
type PanelType = (typeof import("./panel"))["default"];
let loaded: PanelType | null = null;
const load = () =>
  import("./panel").then((m) => {
    loaded = m.default;
    return m.default;
  });
// Fetched ahead when the pointer or focus rests on the launcher; a failure here is handled when the panel is opened.
const prefetch = () => void load().catch(() => {});

const HELLO = "conexus-launcher-hello";

// Where the launcher would be in the way: the assistant's own page, and flows that need the person's full attention.
const HIDDEN = ["/assistant", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-student", "/onboarding"];

/**
 * A quiet, always-available way to ask about the page being viewed: the logo's mark, white on the brand colour, in a
 * round button with a soft brand halo at the bottom right, inside the page margin on desktop. The halo carries the
 * state, so it reads without motion too: wider under the pointer or focus, tighter on a press, amber while an answer
 * is being written. The mark's nodes light up once along the network on hover, and once when a session starts; it
 * never loops while idle. Pointer and keyboard users see a short label beside it. A dot marks an answer that arrived
 * with the panel closed. Styles: .launcher in globals.css.
 */
export function AssistantLauncher() {
  const pathname = usePathname();
  const { open, setOpen, pending, unseen, subject } = useAssistant();
  const [Panel, setPanel] = useState<PanelType | null>(() => loaded);
  // Once opened, the panel stays mounted while closed, so a conversation in progress keeps its state.
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  const button = useRef<HTMLButtonElement>(null);
  const hidden = HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const label = subject ? `Hỏi trợ lý về ${subject.label}` : "Hỏi trợ lý CoNexus";
  // The full page shows the same conversation; the panel beside it would be a second copy.
  const onFullPage = pathname === "/assistant";
  useEffect(() => {
    if (onFullPage && open) setOpen(false);
  }, [onFullPage, open, setOpen]);
  // Opened from here or from a page's own "ask" button: fetch the panel if it has not arrived. If it cannot be
  // fetched (offline), close again so the button is usable instead of waiting forever.
  useEffect(() => {
    if (!open || Panel) return;
    let live = true;
    load().then(
      (P) => live && setPanel(() => P),
      () => live && setOpen(false),
    );
    return () => {
      live = false;
    };
  }, [open, Panel, setOpen]);
  // One greeting per browser session, so the button is noticed on arrival and then stays still.
  useEffect(() => {
    const el = button.current;
    if (!el) return;
    try {
      if (sessionStorage.getItem(HELLO)) return;
      sessionStorage.setItem(HELLO, "1");
    } catch {
      return;
    }
    el.dataset.hello = "";
    const t = setTimeout(() => delete el.dataset.hello, 1600);
    return () => clearTimeout(t);
  }, [hidden]);
  const returnFocus = useCallback(() => setTimeout(() => button.current?.focus(), 0), []);
  const loading = open && !Panel;
  const busy = pending || loading;
  return (
    <>
      {!hidden && (!open || loading) && (
        <button
          ref={button}
          type="button"
          onPointerEnter={prefetch}
          onFocus={prefetch}
          onClick={() => setOpen(true)}
          aria-busy={loading || undefined}
          aria-label={loading ? `${label}, đang mở` : pending ? `${label}, đang trả lời` : unseen ? `${label} (có câu trả lời mới)` : label}
          data-pending={busy || undefined}
          className={clsx(
            "launcher group fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 grid size-12 place-items-center rounded-full",
            "bg-brand-strong text-white [--mark-node:white] hover:bg-[var(--brand-strong-hover)] active:bg-[var(--brand-strong-hover)]",
            "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand",
          )}
        >
          {busy ? <LoaderMark className="size-7" /> : <span aria-hidden className="launcher-mark grid"><Mark className="size-7" /></span>}
          {unseen && !loading && <span aria-hidden className="animate-in absolute -right-0.5 -top-0.5 size-3 rounded-full bg-accent ring-2 ring-surface" />}
          <span aria-hidden className="pointer-events-none absolute right-full top-1/2 mr-3 max-w-64 -translate-y-1/2 truncate rounded-md border border-line bg-surface px-2.5 py-1 text-[13px] font-medium text-ink opacity-0 shadow-pop transition-opacity duration-(--motion-reveal) group-hover:opacity-100 group-focus-visible:opacity-100">
            {label}
          </span>
        </button>
      )}
      {Panel && (wanted || open) && <Panel returnFocus={returnFocus} />}
    </>
  );
}
