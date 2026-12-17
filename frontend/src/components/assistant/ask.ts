/**
 * What the assistant's character can be put down on (components/assistant/launcher.tsx). A part of the page says what
 * it is with `data-ask`: a kind, an id and the few facts it already shows, as JSON. Nothing else on the page is read:
 * not its text, the session or anyone's private data. What is said about it comes from these facts and, for some
 * kinds, one answer of our own API (hint.tsx). A language model is asked only when the person presses a question.
 */
export type AskSkill = { id: number; name: string; key: boolean };
export type Ask =
  | { kind: "competition"; slug: string; title: string; lines: string[] }
  | { kind: "role"; title: string; skills: AskSkill[]; gaps?: string[]; at?: { slug: string; title: string } }
  | { kind: "team"; id: string; title: string; lines: string[]; at?: { slug: string; title: string } }
  /** Anything that can say all there is to say itself: a skill, a field, a filter. */
  | { kind: "note"; title: string; lines: string[]; question?: string; about?: "profile" };

export const askable = (ask: Ask) => ({ "data-ask": JSON.stringify(ask) });

export function readAsk(el: Element): Ask | null {
  try {
    const v = JSON.parse(el.getAttribute("data-ask") ?? "") as Ask;
    return v && typeof v.title === "string" ? v : null;
  } catch {
    return null;
  }
}

/** Something good just happened that the character may be glad about (following a competition, a team made). */
const CHEER = "conexus:cheer";
export const cheer = () => window.dispatchEvent(new Event(CHEER));
export function onCheer(act: () => void) {
  window.addEventListener(CHEER, act);
  return () => window.removeEventListener(CHEER, act);
}

const shown = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
};

/** Everything on the page it can be put down on, in reading order. */
export const askables = () => [...document.querySelectorAll("[data-ask]")].filter(shown);

/** What is under this point, looking through the character itself. */
export function askableAt(x: number, y: number): Element | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.closest(".launcher, .ask-ring")) continue;
    return el.closest("[data-ask]"); // only what is on top: never something behind a dialog or the header
  }
  return null;
}
