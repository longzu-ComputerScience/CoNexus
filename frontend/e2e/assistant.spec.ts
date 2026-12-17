import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, test } from "@playwright/test";

import { login } from "./helpers";

test("the assistant answers from the competition database, with real links", async ({ page }) => {
  await page.goto("/assistant");
  await page.getByRole("button", { name: "Tìm cuộc thi AI online còn hạn đăng ký" }).click();
  const answer = page.locator(".assistant-turn").first();
  await expect(answer.locator("article").first()).toBeVisible();
  const href = await answer.locator("article a.card-link").first().getAttribute("href");
  expect(href).toMatch(/^\/competitions\/[a-z0-9-]+$/);
  // The route used is named, and a reply produced without a model says so.
  await expect(answer.getByText(/Đã tìm cuộc thi/)).toBeVisible();
  const llm = await (await page.request.get("/api/assistant/status")).json();
  if (!llm.llm_available) await expect(answer.getByText("Trả lời bằng câu mẫu, không qua mô hình AI.")).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test("from a competition page the assistant opens beside it and checks the student's eligibility", async ({ page }) => {
  await login(page, "minhanh@example.com");
  await page.goto("/competitions/startup-challenge-2027");
  const ask = page.getByRole("button", { name: "Hỏi trợ lý", exact: true });
  await ask.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  await ask.click();
  const panel = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  // The panel says what it is asked about and takes the keyboard; the page stays where it was.
  await expect(panel.getByText("Đang hỏi về")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Startup Challenge 2027" })).toBeVisible();
  await expect(panel.locator("[data-assistant-input]")).toBeFocused();
  await expect(page).toHaveURL(/\/competitions\/startup-challenge-2027$/);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/assistant/chat") && r.method() === "POST");
  await panel.getByRole("button", { name: "Mình có đủ điều kiện tham gia không?" }).click();
  // Only a typed descriptor goes to the server, never page text.
  expect((await sent).postDataJSON().context).toEqual({ kind: "competition", slug: "startup-challenge-2027" });
  const verdict = panel.locator(".assistant-turn").first();
  await expect(verdict.getByText(/Điều kiện tham gia ·/)).toBeVisible();
  // The page admits two alternative groups (alumni of the organising university, or students of any university or
  // college); the fixture student meets the second, and the answer names the group it was decided on.
  await expect(verdict.getByText("Bạn đủ điều kiện tham gia", { exact: true })).toBeVisible();
  await expect(verdict.getByText(/^Nhóm sinh viên/)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  // Closing hands the keyboard back to the launcher; the conversation stays for the next page and the full view.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "Hỏi trợ lý CoNexus về Startup Challenge 2027" })).toBeFocused();
  // Kept in memory only (not in storage), so it survives moving around the site, not a reload.
  await page.getByRole("navigation").getByRole("link", { name: "Trợ lý", exact: true }).click();
  await expect(page).toHaveURL(/\/assistant$/);
  await expect(page.locator(".assistant-turn")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Hỏi trợ lý/ })).toHaveCount(0);
});

test("the full assistant page still opens with a competition from a link", async ({ page }) => {
  await page.goto("/assistant?c=startup-challenge-2027");
  await expect(page.getByRole("link", { name: "Startup Challenge 2027" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cuộc thi này yêu cầu những gì?" })).toBeVisible();
});

// Every animation running on the launcher or inside it.
const moving = (launcher: Locator) =>
  launcher.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.playState === "running").map((a) => (a as CSSAnimation).animationName));

test("the assistant's character says hello once, names what it does, rests between short moves, thinks, and says when an answer is ready", async ({ page, browser }) => {
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Hỏi trợ lý CoNexus" });
  const tip = launcher.locator("[data-launcher-tip]");
  const figure = launcher.locator(".buddy");
  await expect(figure).toBeVisible();
  // Once per session it waves and says hello, then is quiet; not again on the next page.
  await expect(tip).toHaveText("Chào bạn, mình giúp tìm cuộc thi nhé?");
  await expect(tip).toHaveCSS("opacity", "1");
  await expect(launcher).toHaveAttribute("data-do", "wave");
  await expect(tip).toHaveCSS("opacity", "0", { timeout: 8000 });
  // At rest nothing runs on and on: whatever plays is a short one-off that ends.
  await expect.poll(() => moving(launcher), { timeout: 5000 }).toEqual([]);
  expect(await launcher.evaluate((el) => el.getAnimations({ subtree: true }).some((a) => a.effect!.getComputedTiming().iterations === Infinity))).toBe(false);
  // A sign of life comes by itself within a few seconds.
  await page.waitForFunction(() => /blink|look/.test(document.querySelector<HTMLElement>("button.launcher")?.dataset.do ?? ""), undefined, { polling: "raf", timeout: 10_000 });
  await page.goto("/watching");
  await expect(launcher).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(tip).toHaveCSS("opacity", "0");

  // The tooltip says what it does, under the pointer and under keyboard focus; on a competition it names it.
  await launcher.hover();
  await expect(tip).toHaveText("Hỏi trợ lý");
  await expect(tip).toHaveCSS("opacity", "1");
  await page.goto("/competitions/startup-challenge-2027");
  const about = page.getByRole("button", { name: "Hỏi trợ lý CoNexus về Startup Challenge 2027" });
  await about.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(about).toBeFocused();
  await expect(about.locator("[data-launcher-tip]")).toHaveText("Hỏi trợ lý về Startup Challenge 2027");
  await expect(about.locator("[data-launcher-tip]")).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  const beside = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  await expect(beside).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(beside).toBeHidden();
  await expect(about).toBeFocused();

  // With reduced motion it speaks and shows its focus ring, but nothing on it moves, in the greeting or later.
  const calm = await browser.newContext({ reducedMotion: "reduce", baseURL: new URL(page.url()).origin });
  const quiet = await calm.newPage();
  await quiet.goto("/");
  const q = quiet.getByRole("button", { name: "Hỏi trợ lý CoNexus" });
  await expect(q.locator("[data-launcher-tip]")).toHaveText(/^Chào bạn/);
  expect(await moving(q)).toEqual([]);
  await q.hover();
  expect(await moving(q)).toEqual([]);
  await expect(q.locator("[data-launcher-tip]")).toHaveCSS("opacity", "1");
  await q.focus();
  await quiet.keyboard.press("Shift+Tab");
  await quiet.keyboard.press("Tab");
  await expect(q).toBeFocused();
  await expect(q).toHaveCSS("outline-style", "solid");
  expect(await moving(q)).toEqual([]);
  await calm.close();

  // An answer that takes a while: the closed launcher says it is being written, then that it has arrived.
  await page.goto("/");
  await page.route("**/api/assistant/chat", async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await page.getByRole("button", { name: "Hỏi trợ lý CoNexus" }).click();
  const panel = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  await panel.getByRole("button", { name: "Tìm cuộc thi AI online còn hạn đăng ký" }).click();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "Hỏi trợ lý CoNexus, đang trả lời" })).toBeFocused();
  await expect(page.locator("button.launcher .buddy")).toHaveAttribute("data-mood", "thinking");
  await expect(page.getByRole("button", { name: "Hỏi trợ lý CoNexus (có câu trả lời mới)" })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("button.launcher .buddy")).toHaveAttribute("data-mood", "happy");
  await expect(page.locator("[data-launcher-tip]")).toHaveText("Mình có câu trả lời rồi!");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".assistant-turn")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Hỏi trợ lý CoNexus" })).toBeFocused();
});

test("on a wide screen the launcher is dragged with the mouse right after the press, rests on the nearer edge, keeps that place, and a click in place opens it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Hỏi trợ lý CoNexus" });
  const panel = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  const box = async () => {
    // Read once it has stopped gliding to its edge.
    // Two reads at least 100 ms apart that agree (the first try only takes a reading).
    let last: { x: number; y: number; width: number; height: number } | null = null;
    await expect(async () => {
      const now = (await launcher.boundingBox())!;
      const still = last !== null && Math.abs(now.x - last.x) < 0.5 && Math.abs(now.y - last.y) < 0.5;
      last = now;
      expect(still).toBe(true);
    }).toPass({ intervals: [100, 100, 200, 400] });
    return last!;
  };
  // At first: bottom right, 16 px in.
  const start = await box();
  expect(Math.round(1440 - start.x - start.width)).toBe(16);
  expect(Math.round(900 - start.y - start.height)).toBe(16);
  // Pressed and moved at once: it follows the mouse, then rests on the left edge at that height, and stays shut.
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(400, 420, { steps: 12 });
  await expect(launcher).toHaveAttribute("data-dragging", "");
  expect((await launcher.boundingBox())!.x).toBeLessThan(500);
  await page.mouse.up();
  await page.mouse.move(720, 120);
  await expect(launcher).not.toHaveAttribute("data-dragging");
  const left = await box();
  expect(Math.round(left.x)).toBe(16);
  expect(Math.abs(left.y + left.height / 2 - 420)).toBeLessThanOrEqual(2);
  await expect(launcher).toHaveAttribute("data-side", "left");
  await expect(panel).toBeHidden();
  // A press let go in place (a hand that moves a pixel or two included) opens it; closing hands focus back, there.
  await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2);
  await page.mouse.down();
  await page.mouse.move(left.x + left.width / 2 + 2, left.y + left.height / 2 + 2);
  await page.mouse.up();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();
  // Kept on reload, and across 768 px both ways: same edge, same share of the height.
  await page.reload();
  const kept = await box();
  expect(Math.abs(kept.x - left.x) + Math.abs(kept.y - left.y)).toBeLessThanOrEqual(1.5);
  const share = (b: { y: number; height: number }, h: number) => (b.y - Math.max(64, h * 0.4)) / (h - Math.max(64, h * 0.4) - 16 - b.height);
  for (const size of [{ width: 600, height: 800 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    const b = await box();
    expect(Math.round(b.x)).toBe(16);
    expect(Math.abs(share(b, size.height) - share(left, 900))).toBeLessThan(0.01);
  }
});

test("the launcher never comes to rest by the header: dropped there it glides down, and a place an earlier version kept there is forgotten", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("conexus-launcher-place", '{"side":"left","y":0}'));
  await page.goto("/");
  const launcher = page.locator("button.launcher");
  // The earlier version's top left corner: back at the bottom right.
  await expect(launcher).toHaveAttribute("data-side", "right");
  const b = (await launcher.boundingBox())!;
  expect(Math.round(900 - b.y - b.height)).toBe(16);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("conexus-launcher-place"))).toBeNull();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 20, { steps: 12 });
  await page.mouse.up();
  await expect(launcher).toHaveAttribute("data-side", "left");
  await expect.poll(async () => Math.round((await launcher.boundingBox())!.y)).toBe(360);
});

test("on a wide screen a toast stays where it is when the moved launcher is beside it, not under it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "giabao@example.com");
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Hỏi trợ lý CoNexus" });
  // Down to the bottom left, level with where a toast comes up (centred, 16 px from the bottom).
  const b = (await launcher.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(100, 870, { steps: 12 });
  await page.mouse.up();
  await expect(launcher).toHaveAttribute("data-side", "left");
  await page.getByRole("button", { name: "Tài khoản" }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Đã đăng xuất." });
  await expect(toast).toBeVisible();
  // They share the bottom rows of the screen but not its width: the toast keeps its place, and both take clicks.
  await expect.poll(async () => { const t = (await toast.boundingBox())!; return Math.round(900 - t.y - t.height); }).toBe(16);
  const t = (await toast.boundingBox())!;
  const l = (await launcher.boundingBox())!;
  expect(l.y + l.height).toBeGreaterThan(t.y);
  expect(l.x + l.width).toBeLessThan(t.x);
  await toast.getByRole("button", { name: "Đóng thông báo" }).click();
  await expect(toast).toBeHidden();
  await launcher.click();
  await expect(page.getByRole("dialog", { name: "Trợ lý CoNexus" })).toBeVisible();
});
