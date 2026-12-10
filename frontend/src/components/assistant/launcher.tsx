"use client";

import clsx from "clsx";
import { usePathname } from "next/navigation";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";

import { LoaderMark, Mark } from "../brand";
import { useAssistant } from "./session";

// The panel, the conversation view and the answer renderers load on first use (or when the pointer or focus rests
// on the launcher), so pages that never open the assistant do not carry them.
const load = () => import("./panel");
const Panel = lazy(load);

// Where the launcher would be in the way: the assistant's own page, and flows that need the person's full attention.
const HIDDEN = ["/assistant", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-student", "/onboarding"];

/**
 * Mounts inside the panel's Suspense boundary, so it runs only once the panel's code has arrived. A layout effect,
 * so a panel that was already loaded never paints the loading state for a frame.
 */
function Ready({ onReady }: { onReady: (ready: boolean) => void }) {
  useLayoutEffect(() => onReady(true), [onReady]);
  return null;
}

/**
 * A quiet, always-available way to ask about the page being viewed: the logo's mark, white on the brand colour, in a
 * round button at the bottom right that fits the page margin on desktop. It never opens by itself and never animates
 * while idle; the mark turns a little under the pointer or a press, shows its loader while a question is being
 * answered or while the panel loads for the first time, and a dot marks an answer that arrived with the panel closed.
 */
export function AssistantLauncher() {
  const pathname = usePathname();
  const { open, setOpen, pending, unseen, subject } = useAssistant();
  const [wanted, setWanted] = useState(false);
  const [ready, setReady] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hidden = HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const label = subject ? `Hỏi trợ lý về ${subject.label}` : "Hỏi trợ lý CoNexus";
  // The full page shows the same conversation; the panel beside it would be a second copy.
  const onFullPage = pathname === "/assistant";
  useEffect(() => {
    if (onFullPage && open) setOpen(false);
  }, [onFullPage, open, setOpen]);
  // Opened before the panel's code arrived (first use on a slow connection): the button stays and says it is loading.
  const loading = open && !ready;
  return (
    <>
      {!hidden && (!open || loading) && (
        <button
          ref={button}
          type="button"
          onPointerEnter={() => void load()}
          onFocus={() => void load()}
          onClick={() => {
            setWanted(true);
            setOpen(true);
          }}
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
      {(wanted || open) && (
        <Suspense fallback={null}>
          <Ready onReady={setReady} />
          <Panel returnFocus={() => setTimeout(() => button.current?.focus(), 0)} />
        </Suspense>
      )}
    </>
  );
}
