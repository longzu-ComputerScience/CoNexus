"use client";

import type { ReactNode } from "react";
import { SWRConfig } from "swr";

import { fetcher } from "@/lib/api";
import { ToastProvider } from "./toast";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: false, dedupingInterval: 4000 }}>
      <ToastProvider>{children}</ToastProvider>
    </SWRConfig>
  );
}
