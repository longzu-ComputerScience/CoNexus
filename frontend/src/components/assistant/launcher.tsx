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

// Where the launcher would be in the way: the assistant's own page, and flows that need the person's full attention.
const HIDDEN = ["/assistant", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-student", "/onboarding"];

/**
 * A quiet, always-available way to ask about the page being viewed: the logo's mark, white on the brand colour, in a
 * round button at the bottom right that fits the page margin on desktop. It never opens by itself and never animates
 * while idle; the mark turns a little under the pointer or a press, shows its loader while a question is being
 * answered or while the panel's code is still arriving, and a dot marks an answer that arrived with the panel closed.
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
  const returnFocus = useCallback(() => setTimeout(() => button.current?.focus(), 0), []);
  const loading = open && !Panel;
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
          aria-label={loading ? `${label}, đang mở` : unseen ? `${label} (có câu trả lời mới)` : label}
          title={label}
          className={clsx(
            "group fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 grid size-12 place-items-center rounded-full",
            "bg-brand-strong text-white shadow-pop [--mark-node:white]",
            "transition-[translate,background-color] duration-(--motion-press) ease-(--motion-ease-out) hover:bg-[var(--brand-strong-hover)] active:translate-y-px",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
          )}
        >
          {pending || loading ? (
            <LoaderMark className="size-7" />
          ) : (
            <span
              aria-hidden
              className="grid transition-transform duration-(--motion-reveal) ease-(--motion-ease-out) group-hover:rotate-[24deg] group-active:rotate-[48deg] motion-reduce:transition-none motion-reduce:group-hover:rotate-0 motion-reduce:group-active:rotate-0"
            >
              <Mark className="size-7" />
            </span>
          )}
          {unseen && !loading && <span aria-hidden className="absolute right-0 top-0 size-3 rounded-full bg-accent ring-2 ring-surface" />}
        </button>
      )}
      {Panel && (wanted || open) && <Panel returnFocus={returnFocus} />}
    </>
  );
}
