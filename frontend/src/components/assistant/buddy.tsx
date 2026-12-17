import clsx from "clsx";
import { useId } from "react";

export type Mood = "calm" | "thinking" | "happy" | "curious" | "wow" | "sleepy";

/**
 * The assistant as a small character: a round teal body, a lit node on its antenna (the node of the CoNexus network),
 * two eyes and two arms. `mood` sets the face; everything that moves (blinking, waving, the eyes following
 * --look-x/--look-y, -1 to 1) is in globals.css under .buddy, driven by attributes of the element around it.
 * Decorative: whatever shows it says in words what is going on.
 */
export function Buddy({ mood = "calm", className }: { mood?: Mood; className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" aria-hidden focusable="false" data-mood={mood} className={clsx("buddy", className)}>
      <defs>
        <linearGradient id={`${id}b`} x1="0.2" y1="0" x2="0.75" y2="1">
          <stop offset="0" stopColor="#3ccdb9" />
          <stop offset="0.55" stopColor="#149a8b" />
          <stop offset="1" stopColor="#0b6f66" />
        </linearGradient>
        <radialGradient id={`${id}n`} cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#ffe9a8" />
          <stop offset="0.6" stopColor="#ffb938" />
          <stop offset="1" stopColor="#ee8f1d" />
        </radialGradient>
      </defs>
      <g className="buddy-antenna">
        <path d="M32 18 C32 13 34 10.5 38 8.5" fill="none" stroke="#0b6f66" strokeWidth="2.6" strokeLinecap="round" />
        <circle className="buddy-glow" cx="39.5" cy="7.6" r="7" fill="#ffc44d" />
        <circle cx="39.5" cy="7.6" r="4.4" fill={`url(#${id}n)`} />
      </g>
      <g fill="#0b6f66">
        <ellipse cx="24.5" cy="58" rx="5" ry="3.2" />
        <ellipse cx="39.5" cy="58" rx="5" ry="3.2" />
      </g>
      <path className="buddy-arm buddy-arm-left" d="M12.5 40 C8.5 41.5 7 44.5 7.2 48" fill="none" stroke="#0f857a" strokeWidth="5.4" strokeLinecap="round" />
      <path className="buddy-arm buddy-arm-right" d="M51.5 40 C55.5 41.5 57 44.5 56.8 48" fill="none" stroke="#0f857a" strokeWidth="5.4" strokeLinecap="round" />
      <path d="M32 16 C46.5 16 54 25 54 37.5 C54 51 45.5 58 32 58 C18.5 58 10 51 10 37.5 C10 25 17.5 16 32 16 Z" fill={`url(#${id}b)`} />
      <path d="M17.5 27.5 C20 22.8 24 20.4 29 19.9" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="2.6" strokeLinecap="round" />
      <g fill="#ff9d86" fillOpacity="0.75">
        <ellipse cx="17.6" cy="44.4" rx="3.3" ry="2.1" />
        <ellipse cx="46.4" cy="44.4" rx="3.3" ry="2.1" />
      </g>
      {mood === "happy" ? (
        <>
          <g fill="none" stroke="#06302c" strokeWidth="3" strokeLinecap="round">
            <path d="M19.8 37.6 C21.4 33.6 26.2 33.6 27.8 37.6" />
            <path d="M36.2 37.6 C37.8 33.6 42.6 33.6 44.2 37.6" />
          </g>
          <path d="M26.6 43.4 H37.4 C37.4 47.6 35 49.8 32 49.8 C29 49.8 26.6 47.6 26.6 43.4 Z" fill="#06302c" />
          <path d="M28.8 48.1 C30.4 46.6 33.6 46.6 35.2 48.1 C34.3 49.2 33.2 49.8 32 49.8 C30.8 49.8 29.7 49.2 28.8 48.1 Z" fill="#ff8a73" />
        </>
      ) : mood === "sleepy" ? (
        <g fill="none" stroke="#06302c" strokeLinecap="round">
          <path d="M19.4 36.4 C21.4 39.6 26.2 39.6 28.2 36.4 M35.8 36.4 C37.8 39.6 42.6 39.6 44.6 36.4" strokeWidth="2.8" />
          <path d="M30 47.6 H34" strokeWidth="2.6" />
          <path d="M51 16.5 H56.4 L51 22.6 H56.4 M58.5 8 H62.4 L58.5 12.4 H62.4" stroke="#149a8b" strokeWidth="1.9" strokeLinejoin="round" />
        </g>
      ) : (
        <>
          <g className="buddy-eyes">
            {/* Curious: one eye opens wider than the other. Surprised: both do. */}
            <ellipse cx="23.8" cy="36" rx="6" ry={mood === "wow" ? 8 : 7} fill="#fff" />
            <ellipse cx="40.2" cy={mood === "curious" ? 35.2 : 36} rx={mood === "curious" ? 6.6 : 6} ry={mood === "calm" || mood === "thinking" ? 7 : 8} fill="#fff" />
            <g className="buddy-pupils" fill="#06302c">
              <circle cx="24.4" cy="36.6" r="3.7" />
              <circle cx="39.6" cy="36.6" r="3.7" />
              <g fill="#fff">
                <circle cx="25.8" cy="35" r="1.25" />
                <circle cx="41" cy="35" r="1.25" />
              </g>
            </g>
          </g>
          {mood === "curious" && <path d="M35.4 25.2 C37.6 22.8 42 22.6 44.6 24.8 M20.4 27.2 C22.4 26 25 26 27 27" fill="none" stroke="#06302c" strokeWidth="2.2" strokeLinecap="round" />}
          {mood === "wow" || mood === "curious"
            ? <ellipse cx={mood === "wow" ? 32 : 33} cy="48.4" rx={mood === "wow" ? 3 : 2.3} ry={mood === "wow" ? 3.6 : 2.4} fill="#06302c" />
            : mood === "thinking"
            ? <path d="M29.4 48.2 H34.6" fill="none" stroke="#06302c" strokeWidth="2.6" strokeLinecap="round" />
            : <path d="M27.4 46.4 C29.4 49.6 34.6 49.6 36.6 46.4" fill="none" stroke="#06302c" strokeWidth="2.6" strokeLinecap="round" />}
        </>
      )}
    </svg>
  );
}
