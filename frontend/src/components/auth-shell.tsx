import type { ReactNode } from "react";

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col px-4 pb-16 pt-10 sm:pt-16">
      <h1 className="text-[24px] font-semibold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-1.5 text-[15px] text-ink-2">{subtitle}</p>}
      <div className="mt-6 rounded-lg border border-line bg-surface p-5 sm:p-6">{children}</div>
      {footer && <div className="mt-5 text-center text-sm text-ink-2">{footer}</div>}
    </div>
  );
}

export function safeNext(next: string | null | undefined, fallback = "/"): string {
  // Only same-site relative paths; prevents open redirects via ?next=.
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
