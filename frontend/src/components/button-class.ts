import clsx from "clsx";
import type { ButtonHTMLAttributes } from "react";

export type Variant = "primary" | "secondary" | "ghost" | "danger" | "link";
export type Size = "sm" | "md" | "lg";

// Response: a press shows in the first frame (a 1 px drop, compositor-only `translate`), colours follow within the
// press token. Not on a disabled button, and not on text links.
const base =
  "inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap " +
  "transition-[color,background-color,border-color,translate] duration-(--motion-press) ease-(--motion-ease-out) " +
  "disabled:opacity-50 disabled:cursor-not-allowed select-none";
const press = "enabled:active:translate-y-px [a&]:active:translate-y-px";
const variants: Record<Variant, string> = {
  primary: "bg-brand-strong text-white hover:bg-[var(--brand-strong-hover)]",
  secondary: "bg-surface text-ink border border-line-strong hover:bg-surface-2",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
  danger: "bg-surface text-bad border border-line-strong hover:bg-bad-soft",
  link: "text-brand-ink underline underline-offset-4 hover:decoration-2 px-0",
};
const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px]",
  md: "h-10 px-4 text-sm",
  lg: "h-11 px-5 text-[15px]",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", className?: string) {
  return clsx(base, variants[variant], variant !== "link" && [sizes[size], press], className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; optimistic?: boolean };

