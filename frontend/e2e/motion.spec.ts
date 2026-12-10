import { expect, test } from "@playwright/test";

import { api, apiLogin, createTeam, disbandTeam, login } from "./helpers";

const startup = "/competitions/startup-challenge-2027";

test("watching shows at once, and goes back with the error when the server refuses", async ({ page }) => {
  await apiLogin(page.request, "minhanh@example.com");
  await api(page.request, "DELETE", "/api/competitions/startup-challenge-2027/watch").catch(() => undefined);
  await page.goto(startup);
  const watch = page.getByRole("button", { name: /theo dõi/i });
  await expect(watch).toHaveAttribute("aria-pressed", "false");

  // A slow server that then refuses: the press shows before any answer, and is undone when the refusal arrives.
  let release!: () => void;
  const answered = new Promise<void>((r) => (release = r));
  await page.route("**/api/competitions/startup-challenge-2027/watch", async (route) => {
    await answered;
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable", message: "Máy chủ đang bận." } }) });
  });
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "true", { timeout: 200 });
  await expect(watch).toBeEnabled(); // no spinner taking the button away; a second press is ignored until the answer
  release();
  await expect(watch).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Máy chủ đang bận.")).toBeVisible();
  await page.unroute("**/api/competitions/startup-challenge-2027/watch");

  // A real answer keeps the new state.
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Bạn sẽ nhận nhắc hạn")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /theo dõi/i })).toHaveAttribute("aria-pressed", "true");
  await api(page.request, "DELETE", "/api/competitions/startup-challenge-2027/watch");
});

test("Back to Discover keeps the filter, page and place, without asking the server again", async ({ page }) => {
  await page.goto("/?status=all&page=2");
  const cards = page.locator("article a.card-link");
  await expect(cards.first()).toBeVisible();
  await page.waitForFunction(() => Object.keys(document.querySelector("article a.card-link") ?? {}).some((k) => k.startsWith("__react")));
  const target = cards.nth(7);
  await target.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(200);
  const before = { url: page.url(), y: await page.evaluate(() => scrollY) };
  expect(before.y).toBeGreaterThan(300);
  await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));

  const href = await target.getAttribute("href");
  await target.hover();
  await page.waitForTimeout(300);
  await target.click();
  await page.waitForURL(`**${href}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const asked: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/" || u.pathname.startsWith("/api/competitions?")) asked.push(r.url());
  });
  await page.goBack();
  await expect(cards.first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(page.url()).toBe(before.url);
  // Same document (no reload), same place, and the list came from the router's cache.
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
  expect(Math.abs((await page.evaluate(() => scrollY)) - before.y)).toBeLessThan(40);
  expect(asked).toEqual([]);
});

test("team tabs move one indicator, and arrow keys do not open a heavy tab until it is chosen", async ({ page }) => {
  await apiLogin(page.request, "giabao@example.com");
  const team = await createTeam(page.request, `E2E tabs ${Date.now() % 100000}`, [{ title: "Thuyết trình", skill: "thuyết trình" }]);
  try {
    await login(page, "giabao@example.com");
    let chatAsked = 0;
    page.on("request", (r) => { if (r.url().includes(`/api/teams/${team.id}/messages`)) chatAsked += 1; });
    await page.goto(`/teams/${team.id}`);
    const list = page.getByRole("tablist", { name: "Các mục" });
    await expect(list).toHaveAttribute("data-indicator", "");
    const overview = list.getByRole("tab", { name: "Tổng quan" });
    const chat = list.getByRole("tab", { name: /^Trò chuyện/ });
    await expect(overview).toHaveAttribute("aria-selected", "true");
    // Manual activation: the arrow key moves focus only; the chat (which polls) opens on Enter.
    await overview.focus();
    await page.keyboard.press("ArrowRight");
    await expect(chat).toBeFocused();
    await expect(overview).toHaveAttribute("aria-selected", "true");
    expect(chatAsked).toBe(0);
    await page.keyboard.press("Enter");
    await expect(chat).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("Tin nhắn cho đội")).toBeVisible();
    expect(chatAsked).toBeGreaterThan(0);
    // A deep link opens its tab; an unknown one falls back to the first.
    await page.goto(`/teams/${team.id}?tab=composer`);
    await expect(list.getByRole("tab", { name: "Team Composer" })).toHaveAttribute("aria-selected", "true");
    await page.goto(`/teams/${team.id}?tab=nope`);
    await expect(overview).toHaveAttribute("aria-selected", "true");
  } finally {
    await disbandTeam(page.request, team.id);
  }
});
