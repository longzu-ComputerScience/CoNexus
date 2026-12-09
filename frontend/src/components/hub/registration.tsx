"use client";

import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { RegistrationForm } from "@/lib/registration";
import { track } from "@/lib/track";

/** Fired by the header's "Chọn biểu mẫu đăng ký" button: scroll to the registration milestone and open its forms. */
export const OPEN_REGISTRATION_EVENT = "conexus:open-registration";
export const REGISTRATION_ANCHOR = "registration-forms";

export function openRegistrationForms() {
  window.dispatchEvent(new Event(OPEN_REGISTRATION_EVENT));
}

/**
 * The organiser's forms, one per audience, inside the registration milestone. A native button is the disclosure, so
 * Enter and Space toggle it and screen readers announce the expanded state. Opened from the header button or a link
 * to #registration-forms, it scrolls into view and takes focus.
 */
export function RegistrationForms({ forms, slug }: { forms: RegistrationForm[]; slug: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  useEffect(() => {
    const reveal = () => {
      setOpen(true);
      requestAnimationFrame(() => {
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.getElementById(REGISTRATION_ANCHOR)?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        button.current?.focus({ preventScroll: true });
      });
    };
    window.addEventListener(OPEN_REGISTRATION_EVENT, reveal);
    const revealFromHash = () => { if (window.location.hash === `#${REGISTRATION_ANCHOR}`) reveal(); };
    window.addEventListener("hashchange", revealFromHash);
    revealFromHash();
    return () => {
      window.removeEventListener(OPEN_REGISTRATION_EVENT, reveal);
      window.removeEventListener("hashchange", revealFromHash);
    };
  }, []);
  return (
    <div id={REGISTRATION_ANCHOR} className="mt-1.5 scroll-mt-24">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-md text-[14px] font-medium text-brand-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <ChevronDown className={clsx("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
        Biểu mẫu đăng ký theo đối tượng ({forms.length})
      </button>
      <ul id={listId} hidden={!open} className="mt-2 space-y-2 border-l-2 border-brand/30 pl-3 text-[14px]">
        {forms.map((form, i) => (
          <li key={form.url}>
            <a className="link" href={form.url} target="_blank" rel="noopener noreferrer" onClick={() => track("registration_click", slug)}>
              {form.label || `Biểu mẫu đăng ký ${i + 1}`}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
