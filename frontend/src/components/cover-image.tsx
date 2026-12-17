"use client";

import clsx from "clsx";
import { type CSSProperties, type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState, ViewTransition } from "react";

/*
 * Posters are shown only with a basis to show them: organizer-provided, permission on record, or a source preview
 * (the image the competition's own page publishes for link previews, checked by the worker or a moderator, see
 * backend competitions/posters.py). They are served as our resized copies; an organizer-provided or permitted image
 * without a copy yet loads from its own host, without a referrer; a source preview is never hot-linked. Lazily
 * unless above the fold. Every box has a fixed size, so loading or failing never moves the layout.
 *
 * Layout choice (see docs/architecture.md, "Competition posters"): the whole poster is shown at its own aspect ratio
 * (object-contain), never cropped: in a small fixed frame on cards, and in a band above the title on the competition
 * page (PosterHeader), over a blurred copy of itself. Text never sits on the poster itself, so contrast does not
 * depend on the image.
 */

// thumb_url / full_url: resized copies served by the API once the worker has made them; until then the original.
// rights "source_preview": credited as a preview from the page that published it, never as permission.
type Img = {
  url: string;
  alt: string;
  origin?: string;
  rights?: string;
  source_url?: string | null;
  thumb_url?: string | null;
  full_url?: string | null;
  thumb_size?: [number, number] | null;
};

/**
 * The small copy's exact box inside a band, before its bytes arrive: as wide as the band allows at the poster's own
 * ratio (container query units of the band, which is a size container). Without it an image grows from 0x0 as it
 * loads, which counts as a layout shift (measured: CLS 0.007-0.015 on Discover). Unknown size: fit by max sizes.
 */
function fitted(image: Img): { style?: CSSProperties; className: string; width?: number; height?: number } {
  const size = image.thumb_url ? image.thumb_size : null;
  if (!size) return { className: "max-h-full max-w-full" };
  const [w, h] = size;
  return { style: { aspectRatio: `${w} / ${h}`, width: `min(100cqw, calc(100cqh * ${(w / h).toFixed(4)}))` }, className: "h-auto", width: w, height: h };
}

function Raw({ src, alt, priority, className, onError, ref: outer, style, width, height }: {
  src: string;
  alt: string;
  priority?: boolean;
  className?: string;
  onError?: () => void;
  ref?: Ref<HTMLImageElement>;
  style?: CSSProperties;
  width?: number;
  height?: number;
}) {
  // A server-rendered image can fail before React attaches onError; check once on mount.
  const ref = useRef<HTMLImageElement>(null);
  useImperativeHandle(outer, () => ref.current!, []);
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
      width={width}
      height={height}
      style={style}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onError}
      className={className}
    />
  );
}

/** Blurred colour wash of the poster behind an area (`full`: the whole area, at full strength); decorative, so hidden
 *  from assistive technology. */
export function PosterTint({ src, className, softSides, full }: { src: string; className?: string; softSides?: boolean; full?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <div
      aria-hidden
      className={clsx(
        "pointer-events-none absolute overflow-hidden",
        full
          ? null
          : softSides
            ? "[mask-composite:intersect] [mask-image:linear-gradient(to_bottom,black,transparent),linear-gradient(to_right,transparent,black_15%,black_85%,transparent)]"
            : "[mask-image:linear-gradient(to_bottom,black,transparent)]",
        className,
      )}
    >
      <Raw src={src} alt="" onError={() => setFailed(true)} className={clsx("size-full scale-125 object-cover blur-2xl saturate-150", full ? "opacity-90" : "opacity-30 dark:opacity-25")} />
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

/**
 * Signature motion, connection: the poster a student clicked on a card is the poster at the top of the page that
 * opens, so it moves there instead of vanishing and reappearing (a shared element, React's <ViewTransition>, the
 * browser's View Transitions API). Only the poster moves; the rest of the page swaps at once, so the content never
 * waits for an animation. It plays only when the new page renders in the same commit as the navigation (prefetched
 * on intent, see IntentLink); otherwise nothing animates and nothing waits. Browser Back is an instant swap (React commits a popstate synchronously). The name must be unique
 * on a page, so only the Discover grid passes one. Timing in globals.css (.poster-morph); none under reduced motion.
 */
function Shared({ name, children }: { name?: string; children: ReactNode }) {
  if (!name) return <>{children}</>;
  return (
    <ViewTransition name={name} share="poster-morph" default="none">
      {children}
    </ViewTransition>
  );
}

/**
 * A band of fixed height holding the whole poster (object-contain, never cropped) over a blurred wash of itself, the
 * same band on a card and at the top of the competition page. Most posters found on source pages are landscape
 * (about 1.75:1, the size sites publish for link previews), which a portrait frame shrank to a sliver; a band shows
 * them at the card's width and still fits a portrait poster. The image's own box is the poster's (not the band's),
 * so a shared-element move between card and header scales it without distortion. A failed image keeps the band,
 * showing `fallback` if one is given.
 */
export function PosterBand({ image, alt, priority, className, morph, fallback }: {
  image: Img;
  alt?: string;
  priority?: boolean;
  className?: string;
  morph?: string;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const src = image.thumb_url ?? image.url;
  const fit = fitted(image);
  return (
    <div className={clsx("relative overflow-hidden bg-surface-2", className)}>
      {failed && fallback}
      {!failed && (
        <>
          <PosterTint src={src} full className="inset-0" />
          <div className="relative flex size-full items-center justify-center px-4 py-3 [container-type:size]">
            <Shared name={morph}>
              <Raw src={src} alt={alt ?? image.alt} priority={priority} onError={() => setFailed(true)} {...fit} className={clsx(fit.className, "rounded-sm object-contain shadow-md transition-[scale] duration-300 ease-(--motion-ease-out) group-hover:scale-[1.04]")} />
            </Shared>
          </div>
        </>
      )}
    </div>
  );
}

const ORIGIN_NOTE: Record<string, string> = {
  organizer: "Ảnh do ban tổ chức cung cấp",
  moderator: "Ảnh dùng với sự cho phép của ban tổ chức",
  source: "Ảnh dùng với sự cho phép của ban tổ chức",
};

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Where the poster comes from: a preview credits the page that published it and links back to it. */
function Credit({ image }: { image: Img }) {
  if (image.rights === "source_preview" && image.source_url) {
    return (
      <>
        Ảnh xem trước từ{" "}
        <a href={image.source_url} target="_blank" rel="noopener noreferrer" className="link">{host(image.source_url) || "trang nguồn"}</a>
      </>
    );
  }
  return (
    <>
      {ORIGIN_NOTE[image.origin ?? ""] ?? ORIGIN_NOTE.moderator} ·{" "}
      <a href={image.url} target="_blank" rel="noopener noreferrer" className="link">Mở ảnh gốc</a>
    </>
  );
}

/**
 * Competition header with its poster as the background. A band above the title shows the whole poster over a blurred
 * wash of itself; "Xem poster" (or a click on the poster) grows that band, above the title, until the poster shows
 * at its own aspect ratio, and "Thu gọn poster" (or Esc) shrinks it back. Nothing opens below the header.
 *
 * - Readability: text never sits on the image. Below the band the poster is covered by the surface at 96 % opacity,
 *   which keeps every text colour of the header at WCAG AA over any poster, black or white (checked in e2e/poster).
 * - One explicit control, the same button in both states, so focus stays on it; a click on the poster is a pointer
 *   shortcut for the same thing, hidden from assistive technology. No scroll or wheel gesture.
 * - The band has a fixed height in each state, so neither image can move the layout as it loads. The large copy is
 *   requested only when the poster is opened. With reduced motion the poster fades in without growing.
 */
export function PosterHeader({ image, children, actions, morph }: { image: Img | null; children: ReactNode; actions: ReactNode; morph?: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  // Height over width of the poster, read from the small copy already on screen, so the open band fits the poster
  // before the large copy arrives (a landscape poster on a phone needs far less than a portrait one).
  const [ratio, setRatio] = useState<number | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const small = useRef<HTMLImageElement>(null);
  if (!image) return <>{children}{actions}</>;

  function flip() {
    const thumb = small.current;
    if (!open && thumb?.naturalWidth) setRatio(thumb.naturalHeight / thumb.naturalWidth);
    setOpen(!open);
  }
  const thumb = image.thumb_url ?? image.url;
  const fit = fitted(image);

  return (
    <div
      className="@container relative overflow-hidden rounded-xl border border-line bg-surface"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <PosterTint src={thumb} full className="inset-0" />
      <div
        id="poster-stage"
        className={clsx(
          // --chrome: the figure's insets, 1rem on top plus the caption row (two lines on a phone).
          "relative bg-gradient-to-b from-surface/10 to-surface/30 [--chrome:5.5rem] sm:[--chrome:4rem]",
          open ? "h-[min(68vh,680px)] min-h-56" : "h-32 sm:h-36",
        )}
        // The figure is inset by 1rem on each side, so it is 2rem narrower than the header.
        style={open && ratio ? { height: `min(68vh, 680px, calc(${ratio.toFixed(4)} * (100cqw - 2rem) + var(--chrome)))` } : undefined}
      >
        {!open && (
          // The whole poster, left of the control (which keeps the right edge), as large as the band allows.
          <div aria-hidden onClick={flip} className="absolute inset-y-0 left-0 right-28 flex cursor-zoom-in items-center px-4 py-3 [container-type:size] sm:right-36">
            <Shared name={morph}>
              <Raw ref={small} src={thumb} alt="" priority {...fit} className={clsx(fit.className, "rounded-md object-contain shadow-md")} />
            </Shared>
          </div>
        )}
        {open && !failed && (
          <figure className="absolute inset-x-0 top-0 bottom-[calc(var(--chrome)-1rem)] flex justify-center px-4 pt-4 transition-[opacity,scale] duration-200 ease-out starting:scale-[0.98] starting:opacity-0">
            <Raw
              src={image.full_url ?? image.url}
              alt={image.alt}
              priority
              onError={() => setFailed(true)}
              className="size-full rounded-md object-contain drop-shadow-lg"
            />
          </figure>
        )}
        <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-3 sm:inset-x-4">
          {open ? (
            <p data-poster-text className="rounded-md bg-surface px-2 py-1 text-[12.5px] text-ink-2 shadow-sm">
              <Credit image={image} />
            </p>
          ) : (
            <span />
          )}
          <button
            ref={toggle}
            type="button"
            onClick={flip}
            aria-expanded={open}
            aria-controls="poster-stage"
            data-poster-text
            className="shrink-0 rounded-md border border-line bg-surface px-2.5 py-1 text-[13px] font-medium text-brand-ink shadow-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
          >
            {open ? "Thu gọn poster" : "Xem poster"}
          </button>
        </div>
      </div>
      <div data-poster-text className="relative bg-surface/96 px-4 pb-5 pt-4 sm:px-6">
        {children}
        {actions}
      </div>
    </div>
  );
}
