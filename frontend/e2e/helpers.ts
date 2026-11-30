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
