"use client";

import clsx from "clsx";
import { CheckCircle2, X, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

type Toast = { id: number; tone: "good" | "bad"; text: string };
const Ctx = createContext<(tone: Toast["tone"], text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((tone: Toast["tone"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-2), { id, tone, text }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <Ctx value={push}>
      {children}
      {/* Below md a toast is nearly as wide as the screen: it sits above the assistant launcher (48 px from the same
          bottom offset), so neither its close button nor its body takes the launcher's taps, and above a sheet's
          footer button and the assistant's question box. From md it is centred and clear of the launcher. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+3.5rem)] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-4" aria-live="polite">
        {items.map((t) => (
          <div
            key={t.id}
            className={clsx(
              "pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-md border border-line bg-surface px-3.5 py-2.5 text-sm text-ink shadow-pop animate-in",
            )}
            role={t.tone === "bad" ? "alert" : "status"}
          >
            {t.tone === "good" ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
            ) : (
              <XCircle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
            )}
            <span className="flex-1">{t.text}</span>
            <button
              className="text-ink-3 hover:text-ink"
              aria-label="Đóng thông báo"
              onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </Ctx>
  );
}

export const useToast = () => useContext(Ctx);
