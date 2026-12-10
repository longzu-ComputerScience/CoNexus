"use client";

import { Loader2 } from "lucide-react";
import { forwardRef, useState } from "react";

import { buttonClass, type ButtonProps } from "./button-class";

/**
 * A button whose onClick returns a promise (an API call) shows the spinner and stays disabled until it settles, so the
 * press is acknowledged where it happened and a second press cannot send the request twice. `loading` still forces it.
 * `optimistic`: the action shows its result at once and handles repeated presses itself (a toggle), so no spinner.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, optimistic, className, children, disabled, type = "button", onClick, ...rest },
  ref,
) {
  const [running, setRunning] = useState(false);
  const busy = loading || running;
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass(variant, size, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={
        onClick &&
        ((e) => {
          const out = onClick(e) as unknown;
          if (out instanceof Promise && !optimistic) {
            setRunning(true);
            out.finally(() => setRunning(false)).catch(() => undefined); // the caller reports its own failure
          }
        })
      }
      {...rest}
    >
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});
