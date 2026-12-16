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

// What moves on the launcher: the button itself, its two greeting rings and each node of the mark.
const motion = (launcher: Locator) =>
  launcher.evaluate((el) => {
    const name = (e: Element, pseudo?: string) => getComputedStyle(e, pseudo).animationName;
    return {
      button: name(el),
      rings: [name(el, "::before"), name(el, "::after")],
      nodes: [...el.querySelectorAll(".launcher-mark circle")].map((c) => name(c)),
    };
  });
const still = { button: "none", rings: ["none", "none"], nodes: ["none", "none", "none", "none", "none"] };
// At rest with motion allowed: only the two rings move; the pill itself never pulses.
const looping = { ...still, rings: ["launcher-ring", "launcher-ring"] };

test("the launcher shows the CoNexus name, says what it does on hover and focus, keeps two rings going, and shows answering and a new answer", async ({ page, browser }) => {
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Hỏi trợ lý CoNexus" });
  const tip = launcher.locator("[data-launcher-tip]");
  // At rest: the mark and the name, and no tooltip.
  await expect(launcher.locator(".launcher-mark svg")).toBeVisible();
  await expect(launcher.getByText("CoNexus", { exact: true })).toBeVisible();
  await expect(tip).toHaveCSS("opacity", "0");
  // While it is on screen two rings spread every 3 s, the second a second behind, and never take a click. Once per
  // session a pass of light runs along the nodes, over within a second; not again on the next page.
  await expect(launcher).toHaveAttribute("data-hello", "");
  const hello = await launcher.evaluate((el) => {
    const s = (pseudo: string) => getComputedStyle(el, pseudo);
    return {
      rings: [s("::before"), s("::after")].map((r) => [r.animationName, r.animationDuration, r.animationDelay, r.animationIterationCount, r.pointerEvents]),
      nodes: [...el.querySelectorAll(".launcher-mark circle")].map((c) => getComputedStyle(c).animationName),
      nodesEnd: Math.max(
        ...el
          .getAnimations({ subtree: true })
          .filter((a) => (a as CSSAnimation).animationName === "launcher-node")
          .map((a) => Number(a.effect!.getComputedTiming().endTime)),
      ),
    };
  });
  expect(hello.rings).toEqual([
    ["launcher-ring", "3s", "0s", "infinite", "none"],
    ["launcher-ring", "3s", "1s", "infinite", "none"],
  ]);
  expect(hello.nodes).toEqual(Array(5).fill("launcher-node"));
  expect(hello.nodesEnd).toBeLessThanOrEqual(1000);
  await expect(launcher).not.toHaveAttribute("data-hello", { timeout: 1500 });
  expect(await motion(launcher)).toEqual(looping);
  // A hidden tab pauses the rings where they are; shown again, they go on.
  const visibility = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  const playState = () => launcher.evaluate((el) => [getComputedStyle(el, "::before").animationPlayState, getComputedStyle(el, "::after").animationPlayState]);
  await visibility(true);
  await expect(launcher).toHaveAttribute("data-paused", "");
  expect(await playState()).toEqual(["paused", "paused"]);
  await visibility(false);
  await expect(launcher).not.toHaveAttribute("data-paused");
  expect(await playState()).toEqual(["running", "running"]);
  await page.goto("/watching");
  await expect(launcher).toBeVisible();
  await page.waitForTimeout(300);
  await expect(launcher).not.toHaveAttribute("data-hello");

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

  // With reduced motion nothing on it moves, in the greeting or under the pointer: not the button, not either ring,
  // not any node of the mark. The focus ring still shows.
  const calm = await browser.newContext({ reducedMotion: "reduce", baseURL: new URL(page.url()).origin });
  const quiet = await calm.newPage();
  await quiet.goto("/");
  const q = quiet.getByRole("button", { name: "Hỏi trợ lý CoNexus" });
  await expect(q).toHaveAttribute("data-hello", "");
  expect(await motion(q)).toEqual(still);
  await q.hover();
  expect(await motion(q)).toEqual(still);
  await expect(q.locator("[data-launcher-tip]")).toHaveCSS("opacity", "1");
  await q.focus();
  await quiet.keyboard.press("Shift+Tab");
  await quiet.keyboard.press("Tab");
  await expect(q).toBeFocused();
  await expect(q).toHaveCSS("outline-style", "solid");
  expect(await motion(q)).toEqual(still);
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
  await expect(page.getByRole("button", { name: "Hỏi trợ lý CoNexus (có câu trả lời mới)" })).toBeVisible({ timeout: 20_000 });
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
  const share = (b: { y: number; height: number }, h: number) => (b.y - 64) / (h - 64 - 16 - b.height);
  for (const size of [{ width: 600, height: 800 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    const b = await box();
    expect(Math.round(b.x)).toBe(16);
    expect(Math.abs(share(b, size.height) - share(left, 900))).toBeLessThan(0.01);
  }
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
