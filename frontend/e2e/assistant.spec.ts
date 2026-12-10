import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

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
  await expect(page.getByRole("button", { name: "Hỏi trợ lý về Startup Challenge 2027" })).toBeFocused();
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
