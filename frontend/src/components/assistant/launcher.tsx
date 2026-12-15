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
 * An always-available way to ask about the page being viewed: a deep, slightly see-through teal pill at the bottom
 * right with the CoNexus mark and name, on every screen. Under the pointer or keyboard focus a tooltip says what it
 * does ("Hỏi trợ lý", or "Hỏi trợ lý về …" when the page is about something), and the accessible name says the same
 * with the name in it. A ring carries the state, so it reads without motion too: under the pointer or focus, and amber
 * while an answer is being written. While it is on screen (the panel closed), two translucent rings spread from it and
 * fade a beat apart every 3 s, paused while the tab is hidden; once per session a pass of light also runs along the
 * mark's nodes. With reduced motion it is simply there. A dot marks an answer that arrived with the panel closed.
 * Styles: .launcher in globals.css.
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
  const tip = subject ? `Hỏi trợ lý về ${subject.label}` : "Hỏi trợ lý";
  const label = subject ? `Hỏi trợ lý CoNexus về ${subject.label}` : "Hỏi trợ lý CoNexus";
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
    } catch {
      return;
    }
    // Marked as done only once it has played, so an effect that is undone at once (Strict Mode, leaving the page
    // within the second) neither leaves the greeting stuck on nor uses up the session's one greeting.
    el.dataset.hello = "";
    const t = setTimeout(() => {
      delete el.dataset.hello;
      try {
        sessionStorage.setItem(HELLO, "1");
      } catch {
        /* storage unavailable: it may greet again on the next page */
      }
    }, 1000);
    return () => {
      clearTimeout(t);
      delete el.dataset.hello;
    };
  }, [hidden]);
  // The rings pause while the tab is hidden, and pick up where they were when it is shown again.
  useEffect(() => {
    const el = button.current;
    if (!el) return;
    const sync = () => {
      if (document.hidden) el.dataset.paused = "";
      else delete el.dataset.paused;
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [hidden, open]);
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
            "launcher group fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 flex h-12 items-center gap-2 rounded-full pl-3 pr-4",
            "whitespace-nowrap text-[15px] font-semibold",
            "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[color:var(--focus)]",
          )}
        >
          <span aria-hidden className="launcher-mark grid">{busy ? <LoaderMark className="size-6" /> : <Mark className="size-6" />}</span>
          {/* Read out through aria-label, which contains this same word (label in name). */}
          <span aria-hidden>CoNexus</span>
          {unseen && !loading && <span aria-hidden className="animate-in absolute right-0 top-0 size-3 rounded-full bg-accent ring-2 ring-surface" />}
          {/* The tooltip repeats the accessible name, so it is hidden from assistive technology. */}
          <span aria-hidden data-launcher-tip className="pointer-events-none absolute bottom-full right-0 mb-3 max-w-64 truncate rounded-md border border-line bg-surface px-2.5 py-1 text-[13px] font-medium text-ink opacity-0 shadow-pop transition-opacity duration-(--motion-reveal) group-hover:opacity-100 group-focus-visible:opacity-100">
            {tip}
          </span>
        </button>
      )}
      {Panel && (wanted || open) && <Panel returnFocus={returnFocus} />}
    </>
  );
}
