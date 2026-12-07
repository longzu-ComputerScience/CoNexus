import clsx from "clsx";

import { CATEGORY_LABEL } from "@/lib/format";

const TONE: Record<string, string> = {
  ai_data: "bg-brand-soft text-brand-ink",
  programming: "bg-brand-soft text-brand-ink",
  startup: "bg-brand-soft text-brand-ink",
  business: "bg-accent-soft text-accent-ink",
  design: "bg-bad-soft text-bad",
  social_impact: "bg-good-soft text-good",
  communication: "bg-accent-soft text-accent-ink",
};

/** CoNexus' own category artwork. It never uses a competition image or an organiser's mark. */
export function CompetitionCover({ category, className }: { category?: string; className?: string }) {
  if (!category || !CATEGORY_LABEL[category]) return null;
  return (
    <div data-conexus-cover aria-hidden className={clsx(
      "relative isolate overflow-hidden rounded-md border border-current/15",
      TONE[category] ?? "bg-surface-2 text-ink-3",
      className,
    )}>
      <div className="absolute inset-0 opacity-20 [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:9px_9px]" />
      <div className="absolute -right-[18%] -top-[10%] aspect-square w-[87%] rotate-12 rounded-[27%] border border-current/45" />
      <div className="absolute left-[18%] top-[20%] aspect-square w-[64%] -rotate-12 rounded-[22%] border border-current/55 bg-current/10" />
      <div className="absolute -bottom-[14%] left-[15%] aspect-square w-[66%] rotate-[28deg] rounded-[24%] border border-current/45" />
      <div className="absolute bottom-[21%] right-[19%] size-1.5 rounded-full bg-current" />
    </div>
  );
}
