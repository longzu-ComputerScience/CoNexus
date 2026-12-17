import clsx from "clsx";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, Info, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import type {
  ComponentProps,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { forwardRef } from "react";

import { buttonClass, type Size, type Variant } from "./button-class";

// The button itself needs state (a pending onClick), so it lives in a client module; this module stays usable from
// server components.
export { Button } from "./button";
export { buttonClass };

export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  ...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={buttonClass(variant, size, className)} {...rest} />;
}

const fieldBase =
  "rounded-md border border-line-strong bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3 " +
  "hover:border-ink-3 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 " +
  "disabled:bg-surface-2 disabled:text-ink-3 aria-[invalid=true]:border-bad";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={clsx(fieldBase, "h-10 w-full", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={clsx(fieldBase, "w-full py-2 leading-relaxed", className)} {...rest} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref,
) {
  return (
    <select ref={ref} className={clsx(fieldBase, "h-10 pr-8", className ?? "w-full")} {...rest}>
      {children}
    </select>
  );
});

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  optional,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  optional?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-ink">
        {label}
        {optional && <span className="ml-1.5 font-normal text-ink-3">(không bắt buộc)</span>}
      </label>
      {children}
      {hint && !error && <p className="text-[13px] text-ink-3">{hint}</p>}
      {error && (
        <p className="flex items-center gap-1.5 text-[13px] text-bad" role="alert">
          <XCircle className="size-3.5 shrink-0" aria-hidden /> {error}
        </p>
      )}
    </div>
  );
}

export function Checkbox({ label, description, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; description?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1">
      <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--brand-strong)]" {...rest} />
      <span>
        <span className="block text-sm text-ink">{label}</span>
        {description && <span className="block text-[13px] text-ink-3">{description}</span>}
      </span>
    </label>
  );
}

type Tone = "neutral" | "brand" | "accent" | "good" | "bad" | "outline";
const tones: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink-2",
  brand: "bg-brand-soft text-brand-ink",
  accent: "bg-accent-soft text-accent",
  good: "bg-good-soft text-good",
  bad: "bg-bad-soft text-bad",
  outline: "border border-line-strong text-ink-2",
};

export function Badge({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[12px] font-medium leading-4", tones[tone], className)}>
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("skeleton", className)} aria-hidden />;
}

export function Spinner({ label = "Đang tải" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-ink-3" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden /> {label}
    </span>
  );
}

const noteIcons = { info: Info, good: CheckCircle2, warn: AlertTriangle, bad: XCircle, unknown: CircleHelp };
const noteTones = {
  info: "bg-surface-2 text-ink-2",
  good: "bg-good-soft text-good",
  warn: "bg-accent-soft text-accent",
  bad: "bg-bad-soft text-bad",
  unknown: "bg-surface-2 text-ink-2",
};

export function Note({
  tone = "info",
  title,
  children,
  action,
  className,
}: {
  tone?: keyof typeof noteIcons;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const Icon = noteIcons[tone];
  return (
    <div className={clsx("flex gap-3 rounded-md px-3.5 py-3 text-sm", noteTones[tone], className)} role={tone === "bad" ? "alert" : undefined}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={clsx(title && "mt-0.5", "text-ink-2")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-md text-sm text-ink-3">{children}</div>}
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  );
}

export function SectionTitle({ children, action, id }: { children: ReactNode; action?: ReactNode; id?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
      <h2 id={id} className="text-[17px] font-semibold tracking-tight text-ink">
        {children}
      </h2>
      {action}
    </div>
  );
}

/**
 * A section that opens and closes under its own heading (the heading holds the button, as in an accordion). The
 * content stays mounted while closed, so what was typed or loaded inside survives closing it.
 */
export function Disclosure({
  id,
  title,
  summary,
  open,
  onOpenChange,
  children,
  className,
}: {
  id: string;
  title: ReactNode;
  summary?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={clsx("scroll-mt-20 rounded-lg border border-line bg-surface", className)}>
      <h2 id={`${id}-title`} className="text-[17px] font-semibold tracking-tight text-ink">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => onOpenChange(!open)}
          className="flex min-h-14 w-full items-center gap-3 rounded-lg px-4 py-3 text-left hover:bg-surface-2/60"
        >
          <span className="min-w-0 flex-1">
            {title}
            {summary && <span className="mt-0.5 block text-[13px] font-normal tracking-normal text-ink-3">{summary}</span>}
          </span>
          <ChevronDown aria-hidden className={clsx("size-4 shrink-0 text-ink-3 transition-transform", open && "rotate-180")} />
        </button>
      </h2>
      <div id={`${id}-body`} hidden={!open} className="border-t border-line p-4">
        {children}
      </div>
    </section>
  );
}

export function Panel({ className, children, as: As = "section" }: { className?: string; children: ReactNode; as?: "section" | "div" | "aside" }) {
  return <As className={clsx("rounded-lg border border-line bg-surface", className)}>{children}</As>;
}

const TINTS = ["software", "ai-data", "design", "business", "marketing", "research", "communication", "science", "management"];

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts.length > 1 ? parts[0][0] : "") + (parts[parts.length - 1]?.[0] ?? "")).toUpperCase() || "?";
}

/** The colour that always belongs to this name. */
export function tintOf(name: string) {
  let hash = 0;
  for (const c of name.trim()) hash = (hash * 31 + c.codePointAt(0)!) >>> 0;
  return `var(--dom-${TINTS[hash % TINTS.length]})`;
}

/** Initials on a colour that always belongs to the same name, so people are told apart at a glance. */
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const tint = tintOf(name);
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center rounded-full font-semibold"
      style={{ width: size, height: size, fontSize: Math.max(11, size * 0.36), color: tint, background: `color-mix(in srgb, ${tint} 15%, var(--surface))` }}
    >
      {initials(name)}
    </span>
  );
}

export function KeyValue({ label, children, muted }: { label: string; children: ReactNode; muted?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 py-2 text-sm">
      <dt className="text-ink-3">{label}</dt>
      <dd className={clsx(muted ? "text-ink-3 italic" : "text-ink")}>{children}</dd>
    </div>
  );
}
