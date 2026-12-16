"use client";

import * as Popover from "@radix-ui/react-popover";
import { Info, X } from "lucide-react";
import type { ReactNode } from "react";

export function SkillInfo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger type="button" aria-label={label} className="inline-grid size-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
        <Info className="size-4" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label={label} sideOffset={4} collisionPadding={12}
          className="z-[60] max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-lg border border-line bg-surface p-4 text-sm leading-relaxed text-ink-2 shadow-pop">
          <div className="mb-1 flex items-start justify-between gap-2">
            <strong className="font-medium text-ink">{label}</strong>
            <Popover.Close className="-mr-2 -mt-2 grid size-9 shrink-0 place-items-center rounded-md hover:bg-surface-2" aria-label="Đóng"><X className="size-4" /></Popover.Close>
          </div>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
