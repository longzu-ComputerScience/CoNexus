import "server-only";

import { cookies } from "next/headers";

const API = process.env.CONEXUS_API_INTERNAL_URL ?? "http://127.0.0.1:8010";

/** Server-side fetch to the API, forwarding the viewer's session cookie. Returns null on 404. */
export async function serverGet<T>(path: string): Promise<T | null> {
  const jar = await cookies();
  const session = jar.get("conexus_session")?.value;
  const res = await fetch(`${API}${path}`, {
    headers: session ? { cookie: `conexus_session=${session}` } : {},
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${path} failed with ${res.status}`);
  return (await res.json()) as T;
}
