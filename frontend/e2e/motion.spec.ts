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

test("the main menu sits at the centre from 1024 px, keeps one line down to 768 px, and one underline follows the route", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
  // How far the menu's centre is from the centre of the header's content box, and the tallest item.
  const measure = () =>
    page.evaluate(() => {
      const bar = document.querySelector("header > div")!;
      const cs = getComputedStyle(bar);
      const b = bar.getBoundingClientRect();
      const n = document.querySelector('nav[aria-label="Điều hướng chính"]')!.getBoundingClientRect();
      const centre = (b.left + parseFloat(cs.paddingLeft) + b.right - parseFloat(cs.paddingRight)) / 2;
      const items = [...document.querySelectorAll('nav[aria-label="Điều hướng chính"] a > span')].map((s) => s.getBoundingClientRect().height);
      return { offset: Math.abs((n.left + n.right) / 2 - centre), tallest: Math.max(...items) };
    });
  const underline = () =>
    page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>("[data-nav-indicator]");
      const label = document.querySelector('nav[aria-label="Điều hướng chính"] [aria-current="page"] > span');
      if (!bar) return null;
      const r = bar.getBoundingClientRect();
      const l = label?.getBoundingClientRect();
      const pad = label ? parseFloat(getComputedStyle(label).paddingLeft) : 0;
      return { opacity: getComputedStyle(bar).opacity, left: r.left, width: r.width, labelLeft: l ? l.left + pad : null, labelWidth: l ? l.width - 2 * pad : null };
    });

  for (const who of ["guest", "signed in"]) {
    if (who === "signed in") await login(page, "giabao@example.com");
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto("/");
    // The sign-in buttons and the account menu differ in width; the menu does not move with them.
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(async () => (await measure()).offset, { message: `${who} at ${width}` }).toBeLessThanOrEqual(2);
    }
    for (const width of [1023, 768]) {
      await page.setViewportSize({ width, height: 800 });
      expect((await measure()).tallest, `${who} at ${width}: one line`).toBeLessThanOrEqual(36);
    }
  }

  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(nav.getByRole("link", { name: "Cuộc thi" })).toHaveAttribute("aria-current", "page");
  await expect(nav).toHaveAttribute("data-indicator", "");
  const under = async () => {
    const u = (await underline())!;
    return Math.abs(u.left - u.labelLeft!) < 1.5 && Math.abs(u.width - u.labelWidth!) < 1.5 && u.opacity === "1";
  };
  await expect.poll(under).toBe(true);
  // A route change moves the same underline to the page opened.
  await nav.getByRole("link", { name: "Hồ sơ năng lực" }).click();
  await expect(page).toHaveURL(/\/me\/skills/);
  await expect(nav.getByRole("link", { name: "Hồ sơ năng lực" })).toHaveAttribute("aria-current", "page");
  await expect.poll(under).toBe(true);
  // Hovering another item tints it; the underline stays with the current page.
  await nav.getByRole("link", { name: "Đội của tôi" }).hover();
  await page.waitForTimeout(300);
  expect(await under()).toBe(true);
  // A page outside the menu: nothing is marked current and the underline fades out.
  await page.getByRole("contentinfo").getByRole("link", { name: "Nguồn dữ liệu" }).click();
  await expect(page).toHaveURL(/\/about\/data$/);
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
  await expect.poll(async () => (await underline())?.opacity).toBe("0");
});
