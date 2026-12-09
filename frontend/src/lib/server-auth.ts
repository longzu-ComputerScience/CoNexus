import "server-only";

import { cookies } from "next/headers";

import type { Me } from "./types";

const API = process.env.CONEXUS_API_INTERNAL_URL ?? "http://127.0.0.1:8010";
const RANK = { student: 0, organizer: 1, moderator: 2, admin: 3 } as const;

/** The signed-in user as the API sees them, or null (no cookie, expired or revoked session). */
export async function currentUser(): Promise<Me | null> {
  const session = (await cookies()).get("conexus_session")?.value;
  if (!session) return null;
  const res = await fetch(`${API}/api/auth/me`, { headers: { cookie: `conexus_session=${session}` }, cache: "no-store" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`API /api/auth/me failed with ${res.status}`);
  return ((await res.json()) as { user: Me }).user;
}

export function atLeast(me: Me | null, role: Me["role"]): boolean {
  return Boolean(me) && RANK[me!.role] >= RANK[role];
}

/** Only paths inside the admin area; anything else falls back to the dashboard. */
export function adminNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/admin/") || next.startsWith("/admin/login") || next.includes("\\")) {
    return "/admin/dashboard";
  }
  return next;
}
