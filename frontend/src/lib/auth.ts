"use client";

import useSWR from "swr";

import { ApiError, fetcher } from "./api";
import type { Me } from "./types";

/**
 * The signed-in person. Three outcomes are kept apart: signed in (`me`), signed out (`me === null`, the API said 401)
 * and unknown (`me === undefined` with `error`: the API could not be reached or failed). A failure is never shown as
 * "please sign in"; while an earlier answer is on hand it stays in use.
 */
export function useMe() {
  const { data, error, isLoading, mutate } = useSWR<{ user: Me }>("/api/auth/me", fetcher, {
    revalidateOnFocus: true,
  });
  const unauthorized = error instanceof ApiError && error.status === 401;
  return {
    me: unauthorized ? null : data?.user,
    loading: isLoading,
    loggedIn: Boolean(data?.user) && !unauthorized,
    /** Set only when the outcome is unknown: no answer yet and the request failed for a reason other than 401. */
    error: !unauthorized && !data ? (error as unknown) : undefined,
    mutate,
  };
}

/** The account must still confirm its e-mail before invitations, the teammate pool and submissions. */
export function verificationPending(me: Me | null | undefined): boolean {
  return Boolean(me?.verification_required && !me.email_verified);
}

/** What the server can do for signing in: Google, and e-mail delivery (password reset, verification links). */
export function useProviders(): { google: boolean; email: boolean } | undefined {
  return useSWR<{ google: boolean; email: boolean }>("/api/auth/providers", fetcher, { revalidateOnFocus: false }).data;
}

/**
 * False only when the server says e-mail cannot be delivered (production without a mail server): then nothing may
 * offer to send a link or say one was sent. Unknown (loading, failed) is not false: the server still refuses.
 */
export function useMailAvailable(): boolean {
  return useProviders()?.email !== false;
}

/**
 * Where "Đăng nhập" and "Tạo tài khoản" go so that the person comes back to `back` afterwards: a same-site path with its
 * query (filters, search) and, when it matters, a fragment. The login and register pages accept only same-site paths
 * (`safeNext`), so this never needs to check `back` itself.
 */
export function authHref(back: string, page: "login" | "register" = "login"): string {
  return `/${page}?next=${encodeURIComponent(back)}`;
}

export function hasRole(me: Me | null | undefined, role: Me["role"]): boolean {
  const rank = { student: 0, organizer: 1, moderator: 2, admin: 3 } as const;
  return Boolean(me) && rank[me!.role] >= rank[role];
}
