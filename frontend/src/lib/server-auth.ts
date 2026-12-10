import "server-only";

import { cookies } from "next/headers";

import type { Me } from "./types";

const API = process.env.CONEXUS_API_INTERNAL_URL ?? "http://127.0.0.1:8010";
const RANK = { student: 0, organizer: 1, moderator: 2, admin: 3 } as const;

/** Cookie names of the two sign-in realms; the API never accepts one realm's token in the other's place. */
export const SITE_COOKIE = "conexus_session";
export const STAFF_COOKIE = "conexus_staff";

async function whoAmI(cookie: string, path: string): Promise<Me | null> {
  const token = (await cookies()).get(cookie)?.value;
  if (!token) return null;
  const res = await fetch(`${API}${path}`, { headers: { cookie: `${cookie}=${token}` }, cache: "no-store" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`API ${path} failed with ${res.status}`);
  return ((await res.json()) as { user: Me }).user;
}

/** The person signed in to the site, or null (no cookie, expired or revoked session). */
export function currentUser(): Promise<Me | null> {
  return whoAmI(SITE_COOKIE, "/api/auth/me");
}

/** The staff member signed in to the admin portal (its own session, independent of the site's), or null. */
export function currentStaff(): Promise<Me | null> {
  return whoAmI(STAFF_COOKIE, "/api/admin/auth/me");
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
