import { type APIRequestContext, expect, type Page } from "@playwright/test";

export const FIXTURE_PASSWORD = "conexus-dev-2026";
const API = { "X-Requested-With": "conexus" };

export async function login(page: Page, email: string, password = FIXTURE_PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

export async function apiLogin(request: APIRequestContext, email: string) {
  const r = await request.post("/api/auth/login", { headers: API, data: { email, password: FIXTURE_PASSWORD } });
  expect(r.ok()).toBeTruthy();
}

/** Signs in to the admin portal (its own session, separate from the site's) for staff API calls. */
export async function staffLogin(request: APIRequestContext, email: string) {
  const r = await request.post("/api/admin/auth/login", { headers: API, data: { email, password: FIXTURE_PASSWORD } });
  expect(r.ok()).toBeTruthy();
}

export async function api<T>(request: APIRequestContext, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, data?: unknown): Promise<T> {
  const r = await request.fetch(path, { method, headers: API, data });
  expect(r.ok(), `${method} ${path} -> ${r.status()} ${await r.text()}`).toBeTruthy();
  return (r.status() === 204 ? undefined : await r.json()) as T;
}

/** A published competition that currently accepts registrations and has a fixture interest pool. */
export async function activeCompetitionWithPool(request: APIRequestContext): Promise<string> {
  const list = await api<{ items: { slug: string; pool_size: number }[] }>(request, "GET", "/api/competitions?page_size=50");
  const withPool = list.items.find((c) => c.pool_size > 2);
  expect(withPool, "dev fixtures must be loaded (python -m conexus.cli dev-fixtures)").toBeTruthy();
  return withPool!.slug;
}

type MyTeams = { teams: { id: string; competition: { slug: string } }[] };

/**
 * A team owned by the signed-in fixture account, created for one test on an open competition it has no team in,
 * with the given roles (skills looked up by name). Tests own their teams, so they never depend on demo data or
 * on each other. Pair with `disbandTeam`.
 */
export async function createTeam(
  request: APIRequestContext,
  name: string,
  roles: { title: string; skill: string; importance?: "critical" | "important" | "nice" }[],
  /** Accounts that will join: the competition must not rule them out (e.g. a city-only competition). */
  joiners: APIRequestContext[] = [],
  /** Competitions to leave alone (e.g. one where an invitee already has a team made by the same test). */
  avoid: string[] = [],
): Promise<{ id: string; slug: string }> {
  const mine = await api<MyTeams>(request, "GET", "/api/me/teams");
  const taken = new Set([...mine.teams.map((t) => t.competition.slug), ...avoid]);
  const list = await api<{ items: { slug: string }[] }>(request, "GET", "/api/competitions?page_size=50");
  let slug: string | undefined;
  for (const s of list.items.map((c) => c.slug).filter((x) => !taken.has(x))) {
    const verdicts = await Promise.all(
      joiners.map((j) => api<{ status: string }>(j, "GET", `/api/competitions/${s}/eligibility`).then((e) => e.status)),
    );
    if (!verdicts.includes("ineligible")) {
      slug = s;
      break;
    }
  }
  expect(slug, "an open competition without a team of this account, open to the joiners").toBeTruthy();
  const team = await api<{ id: string }>(request, "POST", "/api/teams", {
    competition_slug: slug, name, max_members: 4, use_suggested_roles: false,
  });
  const resolved = [];
  for (const r of roles) {
    const found = await api<{ items: { id: number }[] }>(request, "GET", `/api/skills?q=${encodeURIComponent(r.skill)}`);
    resolved.push({ title: r.title, slots: 1, skills: [{ skill_id: found.items[0].id, importance: r.importance ?? "critical" }] });
  }
  await api(request, "PUT", `/api/teams/${team.id}/roles`, { roles: resolved });
  return { id: team.id, slug: slug! };
}

/** Disband a team created by `createTeam` (the owner leaving an otherwise empty team disbands it). */
export async function disbandTeam(request: APIRequestContext, teamId: string) {
  const detail = await api<{ members: { user_id: string; is_owner?: boolean; role?: string }[] }>(request, "GET", `/api/teams/${teamId}`);
  const me = await api<{ user: { id: string } }>(request, "GET", "/api/auth/me");
  for (const m of detail.members.filter((x) => x.user_id !== me.user.id)) {
    await api(request, "POST", `/api/teams/${teamId}/remove-member`, { user_id: m.user_id });
  }
  await api(request, "POST", `/api/teams/${teamId}/leave`);
}
