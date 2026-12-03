"use client";

import clsx from "clsx";
import { type ReactNode, useEffect, useRef, useState } from "react";

/*
 * Posters are shown only with a recorded right to show them (organizer-provided or permission on record). They live
 * on the organizer's host, so they are loaded directly (no open image proxy), without a referrer, and lazily unless
 * above the fold. Every box has a fixed size, so loading or failing never moves the layout.
 *
 * Layout choice (see docs/architecture.md, "Competition posters"): the whole poster is shown at its own aspect ratio
 * (object-contain) in a small fixed frame next to the title, never cropped; a faint, blurred tint of the poster sits
 * behind the top of the card or header for identity. Text never sits on the poster itself, so contrast does not
 * depend on the image.
 */

// thumb_url / full_url: resized copies served by the API once the worker has made them; until then the original.
type Img = { url: string; alt: string; origin?: string; thumb_url?: string | null; full_url?: string | null };

function Raw({ src, alt, priority, className, onError }: { src: string; alt: string; priority?: boolean; className?: string; onError?: () => void }) {
  // A server-rendered image can fail before React attaches onError; check once on mount.
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) onError?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per image
  }, [src]);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- remote organizer hosts, see the comment above
    <img
      ref={ref}
      src={src}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onError}
      className={className}
    />
  );
}

/** Blurred colour wash of the poster behind a top area; decorative, so hidden from assistive technology. */
export function PosterTint({ src, className, softSides }: { src: string; className?: string; softSides?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <div
      aria-hidden
      className={clsx(
        "pointer-events-none absolute overflow-hidden",
        softSides
          ? "[mask-composite:intersect] [mask-image:linear-gradient(to_bottom,black,transparent),linear-gradient(to_right,transparent,black_15%,black_85%,transparent)]"
          : "[mask-image:linear-gradient(to_bottom,black,transparent)]",
        className,
      )}
    >
      <Raw src={src} alt="" onError={() => setFailed(true)} className="size-full scale-125 object-cover opacity-30 blur-2xl saturate-150 dark:opacity-25" />
    </div>
  );
}

/** The poster in a fixed frame: whole image, no crop. A failed image leaves the frame empty instead of moving things. */
export function PosterThumb({ image, priority, className }: { image: Img; priority?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={clsx("overflow-hidden rounded-md border border-line bg-surface-2/80", className)}>
      {!failed && <Raw src={image.thumb_url ?? image.url} alt={image.alt} priority={priority} onError={() => setFailed(true)} className="size-full object-contain" />}
    </div>
  );
}

const ORIGIN_NOTE: Record<string, string> = {
  organizer: "Ảnh do ban tổ chức cung cấp",
  moderator: "Ảnh dùng với sự cho phép của ban tổ chức",
  source: "Ảnh dùng với sự cho phép của ban tổ chức",
};

/**
 * Competition header with its poster. Compact by default; "Xem poster" opens the full poster right below the header
 * and "Thu gọn" (or Esc) closes it. An explicit control rather than a scroll or pull gesture: it is discoverable,
 * keyboard-accessible, and does not compete with page scrolling or pull-to-refresh.
 */
export function PosterHeader({ image, children, actions }: { image: Img | null; children: ReactNode; actions: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const figure = useRef<HTMLElement>(null);
  if (!image) return <>{children}{actions}</>;

  function show(next: boolean) {
    setOpen(next);
    requestAnimationFrame(() => (next ? figure.current?.focus({ preventScroll: true }) : toggle.current?.focus()));
  }

  return (
    <div className="relative">
      <PosterTint src={image.thumb_url ?? image.url} softSides className="-inset-x-4 -top-14 h-60 sm:-inset-x-6" />
      <div className="relative flex items-start gap-6">
        <div className="min-w-0 flex-1">{children}</div>
        <button
          ref={toggle}
          type="button"
          onClick={() => show(!open)}
          aria-expanded={open}
          aria-controls="poster-panel"
          className="group hidden shrink-0 flex-col items-center gap-1.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--focus)] sm:flex"
        >
          <PosterThumb image={image} priority className="h-[124px] w-[93px] shadow-sm transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none" />
          <span className="text-[13px] text-brand-ink group-hover:underline">{open ? "Thu gọn poster" : "Xem poster"}</span>
        </button>
      </div>
      <button
        type="button"
        onClick={() => show(!open)}
        aria-expanded={open}
        aria-controls="poster-panel"
        className="relative mt-3 inline-flex items-center gap-2.5 rounded-md text-sm text-brand-ink focus-visible:outline-2 focus-visible:outline-[var(--focus)] sm:hidden"
      >
        <PosterThumb image={{ ...image, alt: "" }} className="h-11 w-8" />
        {open ? "Thu gọn poster" : "Xem poster"}
      </button>
      {actions}
      <div
        id="poster-panel"
        className="grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
        inert={!open}
        onKeyDown={(e) => e.key === "Escape" && show(false)}
      >
        <div className="min-h-0 overflow-hidden">
          <figure ref={figure} tabIndex={-1} aria-label="Poster cuộc thi" className="relative mt-5 rounded-lg border border-line bg-surface-2 p-3 focus:outline-none">
            <Raw src={image.full_url ?? image.url} alt={image.alt} className="mx-auto max-h-[75vh] w-auto max-w-full object-contain" />
            <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-ink-3">
              <span>
                {ORIGIN_NOTE[image.origin ?? ""] ?? ORIGIN_NOTE.moderator} ·{" "}
                <a href={image.url} target="_blank" rel="noopener noreferrer" className="link">Mở ảnh gốc</a>
              </span>
              <button type="button" onClick={() => show(false)} className="rounded px-2 py-1 text-ink-2 hover:bg-surface-3 hover:text-ink">Thu gọn</button>
            </figcaption>
          </figure>
        </div>
      </div>
    </div>
  );
}
