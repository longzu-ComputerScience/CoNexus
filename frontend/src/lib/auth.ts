"use client";

import useSWR from "swr";

import { ApiError, fetcher } from "./api";
import type { Me } from "./types";

export function useMe() {
  const { data, error, isLoading, mutate } = useSWR<{ user: Me }>("/api/auth/me", fetcher, {
    shouldRetryOnError: (err) => !(err instanceof ApiError && err.status === 401),
    revalidateOnFocus: true,
  });
  const unauthorized = error instanceof ApiError && error.status === 401;
  return {
    me: unauthorized ? null : data?.user,
    loading: isLoading,
    loggedIn: Boolean(data?.user) && !unauthorized,
    mutate,
  };
}

export function hasRole(me: Me | null | undefined, role: Me["role"]): boolean {
  const rank = { student: 0, organizer: 1, moderator: 2, admin: 3 } as const;
  return Boolean(me) && rank[me!.role] >= rank[role];
}
