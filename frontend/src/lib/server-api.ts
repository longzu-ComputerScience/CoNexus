import "server-only";

import { cookies } from "next/headers";

import { SITE_COOKIE, STAFF_COOKIE } from "./server-auth";

const API = process.env.CONEXUS_API_INTERNAL_URL ?? "http://127.0.0.1:8010";

/**
 * Server-side fetch to the API, forwarding the viewer's session cookies as the browser would send them (the site's,
 * and the admin portal's for a staff preview; the API decides what each may see). Returns null on 404.
 */
export async function serverGet<T>(path: string): Promise<T | null> {
  const jar = await cookies();
  const cookie = [SITE_COOKIE, STAFF_COOKIE]
    .map((name) => [name, jar.get(name)?.value] as const)
    .filter(([, v]) => v)
    .map(([name, v]) => `${name}=${v}`)
    .join("; ");
  const res = await fetch(`${API}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${path} failed with ${res.status}`);
  return (await res.json()) as T;
}
