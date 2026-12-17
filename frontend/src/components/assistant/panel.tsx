"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import clsx from "clsx";
import { Maximize2, RotateCcw, SquareDashedMousePointer, X } from "lucide-react";
import Link from "next/link";

import { AssistantView } from "./assistant";
import { Buddy } from "./buddy";
import { useAssistant } from "./session";

/**
 * The assistant beside the page. On a wide screen it is a non-modal panel on the right: the page stays usable, and
 * only Escape (with focus in the panel) or the close button closes it. On a phone it is a modal sheet from the
 * bottom, since there is no room beside the page. Focus goes to the question box on open and back to the launcher
 * on close.
 */
export default function AssistantPanel({ returnFocus }: { returnFocus: () => void }) {
  const { open, setOpen, reset, turns, pending, setPicking } = useAssistant();
  // Read when drawn: the panel only renders in the browser, after the person asked for it.
  const wide = window.matchMedia("(min-width: 768px)").matches;
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen} modal={!wide}>
      <DialogPrimitive.Portal>
        {!wide && <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[var(--overlay)] animate-in" />}
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            document.querySelector<HTMLTextAreaElement>("[data-assistant-panel] [data-assistant-input]")?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            returnFocus();
          }}
          // Beside the page, working on the page must not close the conversation.
          onInteractOutside={(e) => wide && e.preventDefault()}
          data-assistant-panel
          className={clsx(
            "fixed z-50 flex flex-col border-line bg-surface shadow-pop",
            wide
              ? "assistant-panel bottom-4 right-4 top-[68px] w-[min(420px,calc(100vw-2rem))] rounded-lg border"
              : "sheet inset-x-0 bottom-0 h-[85dvh] rounded-t-xl border-t",
          )}
        >
          <div className="flex items-center gap-1 border-b border-line py-2 pl-3 pr-2">
            <Buddy mood={pending ? "thinking" : "calm"} className="mr-1.5 size-9 shrink-0" />
            <DialogPrimitive.Title className="flex-1 text-[15px] font-semibold text-ink">Trợ lý CoNexus</DialogPrimitive.Title>
            <button type="button" onClick={() => { setOpen(false); setPicking(true); }} className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Chỉ vào một mục trên trang để hỏi" title="Chỉ vào một mục trên trang để hỏi">
              <SquareDashedMousePointer className="size-4" aria-hidden />
            </button>
            {(turns.length > 0 || pending) && (
              <button type="button" onClick={reset} className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới">
                <RotateCcw className="size-4" aria-hidden />
              </button>
            )}
            <Link href="/assistant" onClick={() => setOpen(false)} className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Mở toàn trang" title="Mở toàn trang">
              <Maximize2 className="size-4" aria-hidden />
            </Link>
            <DialogPrimitive.Close className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng">
              <X className="size-4" aria-hidden />
            </DialogPrimitive.Close>
          </div>
          <AssistantView variant="panel" />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
