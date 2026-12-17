"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";

import { Buddy } from "./buddy";
import { type Subject, useAssistant } from "./session";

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
 * (left or right) and a height between 0 (the highest it may rest, in the lower part of the screen) and 1 (the lowest,
 * the default). The page works out the pixels from those (.launcher in globals.css), so the place still holds after a
 * resize, a turn of the phone or a change across 640 px. A saved value that does not read as a place, or storage that
 * refuses, leaves the default: bottom right.
 */
type Place = { side: "left" | "right"; y: number };
const DEFAULT_PLACE: Place = { side: "right", y: 1 };
const PLACE = "conexus-launcher-rest";
// Up to this version it could be left right under the header, where a slip of the hand put it over the page's top
// corner for good. Those places are dropped, not converted.
const OLD_PLACE = "conexus-launcher-place";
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

/** What it says on arriving, once per browser session. */
function greeting(subject: Subject | null): string {
  if (subject?.kind === "competition") return "Cần hỏi gì về cuộc thi này không?";
  if (subject?.kind === "team") return "Để mình xem đội còn thiếu gì nhé?";
  return "Chào bạn, mình giúp tìm cuộc thi nhé?";
}
const GREETS_FOR = 4600;

type Act = "arrive" | "wave" | "blink" | "look" | "hop";
const ACT_MS: Record<Act, number> = { arrive: 640, wave: 1200, blink: 240, look: 1850, hop: 920 };

/**
 * An always-available way to ask about the page being viewed: the assistant's character, standing at the bottom right
 * of every screen. Once per session it arrives, waves and says hello; under the pointer or keyboard focus it waves and
 * says what it does ("Hỏi trợ lý về …"), which the accessible name says too. Now and then it blinks or looks around,
 * and with a mouse its eyes follow the pointer; between those short moves nothing runs. It thinks while an answer is
 * being written, and hops with a smile and says so when one has arrived with the panel closed. With reduced motion it
 * changes face and speaks, but does not move. Pressed and moved, it follows the pointer or finger and rests on the
 * nearer edge (see Place above). Styles: .launcher and .buddy in globals.css.
 */
export function AssistantLauncher() {
  const pathname = usePathname();
  const { open, setOpen, pending, unseen, subject } = useAssistant();
  const [Panel, setPanel] = useState<PanelType | null>(() => loaded);
  // Once opened, the panel stays mounted while closed, so a conversation in progress keeps its state.
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  const button = useRef<HTMLButtonElement>(null);
  const actTimer = useRef(0);
  const [greets, setGreets] = useState(false);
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
  const act = useCallback((what: Act) => {
    const el = button.current;
    if (!el || el.dataset.dragging !== undefined) return;
    clearTimeout(actTimer.current);
    el.dataset.do = what;
    actTimer.current = window.setTimeout(() => delete el.dataset.do, ACT_MS[what]);
  }, []);
  // One greeting per browser session: it arrives, waves and speaks, then stands still.
  useEffect(() => {
    if (hidden || !button.current) return;
    try {
      if (sessionStorage.getItem(HELLO)) return;
    } catch {
      return;
    }
    // Marked as done only once it has begun, so an effect undone at once (Strict Mode, leaving the page) does not use
    // up the session's one greeting. The wait lets the page itself come first.
    const timers = [
      setTimeout(() => {
        setGreets(true);
        act("wave");
        try {
          sessionStorage.setItem(HELLO, "1");
        } catch {
          /* storage unavailable: it may greet again on the next page */
        }
      }, 900),
      setTimeout(() => setGreets(false), 900 + GREETS_FOR),
    ];
    act("arrive");
    return () => {
      timers.forEach(clearTimeout);
      setGreets(false);
    };
  }, [hidden, act]);
  // A sign of life every few seconds, never two alike in a row, and none while the tab is hidden or it is busy.
  const resting = !hidden && !open && !pending && !unseen;
  useEffect(() => {
    if (!resting || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let n = 0;
    let t = 0;
    const next = () => {
      t = window.setTimeout(() => {
        if (!document.hidden && button.current?.dataset.do === undefined) act(++n % 4 === 0 ? "look" : "blink");
        next();
      }, 3200 + Math.random() * 3600);
    };
    next();
    return () => clearTimeout(t);
  }, [resting, act]);
  useEffect(() => {
    if (unseen) act("hop");
  }, [unseen, act]);
  // With a mouse, its eyes follow the pointer: one style change per frame at most, only while the pointer moves.
  useEffect(() => {
    if (!resting || !window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return;
    let frame = 0;
    const follow = (e: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const el = button.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const far = Math.max(Math.hypot(dx, dy), 60);
        el.style.setProperty("--look-x", (dx / far).toFixed(2));
        el.style.setProperty("--look-y", (dy / far).toFixed(2));
      });
    };
    window.addEventListener("pointermove", follow, { passive: true });
    return () => {
      window.removeEventListener("pointermove", follow);
      cancelAnimationFrame(frame);
    };
  }, [resting]);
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
    // Carried anywhere below the header; let go above where it may rest, it glides down to the top of its box.
    el.style.top = `${clamp(g.y - g.dy, 64, box.bottom - el.offsetHeight)}px`;
    el.style.right = el.style.bottom = "auto";
  };
  const lift = (el: HTMLElement, g: Gesture) => {
    const r = el.getBoundingClientRect();
    // Held by the same point it was pressed at, so it does not jump to the pointer when the move begins.
    Object.assign(g, { lifted: true, box: bounds(), dx: g.x0 - r.left, dy: g.y0 - r.top });
    delete el.dataset.do;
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
    // A second pointer (a finger while the mouse carries it) does not take over a move in progress.
    if (!e.isPrimary || e.button !== 0 || gesture.current?.lifted) return;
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
    // A mouse that comes back with no button held let go where we could not see it: that is not a move.
    if (e.pointerType === "mouse" && e.buttons === 0) return release(e.currentTarget, false);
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
      const reach = window.innerHeight - (box.top + Math.max(0, box.height - (button.current?.offsetHeight ?? 64)) * place.y);
      const inTheWay = (place.side === "left" || window.innerWidth < 1024) && reach <= 220;
      root.style.setProperty("--launcher-reach", inTheWay ? `${Math.ceil(reach + 8)}px` : "0px");
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [hidden, place.side, place.y]);
  useEffect(() => {
    try {
      localStorage.removeItem(OLD_PLACE);
    } catch {
      /* storage refuses: nothing was kept there either */
    }
  }, []);
  useEffect(
    () => () => {
      clearTimeout(tapTimer.current);
      clearTimeout(actTimer.current);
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
          className="launcher fixed z-30 rounded-[40%] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[color:var(--focus)]"
        >
          <span aria-hidden className="launcher-figure"><Buddy mood={busy ? "thinking" : unseen ? "happy" : "calm"} className="size-full" /></span>
          {busy && <span aria-hidden className="launcher-dots"><i /><i /><i /></span>}
          {/* Said in the accessible name too, so the bubble is hidden from assistive technology. */}
          <span aria-hidden data-launcher-tip data-shown={(unseen || greets) && !busy ? "" : undefined} className="launcher-say">
            {busy ? "Để mình tìm nhé" : unseen ? "Mình có câu trả lời rồi!" : greets ? greeting(subject) : tip}
          </span>
        </button>
      )}
      {Panel && (wanted || open) && <Panel returnFocus={returnFocus} />}
    </>
  );
}
