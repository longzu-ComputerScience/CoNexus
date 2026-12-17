"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";

import { type Ask, askableAt, askables, onCheer, readAsk } from "./ask";
import { Buddy, type Mood } from "./buddy";
import { Hint, type Reaction } from "./hint";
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

type Act = "arrive" | "wave" | "blink" | "look" | "hop" | "tilt" | "stretch" | "giggle" | "nod";
const ACT_MS: Record<Act, number> = { arrive: 640, wave: 1200, blink: 240, look: 1850, hop: 920, tilt: 1300, stretch: 1150, giggle: 760, nod: 620 };
// What it does by itself, in turn: mostly a blink, now and then something to notice.
const IDLE: Act[] = ["blink", "look", "blink", "tilt", "blink", "look", "blink", "stretch"];
const DOZES_AFTER = 120_000; // no pointer or key for this long: it nods off, and wakes with a wave

/*
 * Putting it down on something. Carried over a part of the page that says what it is (data-ask, ./ask.ts) and held
 * there a moment, it marks that part; let go then, it stays there and tells what it knows (./hint.tsx). Let go
 * anywhere else, or on the way past, it goes to its edge as ever. While it is carried nothing is requested: the page
 * is looked at once per frame at most, and only what is under the hand.
 */
const HOLD = 220; // ms over the same part before it counts, so a quick throw to the edge never stops on the way
const EDGE = 96; // this near a side of the screen it is being put back, not put down on something
type Aim = { el: Element; ask: Ask };
type Perch = { ask: Ask; anchor: { x: number; y: number; size: number }; keys: boolean };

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
  const { open, setOpen, openWith, pending, unseen, subject, picking, setPicking } = useAssistant();
  const [Panel, setPanel] = useState<PanelType | null>(() => loaded);
  // Once opened, the panel stays mounted while closed, so a conversation in progress keeps its state.
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  const button = useRef<HTMLButtonElement>(null);
  const actTimer = useRef(0);
  const [greets, setGreets] = useState(false);
  const [carried, setCarried] = useState(false);
  const [aim, setAim] = useState<Aim | null>(null);
  const [perch, setPerch] = useState<Perch | null>(null);
  const [reaction, setReaction] = useState<Reaction>("calm");
  const [glad, setGlad] = useState(false); // for a moment: something good happened, or it is being petted
  const [dozing, setDozing] = useState(false);
  const gladTimer = useRef(0);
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
  const beGlad = useCallback((what: Act) => {
    clearTimeout(gladTimer.current);
    setGlad(true);
    act(what);
    gladTimer.current = window.setTimeout(() => setGlad(false), 1700);
  }, [act]);
  useEffect(() => onCheer(() => beGlad("hop")), [beGlad]);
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
  const resting = !hidden && !open && !pending && !unseen && !perch && !picking && !carried;
  useEffect(() => {
    if (!resting || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let n = 0;
    let t = 0;
    const next = () => {
      t = window.setTimeout(() => {
        if (!document.hidden && button.current?.dataset.do === undefined && !button.current?.matches("[data-dozing]")) act(IDLE[n++ % IDLE.length]);
        next();
      }, 3200 + Math.random() * 3600);
    };
    next();
    return () => clearTimeout(t);
  }, [resting, act]);
  useEffect(() => {
    if (unseen) act("hop");
  }, [unseen, act]);
  // Left alone for a while it dozes: a still picture. Any sign of the person wakes it.
  useEffect(() => {
    if (!resting) return;
    let t = 0;
    let last = 0;
    let asleep = false;
    const doze = () => {
      asleep = true;
      setDozing(true);
    };
    const awake = () => {
      const now = performance.now();
      if (!asleep && now - last < 1000) return; // one timer reset a second is enough
      last = now;
      clearTimeout(t);
      t = window.setTimeout(doze, DOZES_AFTER);
      if (!asleep) return;
      asleep = false;
      setDozing(false);
      act("wave");
    };
    awake();
    const signs = ["pointermove", "pointerdown", "keydown", "scroll"] as const;
    signs.forEach((s) => window.addEventListener(s, awake, { passive: true }));
    return () => {
      clearTimeout(t);
      setDozing(false);
      signs.forEach((s) => window.removeEventListener(s, awake));
    };
  }, [resting, act]);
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
  // What is under the hand while it is carried: looked at once per frame, and marked once held there (HOLD).
  const over = useRef<{ el: Element | null; timer: number; frame: number; marked: Aim | null }>({ el: null, timer: 0, frame: 0, marked: null });
  const mark = (next: Aim | null) => {
    if (over.current.marked === next) return;
    over.current.marked = next;
    setAim(next);
  };
  const lookUnder = (g: Gesture) => {
    const o = over.current;
    if (o.frame) return;
    o.frame = requestAnimationFrame(() => {
      o.frame = 0;
      if (gesture.current !== g) return;
      const el = g.x < EDGE || g.x > window.innerWidth - EDGE ? null : askableAt(g.x, g.y);
      if (el === o.el) return;
      o.el = el;
      clearTimeout(o.timer);
      mark(null);
      const ask = el && readAsk(el);
      if (el && ask) o.timer = window.setTimeout(() => gesture.current === g && mark({ el, ask }), HOLD);
    });
  };
  const lookNowhere = () => {
    clearTimeout(over.current.timer);
    cancelAnimationFrame(over.current.frame);
    over.current = { el: null, timer: 0, frame: 0, marked: null };
    setAim(null);
  };
  /** Back to its edge from wherever it stands. */
  const goHome = useCallback((focus = false) => {
    const el = button.current;
    setPerch(null);
    setReaction("calm");
    if (!el) return;
    const from = el.getBoundingClientRect();
    delete el.dataset.perched;
    for (const p of ["left", "top", "right", "bottom"]) el.style.removeProperty(p);
    settle(el, from);
    if (focus) el.focus();
  }, []);
  /** Stands at a point of the screen and tells about what is there. */
  const standAt = (ask: Ask, x: number, y: number, keys: boolean) => {
    const el = button.current;
    if (!el) return;
    const from = el.getBoundingClientRect();
    const size = el.offsetWidth;
    const cx = clamp(x, size / 2 + 8, window.innerWidth - size / 2 - 8);
    const cy = clamp(y, 64 + size / 2, window.innerHeight - size / 2 - 8);
    Object.assign(el.style, { left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, right: "auto", bottom: "auto" });
    el.dataset.perched = "";
    settle(el, from);
    setPerch({ ask, anchor: { x: cx, y: cy, size }, keys });
    act("nod");
  };
  const closeHint = useCallback((focus: boolean) => goHome(focus), [goHome]);
  const askFrom = useCallback((question: string, about?: Subject) => {
    goHome();
    openWith(question, about);
  }, [goHome, openWith]);
  // Another page: what it was told about is gone.
  const [onPath, setOnPath] = useState(pathname);
  if (onPath !== pathname) {
    setOnPath(pathname);
    setPerch(null);
    setReaction("calm");
  }
  useEffect(() => {
    const el = button.current;
    if (perch || !el || el.dataset.perched === undefined) return;
    delete el.dataset.perched;
    for (const p of ["left", "top", "right", "bottom"]) el.style.removeProperty(p);
  }, [perch]);
  const swallowClick = useRef(false);
  const tapTimer = useRef(0);
  const follow = (el: HTMLElement, g: Gesture) => {
    const box = g.box!;
    el.style.left = `${clamp(g.x - g.dx, box.left, box.right - el.offsetWidth)}px`;
    // Carried anywhere below the header; let go above where it may rest, it glides down to the top of its box.
    el.style.top = `${clamp(g.y - g.dy, 64, box.bottom - el.offsetHeight)}px`;
    el.style.right = el.style.bottom = "auto";
    el.dataset.side = g.x < window.innerWidth / 2 ? "left" : "right"; // what it says stays on the screen
    lookUnder(g);
  };
  const lift = (el: HTMLElement, g: Gesture) => {
    const r = el.getBoundingClientRect();
    // Held by the same point it was pressed at, so it does not jump to the pointer when the move begins.
    Object.assign(g, { lifted: true, box: bounds(), dx: g.x0 - r.left, dy: g.y0 - r.top });
    delete el.dataset.do;
    delete el.dataset.perched;
    el.dataset.dragging = "";
    document.documentElement.dataset.asking = ""; // what it can be put down on is marked (globals.css)
    setPerch(null);
    setPicking(false);
    setCarried(true);
    document.addEventListener("dragstart", noNativeDrag, true);
    follow(el, g);
  };
  const release = (el: HTMLElement, keep: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.lifted) return;
    document.removeEventListener("dragstart", noNativeDrag, true);
    swallowClick.current = true; // the end of a move is not a press
    const on = over.current.marked;
    lookNowhere();
    setCarried(false);
    delete document.documentElement.dataset.asking;
    const from = el.getBoundingClientRect();
    delete el.dataset.dragging;
    el.dataset.side = place.side;
    if (keep && on?.el.isConnected) {
      standAt(on.ask, from.left + from.width / 2, from.top + from.height / 2, false);
      return;
    }
    for (const p of ["left", "top", "right", "bottom"]) el.style.removeProperty(p);
    if (keep && g.box) {
      const span = g.box.height - from.height;
      const y = span > 0 ? clamp((from.top - g.box.top) / span, 0, 1) : 1;
      const side = from.left + from.width / 2 < window.innerWidth / 2 ? "left" : "right";
      flushSync(() => keepPlace({ side, y: Math.round(y * 1e4) / 1e4 }));
      el.dataset.side = side;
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
    if (e.pointerType !== "mouse" && !perch) tapTimer.current = window.setTimeout(() => setOpen(true), TAP_WAIT);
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
      delete document.documentElement.dataset.asking;
    },
    [],
  );

  // The same without dragging. With the launcher focused, an arrow key points at the parts of the page one by one,
  // Enter asks about the one marked, Escape stops. From the panel's button, the next press on a part chooses it: a
  // press anywhere else stops too.
  const choose = (a: Aim) => {
    setPicking(false);
    setAim(null);
    const r = a.el.getBoundingClientRect();
    standAt(a.ask, r.right - 36, r.top + Math.min(r.height / 2, 60), true);
  };
  const point = (step: number) => {
    const all = askables();
    if (!all.length) return;
    const inView = (e: Element) => e.getBoundingClientRect().bottom > 80 && e.getBoundingClientRect().top < window.innerHeight;
    const at = aim ? all.indexOf(aim.el) : -1;
    const el = at < 0 ? (all.find(inView) ?? all[0]) : all[(at + step + all.length) % all.length];
    const ask = readAsk(el);
    if (!ask) return;
    el.scrollIntoView({ block: "nearest" });
    setPicking(true);
    setAim({ el, ask });
  };
  useEffect(() => {
    if (!picking) return;
    const root = document.documentElement;
    root.dataset.asking = "";
    const stop = () => {
      setPicking(false);
      setAim(null);
    };
    const press = (e: MouseEvent) => {
      const at = e.target as Element;
      if (at.closest(".launcher")) return;
      const el = askableAt(e.clientX, e.clientY);
      const ask = el && readAsk(el);
      if (el && ask) {
        e.preventDefault();
        e.stopPropagation();
        choose({ el, ask });
      } else stop();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && stop();
    document.addEventListener("click", press, true);
    document.addEventListener("keydown", key);
    return () => {
      delete root.dataset.asking;
      document.removeEventListener("click", press, true);
      document.removeEventListener("keydown", key);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking]);

  // Petted: the pointer rubbed back and forth over it makes it giggle.
  const rub = useRef({ x: 0, way: 0, turns: 0, since: 0 });
  const onRub = (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse" || gesture.current || perch) return;
    const r = rub.current;
    const dx = e.clientX - r.x;
    if (Math.abs(dx) < 5) return;
    const way = Math.sign(dx);
    if (e.timeStamp - r.since > 1400) Object.assign(r, { turns: 0, since: e.timeStamp });
    if (way !== r.way) r.turns += 1;
    Object.assign(r, { x: e.clientX, way });
    if (r.turns >= 5) {
      Object.assign(r, { turns: 0, since: e.timeStamp });
      beGlad("giggle");
    }
  };

  const loading = open && !Panel;
  const busy = pending || loading;
  const mood: Mood = busy ? "thinking"
    : aim ? "curious"
    : carried ? "wow"
    : perch ? (reaction === "calm" ? "calm" : reaction)
    : unseen || glad ? "happy"
    : picking ? "curious"
    : dozing ? "sleepy" : "calm";
  const says = busy && !perch && !carried && !picking ? "Để mình tìm nhé"
    : aim ? (carried ? `Thả ra để xem ${aim.ask.title}` : `${aim.ask.title}. Enter để xem, Esc để thôi`)
    : carried ? "Đưa mình tới thứ bạn muốn xem"
    : picking ? "Bấm vào thứ bạn muốn hỏi"
    : unseen ? "Mình có câu trả lời rồi!" : greets ? greeting(subject) : tip;
  return (
    <>
      {aim && <AimRing el={aim.el} />}
      <span className="sr-only" aria-live="polite">{picking ? (aim ? `${aim.ask.title}. Nhấn Enter để xem.` : "Chọn một mục trên trang để hỏi. Nhấn Escape để thôi.") : ""}</span>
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
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (step && !perch) {
              e.preventDefault();
              point(step);
            }
          }}
          onPointerMoveCapture={onRub}
          onClick={() => {
            clearTimeout(tapTimer.current);
            if (swallowClick.current) swallowClick.current = false;
            else if (picking && aim) choose(aim);
            else if (perch) goHome();
            else setOpen(true);
          }}
          data-side={place.side}
          style={{ "--launcher-y": place.y } as CSSProperties}
          aria-busy={loading || undefined}
          aria-label={loading ? `${label}, đang mở` : pending ? `${label}, đang trả lời` : unseen ? `${label} (có câu trả lời mới)` : label}
          data-pending={busy || undefined}
          data-dozing={dozing || undefined}
          data-picking={picking || undefined}
          aria-description={perch ? undefined : "Phím mũi tên để chọn một mục trên trang và hỏi về mục đó"}
          className="launcher fixed z-30 rounded-[40%] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[color:var(--focus)]"
        >
          <span aria-hidden className="launcher-figure"><Buddy mood={mood} className="size-full" /></span>
          {busy && <span aria-hidden className="launcher-dots"><i /><i /><i /></span>}
          {/* Said in the accessible name too, so the bubble is hidden from assistive technology. */}
          <span aria-hidden data-launcher-tip data-shown={((unseen || greets) && !busy) || carried || picking ? "" : undefined} className="launcher-say">
            {says}
          </span>
        </button>
      )}
      {perch && !hidden && !open && <Hint ask={perch.ask} anchor={perch.anchor} mood={mood} focus={perch.keys} onClose={closeHint} onReact={setReaction} onQuestion={askFrom} />}
      {Panel && (wanted || open) && <Panel returnFocus={returnFocus} />}
    </>
  );
}

/** The frame around what would be asked about. One element, moved with its target; it never takes a press. */
function AimRing({ el }: { el: Element }) {
  const ring = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = el.getBoundingClientRect();
      Object.assign(ring.current!.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
    };
    place();
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [el]);
  return <div ref={ring} aria-hidden className="ask-ring" />;
}
