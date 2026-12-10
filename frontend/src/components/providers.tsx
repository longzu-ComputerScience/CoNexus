"use client";

import { Suspense, useEffect, useRef, type ReactNode } from "react";
import useSWR, { SWRConfig, useSWRConfig, type SWRConfiguration } from "swr";

import { ApiError, fetcher, isTransient } from "@/lib/api";
import type { Me } from "@/lib/types";
import { NavProgress } from "./nav-progress";
import { ToastProvider } from "./toast";

const ME = "/api/auth/me";

/** Automatic retries only for failures that may pass by themselves, at most three, spaced out. A 4xx never. */
const onErrorRetry: SWRConfiguration["onErrorRetry"] = (error, _key, _config, revalidate, { retryCount }) => {
  if (!isTransient(error) || retryCount >= 3) return;
  setTimeout(() => revalidate({ retryCount }), 1500 * 2 ** retryCount);
};

/**
 * Cached responses belong to one account. Many keys are the same for everyone ("/api/me/skills"), so when the
 * signed-in identity changes (sign out, sign in as someone else, a session that ended in another tab) every cached
 * response except the identity itself is dropped, and what is on screen is fetched again for the new identity.
 * Without this, the next person on a shared browser would briefly see the previous person's data.
 */
function SessionScope() {
  const { mutate } = useSWRConfig();
  const { data, error } = useSWR<{ user: Me }>(ME, fetcher, { revalidateOnFocus: true });
  const unauthorized = error instanceof ApiError && error.status === 401;
  const identity = data?.user ? data.user.id : unauthorized ? null : undefined;
  const last = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (identity === undefined) return; // unknown (loading or failed): not a change of person
    if (last.current !== undefined && last.current !== identity) {
      mutate((key) => key !== ME, undefined, { revalidate: true });
    }
    last.current = identity;
  }, [identity, mutate]);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: false, dedupingInterval: 4000, onErrorRetry }}>
      <SessionScope />
      {/* Reads the search params: its own boundary keeps pages from rendering on the client because of it. */}
      <Suspense fallback={null}>
        <NavProgress />
      </Suspense>
      <ToastProvider>{children}</ToastProvider>
    </SWRConfig>
  );
}
