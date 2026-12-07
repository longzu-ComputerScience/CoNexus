"use client";

import clsx from "clsx";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { CATEGORY_LABEL } from "@/lib/format";

import { CompetitionCover } from "./competition-cover";

// URLs for stored renditions are provided by the API only for displayable posters.
type Img = { url: string; alt: string; origin?: string; source_url?: string | null; thumb_url?: string | null; full_url?: string | null };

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

/** A fixed frame keeps the full artwork visible and stays the same size during load or failure. */
export function PosterThumb({ image, priority, category, className }: { image: Img; priority?: boolean; category?: string; className?: string }) {
  const src = image.thumb_url ?? image.url;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className={clsx("relative overflow-hidden rounded-md border border-line bg-surface-2", className)}>
      {failed === src ? (
        <div className="grid size-full place-items-center px-1 text-center text-[11px] text-ink-3">
          <CompetitionCover category={category} className="absolute inset-0" />
          <span className="relative rounded-sm bg-surface px-1 py-0.5">Ảnh chưa tải được</span>
        </div>
      ) : <Raw src={src} alt={image.alt} priority={priority} onError={() => setFailed(src)} className="size-full object-contain" />}
    </div>
  );
}

export function PosterHeader({ image, category, children, actions }: { image: Img | null; category?: string; children: ReactNode; actions: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const figure = useRef<HTMLElement>(null);

  function show(next: boolean) {
    setOpen(next);
    requestAnimationFrame(() => (next ? figure.current?.focus() : toggle.current?.focus()));
  }

  const full = image?.full_url ?? image?.url;
  return (
    <>
      <div className="flex flex-wrap items-start gap-x-5 gap-y-3 sm:flex-nowrap">
        <div className="w-full min-w-0 sm:flex-1">{children}</div>
        {image ? (
          <button
            ref={toggle}
            type="button"
            onClick={() => show(!open)}
            aria-expanded={open}
            aria-controls="poster-panel"
            className="group inline-flex shrink-0 items-center gap-2.5 rounded-md text-sm text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--focus)] sm:flex-col"
          >
            <PosterThumb image={{ ...image, alt: "" }} category={category} priority className="h-[68px] w-[60px] sm:h-[148px] sm:w-28" />
            {open ? "Thu gọn poster" : "Xem poster"}
          </button>
        ) : category && CATEGORY_LABEL[category] && (
          <div className="hidden shrink-0 sm:block" aria-label="Bìa do CoNexus thiết kế" role="img">
            <CompetitionCover category={category} className="h-24 w-24" />
          </div>
        )}
      </div>
      {actions}
      {image && (
        <div id="poster-panel" hidden={!open} inert={!open} onKeyDown={(e) => { if (e.key === "Escape") show(false); }}>
          {open && full && (
            <figure ref={figure} tabIndex={-1} aria-label="Poster cuộc thi" className="mt-5 rounded-lg border border-line bg-surface-2 p-3 focus:outline-none">
              {failed === full ? <p className="py-4 text-center text-sm text-ink-2">Chưa tải được poster.</p> : (
                <Raw src={full} alt={image.alt} priority onError={() => setFailed(full)} className="mx-auto max-h-[75vh] w-auto max-w-full object-contain" />
              )}
              <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-ink-3">
                <span>
                  {image.origin === "organizer" ? "Ảnh do ban tổ chức cung cấp" : "Ảnh có quyền sử dụng"}
                  {" · "}<a href={image.source_url ?? image.url} target="_blank" rel="noopener noreferrer" className="link">Nguồn ảnh</a>
                </span>
                <button type="button" onClick={() => show(false)} className="rounded px-2 py-1 text-ink-2 hover:bg-surface-3 hover:text-ink">Thu gọn</button>
              </figcaption>
            </figure>
          )}
        </div>
      )}
    </>
  );
}
