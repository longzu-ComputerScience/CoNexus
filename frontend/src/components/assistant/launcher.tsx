"use client";

import clsx from "clsx";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";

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

/*
 * The launcher can be moved on every screen: press it and move. Where it was left is kept in this browser as the edge
 * (left or right) and a height between 0 (the highest it may go, under the header) and 1 (the lowest, the default).
 * The page works out the pixels from those (.launcher in globals.css), so the place still holds after a resize, a
 * turn of the phone or a change across 768 px. A saved value that does not read as a place, or storage that refuses,
 * leaves the default: bottom right.
 */
type Place = { side: "left" | "right"; y: number };
const DEFAULT_PLACE: Place = { side: "right", y: 1 };
const PLACE = "conexus-launcher-place";
const SLOP = 6; // a press that moves less than this is still a press (a hand that shakes a little)
const TAP_WAIT = 60; // a touch let go in place with no click after it (a long press): open it anyway after this

let remembered: string | null = null; // the last place chosen, for when storage refuses it
let refused = false;
const watchers = new Set<() => void>();
function watchPlace(notify: () => void) {
  watchers.add(notify);
  const fromOtherTab = (e: StorageEvent) => e.key === PLACE && notify();
  window.addEventListener("storage", fromOtherTab);
  return () => {
    watchers.delete(notify);
    window.removeEventListener("storage", fromOtherTab);
  };
}
function savedPlace(): string | null {
  if (refused) return remembered;
  try {
    return localStorage.getItem(PLACE);
  } catch {
    return remembered;
  }
}
function keepPlace(place: Place) {
  remembered = JSON.stringify(place);
  try {
    localStorage.setItem(PLACE, remembered);
    refused = false;
  } catch {
    refused = true; // kept for this visit only
  }
  watchers.forEach((notify) => notify());
}
function readPlace(raw: string | null): Place {
  try {
    const v: unknown = JSON.parse(raw ?? "null");
    if (v && typeof v === "object" && "side" in v && "y" in v) {
      const { side, y } = v as { side: unknown; y: unknown };
      if ((side === "left" || side === "right") && typeof y === "number" && y >= 0 && y <= 1) return { side, y };
    }
  } catch {
    /* not a place: the default */
  }
  return DEFAULT_PLACE;
}

/** The box the launcher may move in, in pixels now: the same edges the stylesheet keeps it within (.launcher-bounds). */
function bounds(): DOMRect {
  const probe = document.createElement("div");
  probe.className = "launcher-bounds";
  document.body.append(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  return box;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Told to the toasts (components/toast.tsx) whenever the launcher has settled somewhere, so they can keep clear of it. */
const MOVED = "conexus:launcher-moved";

/**
 * From where the launcher was let go to where it now rests (its edge): a short glide, or at once with reduced motion.
 * `transform` is free for this; the stylesheet's own press and hover effects use `translate` and `scale`.
 */
function settle(el: HTMLElement, from: DOMRect) {
  const to = el.getBoundingClientRect();
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  const done = () => {
    el.style.removeProperty("transition");
    el.removeEventListener("transitionend", done);
    window.dispatchEvent(new Event(MOVED));
  };
  if ((!dx && !dy) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
  el.style.transition = "none";
  el.style.transform = `translate(${dx}px, ${dy}px)`;
  void el.offsetWidth; // start from there
  el.style.transition = "transform 220ms var(--motion-ease-out)";
  el.style.removeProperty("transform");
  el.addEventListener("transitionend", done);
  setTimeout(done, 300);
}

// While it is carried, the browser must not start its own drag (of a link under the pointer's starting point, with a
// mouse): that would cancel the pointer and drop the launcher back.
const noNativeDrag = (e: Event) => e.preventDefault();

type Gesture = { id: number; x0: number; y0: number; x: number; y: number; lifted: boolean; dx: number; dy: number; box: DOMRect | null };

/**
 * An always-available way to ask about the page being viewed: a deep, slightly see-through teal pill at the bottom
 * right with the CoNexus mark and name, on every screen. Under the pointer or keyboard focus a tooltip says what it
 * does ("Hỏi trợ lý", or "Hỏi trợ lý về …" when the page is about something), and the accessible name says the same
 * with the name in it. A ring carries the state, so it reads without motion too: under the pointer or focus, and amber
 * while an answer is being written. While it is on screen (the panel closed), two translucent rings spread from it and
 * fade a beat apart every 3 s, paused while the tab is hidden; once per session a pass of light also runs along the
 * mark's nodes. With reduced motion it is simply there. A dot marks an answer that arrived with the panel closed.
 * Pressed and moved, it follows the pointer or finger to either edge, at any height, and stays there (see Place above).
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

  // Moving it. Pressed and let go in place, it opens the assistant. Pressed and moved past a few pixels, it follows the
  // mouse or finger at once (a touch that starts on it moves it, not the page; touch-action in globals.css); let go,
  // it rests on the nearer edge at that height. A gesture the browser cancels, or Escape, puts it back where it was.
  // Neither opens the assistant.
  const place = readPlace(useSyncExternalStore(watchPlace, savedPlace, () => null));
  const gesture = useRef<Gesture | null>(null);
  const swallowClick = useRef(false);
  const tapTimer = useRef(0);
  const follow = (el: HTMLElement, g: Gesture) => {
    const box = g.box!;
    el.style.left = `${clamp(g.x - g.dx, box.left, box.right - el.offsetWidth)}px`;
    el.style.top = `${clamp(g.y - g.dy, box.top, box.bottom - el.offsetHeight)}px`;
    el.style.right = el.style.bottom = "auto";
  };
  const lift = (el: HTMLElement, g: Gesture) => {
    const r = el.getBoundingClientRect();
    // Held by the same point it was pressed at, so it does not jump to the pointer when the move begins.
    Object.assign(g, { lifted: true, box: bounds(), dx: g.x0 - r.left, dy: g.y0 - r.top });
    el.dataset.dragging = "";
    document.addEventListener("dragstart", noNativeDrag, true);
    follow(el, g);
  };
  const release = (el: HTMLElement, keep: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.lifted) return;
    document.removeEventListener("dragstart", noNativeDrag, true);
    swallowClick.current = true; // the end of a move is not a press
    const from = el.getBoundingClientRect();
    delete el.dataset.dragging;
    for (const p of ["left", "top", "right", "bottom"]) el.style.removeProperty(p);
    if (keep && g.box) {
      const span = g.box.height - from.height;
      const y = span > 0 ? clamp((from.top - g.box.top) / span, 0, 1) : 1;
      const side = from.left + from.width / 2 < window.innerWidth / 2 ? "left" : "right";
      flushSync(() => keepPlace({ side, y: Math.round(y * 1e4) / 1e4 }));
    }
    settle(el, from);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    swallowClick.current = false;
    clearTimeout(tapTimer.current);
    if (!e.isPrimary || e.button !== 0) return;
    gesture.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, lifted: false, dx: 0, dy: 0, box: null };
    // Every move of this pointer comes here, even one fast enough to leave the button before the first event.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone: its cancel or up event ends the gesture */
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    g.x = e.clientX;
    g.y = e.clientY;
    if (g.lifted) follow(e.currentTarget, g);
    else if (Math.hypot(g.x - g.x0, g.y - g.y0) > SLOP) lift(e.currentTarget, g);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (g.lifted) return release(e.currentTarget, true);
    gesture.current = null;
    // Let go in place: the click that follows opens it. A long touch may end with no click (the browser took it as a
    // long press), so a touch or pen opens it a moment later unless that click has come.
    if (e.pointerType !== "mouse") tapTimer.current = window.setTimeout(() => setOpen(true), TAP_WAIT);
  };
  // Cancelled by the browser, or the capture lost mid-move: back where it was.
  const onPointerCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (gesture.current?.id === e.pointerId) release(e.currentTarget, false);
  };
  // At the end of a page the footer's links come up from the bottom. With the launcher left low, on the left (where
  // those links start) or on a screen below lg (where they wrap across), the footer keeps that much room below them
  // (--launcher-reach, read by the site layout), so no link ends under it. Worked out from the place, not the button's
  // box, which may still be gliding to its edge.
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      if (hidden) return root.style.removeProperty("--launcher-reach");
      const box = bounds();
      const reach = window.innerHeight - (box.top + Math.max(0, box.height - 48) * place.y);
      const inTheWay = (place.side === "left" || window.innerWidth < 1024) && reach <= 220;
      root.style.setProperty("--launcher-reach", inTheWay ? `${Math.ceil(reach + 8)}px` : "0px");
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [hidden, place.side, place.y]);
  useEffect(
    () => () => {
      clearTimeout(tapTimer.current);
      gesture.current = null;
      document.removeEventListener("dragstart", noNativeDrag, true);
    },
    [],
  );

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
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          onContextMenu={(e) => gesture.current && e.preventDefault()}
          onKeyDown={(e) => {
            swallowClick.current = false;
            if (e.key === "Escape" && gesture.current) release(e.currentTarget, false);
          }}
          onClick={() => {
            clearTimeout(tapTimer.current);
            if (swallowClick.current) swallowClick.current = false;
            else setOpen(true);
          }}
          data-side={place.side}
          style={{ "--launcher-y": place.y } as CSSProperties}
          aria-busy={loading || undefined}
          aria-label={loading ? `${label}, đang mở` : pending ? `${label}, đang trả lời` : unseen ? `${label} (có câu trả lời mới)` : label}
          data-pending={busy || undefined}
          className={clsx(
            "launcher group fixed z-30 flex h-12 items-center gap-2 rounded-full pl-3 pr-4",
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
