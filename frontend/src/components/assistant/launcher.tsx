"use client";

import clsx from "clsx";
import { usePathname } from "next/navigation";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { LoaderMark, Mark } from "../brand";
import { useAssistant } from "./session";

// The panel, the conversation view and the answer renderers load on first use (or when the pointer or focus rests
// on the launcher), so pages that never open the assistant do not carry them.
const load = () => import("./panel");
const Panel = lazy(load);

// Where the launcher would be in the way: the assistant's own page, and flows that need the person's full attention.
const HIDDEN = ["/assistant", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/verify-student", "/onboarding"];

/**
 * A quiet, always-available way to ask about the page being viewed: the logo's mark in a round button at the
 * bottom right. It never opens by itself and never animates while idle; it shows the mark's loader only while a
 * question is actually being answered, and a dot when an answer arrived with the panel closed.
 */
export function AssistantLauncher() {
  const pathname = usePathname();
  const { open, setOpen, pending, unseen, subject } = useAssistant();
  const [wanted, setWanted] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hidden = HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const label = subject ? `Hỏi trợ lý về ${subject.label}` : "Hỏi trợ lý CoNexus";
  // The full page shows the same conversation; the panel beside it would be a second copy.
  const onFullPage = pathname === "/assistant";
  useEffect(() => {
    if (onFullPage && open) setOpen(false);
  }, [onFullPage, open, setOpen]);
  return (
    <>
      {!hidden && !open && (
        <button
          ref={button}
          type="button"
          onPointerEnter={() => void load()}
          onFocus={() => void load()}
          onClick={() => {
            setWanted(true);
            setOpen(true);
          }}
          aria-label={unseen ? `${label} (có câu trả lời mới)` : label}
          title={label}
          className={clsx(
            "fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 grid size-12 place-items-center rounded-full",
            "border border-line-strong bg-surface text-ink shadow-pop",
            "transition-[translate,background-color] duration-(--motion-press) ease-(--motion-ease-out) hover:bg-surface-2 active:translate-y-px",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
          )}
        >
          {pending ? <LoaderMark className="size-6" /> : <span aria-hidden><Mark className="size-6" /></span>}
          {unseen && <span aria-hidden className="absolute right-0.5 top-0.5 size-2.5 rounded-full bg-brand ring-2 ring-surface" />}
        </button>
      )}
      {(wanted || open) && (
        <Suspense fallback={null}>
          <Panel returnFocus={() => setTimeout(() => button.current?.focus(), 0)} />
        </Suspense>
      )}
    </>
  );
}
