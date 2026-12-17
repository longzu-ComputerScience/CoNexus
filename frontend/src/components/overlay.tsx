"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import clsx from "clsx";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "./ui";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide,
  scrollBody,
  drawer,
  fallbackFocus,
  preferFallbackFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /**
   * Long content on a small screen: the title and the footer's actions stay in view and only the content between them
   * scrolls. The height follows the dynamic viewport, so it shrinks when the visible area does (an on-screen keyboard
   * in browsers that resize the viewport for it).
   */
  scrollBody?: boolean;
  /** Side panel on desktop, bottom sheet on phones. Both keep the actions visible. */
  drawer?: boolean;
  /** When acting on an item removes the button that opened this dialog. */
  fallbackFocus?: string | (() => HTMLElement | null);
  preferFallbackFocus?: boolean;
}) {
  // Radix sends focus back to a Dialog.Trigger on close; these dialogs are opened from ordinary buttons (and often
  // unmounted on close), so without this the keyboard lands on the page body. Return it to whatever opened the dialog.
  const opener = useRef<HTMLElement | null>(null);
  const focusProps = {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    },
    onCloseAutoFocus: (e: Event) => {
      const fallback = () => typeof fallbackFocus === "function" ? fallbackFocus() : fallbackFocus ? document.getElementById(fallbackFocus) : null;
      const original = () => opener.current;
      for (const find of preferFallbackFocus ? [fallback, original] : [original, fallback]) {
        const el = find();
        if (!el?.isConnected) continue;
        el.focus({ preventScroll: true });
        if (document.activeElement === el) {
          e.preventDefault();
          break;
        }
      }
    },
  };
  if (scrollBody || drawer) {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[var(--overlay)] dialog-overlay" />
          <DialogPrimitive.Content
            {...focusProps}
            className={clsx(
              "fixed z-50 flex flex-col border border-line bg-surface shadow-pop dialog-in",
              drawer
                ? "inset-x-0 bottom-0 max-h-[90dvh] rounded-t-xl pb-[env(safe-area-inset-bottom)] sm:inset-y-0 sm:left-auto sm:max-h-none sm:w-[28rem] sm:rounded-none"
                : ["left-1/2 top-1/2 max-h-[min(88vh,calc(100dvh-24px))] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-xl", wide ? "max-w-2xl" : "max-w-md"],
            )}
          >
            <div className="shrink-0 px-5 pt-5">
              <div className="flex items-start justify-between gap-4">
                <DialogPrimitive.Title className="text-[17px] font-semibold text-ink">{title}</DialogPrimitive.Title>
                <DialogPrimitive.Close className="-mr-2 -mt-2 grid size-10 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng">
                  <X className="size-4" />
                </DialogPrimitive.Close>
              </div>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-sm text-ink-3">{description}</DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
              )}
            </div>
            {/* Padded on every side so focus rings inside are not clipped by the scroll edge. */}
            {children && <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-1 pt-4">{children}</div>}
            {footer && <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[var(--overlay)] dialog-overlay" />
        <DialogPrimitive.Content
          {...focusProps}
          className={clsx(
            "fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto",
            "rounded-xl border border-line bg-surface p-5 shadow-pop dialog-in",
            wide ? "max-w-2xl" : "max-w-md",
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <DialogPrimitive.Title className="text-[17px] font-semibold text-ink">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="-mr-1 -mt-1 rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng">
              <X className="size-4" />
            </DialogPrimitive.Close>
          </div>
          {description ? (
            <DialogPrimitive.Description className="mt-1 text-sm text-ink-3">{description}</DialogPrimitive.Description>
          ) : (
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
          )}
          {children && <div className="mt-4">{children}</div>}
          {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * Asks before an action with lasting consequences, and says what they are. While the action runs the buttons wait
 * (one press sends one request); on success it closes, on failure it stays open so the person can retry or cancel
 * (the action reports its own error). Without `onConfirm` it only explains, with a single close button.
 */
export function Confirm({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  danger,
  onConfirm,
  fallbackFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm?: () => Promise<unknown>;
  fallbackFocus?: () => HTMLElement | null;
}) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  async function run() {
    if (!onConfirm || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      // The action has told the person what failed; keep the dialog for another try.
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      fallbackFocus={fallbackFocus}
      footer={
        onConfirm ? (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>Hủy</Button>
            <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={run}>{confirmLabel}</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Đã hiểu</Button>
        )
      }
    />
  );
}

/** A panel that slides up from the bottom edge (phones): keeps the page and its results underneath. */
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  footer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[var(--overlay)] dialog-overlay" />
        <DialogPrimitive.Content className="sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-xl border-t border-line bg-surface shadow-pop">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <DialogPrimitive.Title className="text-[16px] font-semibold text-ink">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
            <DialogPrimitive.Close className="-mr-1.5 rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng">
              <X className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
          {footer && <div className="border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Tabs({
  value,
  onValueChange,
  items,
  children,
  className,
  activation = "automatic",
}: {
  value: string;
  onValueChange: (v: string) => void;
  items: { value: string; label: ReactNode; count?: number }[];
  children: ReactNode;
  className?: string;
  /** "manual" for tabs whose panels load or compute a lot: arrow keys move focus, Enter or Space opens the panel. */
  activation?: "automatic" | "manual";
}) {
  const list = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [bar, setBar] = useState<{ x: number; w: number; moved: boolean } | null>(null);
  // A value that names no tab (a stale deep link, a tab the viewer lost access to) falls back to the first one,
  // instead of showing no panel at all.
  const current = items.some((i) => i.value === value) ? value : (items[0]?.value ?? value);
  // On narrow screens the tab row scrolls: keep the active tab in view and fade the edge while tabs are hidden.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    // Continuity: one indicator that moves from the old tab to the new one, not a border that jumps.
    const place = () => {
      const active = el.querySelector<HTMLElement>('[data-state="active"]');
      if (active) setBar((b) => ({ x: active.offsetLeft, w: active.offsetWidth, moved: b !== null }));
    };
    // Scroll only the tab row, never the page (scrollIntoView would also scroll the window vertically).
    const active = el.querySelector<HTMLElement>('[data-state="active"]');
    if (active && (active.offsetLeft < el.scrollLeft || active.offsetLeft + active.offsetWidth > el.scrollLeft + el.clientWidth)) {
      el.scrollLeft = active.offsetLeft - 16;
    }
    check();
    place();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(() => {
      check();
      place();
    });
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [current, items.length]);
  return (
    <TabsPrimitive.Root value={current} onValueChange={onValueChange} activationMode={activation} className={className}>
      <TabsPrimitive.List
        ref={list}
        data-indicator={bar ? "" : undefined}
        className={clsx(
          "group/tabs relative flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]",
          more && "[mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]",
        )}
        aria-label="Các mục"
      >
        {items.map((it) => (
          <TabsPrimitive.Trigger
            key={it.value}
            value={it.value}
            className={clsx(
              "relative -mb-px flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 text-sm text-ink-3 max-sm:px-2.5",
              "transition-colors duration-(--motion-press) hover:text-ink data-[state=active]:font-medium data-[state=active]:text-ink",
              // Until the indicator has measured its place (first paint), the active tab draws its own underline.
              "data-[state=active]:border-brand group-data-[indicator]/tabs:data-[state=active]:border-transparent",
            )}
          >
            {it.label}
            {it.count !== undefined && <span className="tabular text-[12px] text-ink-3">{it.count}</span>}
          </TabsPrimitive.Trigger>
        ))}
        {bar && (
          <span
            aria-hidden
            className={clsx(
              "pointer-events-none absolute bottom-0 left-0 h-0.5 w-px origin-left bg-brand",
              bar.moved && "transition-[translate,scale] duration-(--motion-reveal) ease-(--motion-ease-move) motion-reduce:transition-none",
            )}
            style={{ translate: `${bar.x}px 0`, scale: `${bar.w} 1` }}
          />
        )}
      </TabsPrimitive.List>
      {children}
    </TabsPrimitive.Root>
  );
}

export const TabPanel = ({ value, children }: { value: string; children: ReactNode }) => (
  <TabsPrimitive.Content value={value} className="tab-panel pt-4 focus-visible:outline-none">
    {children}
  </TabsPrimitive.Content>
);

export function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={200}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            sideOffset={6}
            className="z-50 max-w-xs rounded-md bg-ink px-2.5 py-1.5 text-[12px] leading-snug text-surface shadow-pop animate-in"
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
