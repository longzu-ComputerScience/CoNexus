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

test("from a competition page the assistant checks the signed-in student's eligibility", async ({ page }) => {
  await login(page, "minhanh@example.com");
  await page.goto("/competitions/startup-challenge-2027");
  await page.getByRole("link", { name: "Hỏi trợ lý" }).click();
  await expect(page).toHaveURL(/\/assistant\?c=startup-challenge-2027$/);
  await expect(page.getByRole("link", { name: "Startup Challenge 2027" })).toBeVisible();
  await page.getByRole("button", { name: "Mình có đủ điều kiện tham gia không?" }).click();
  const verdict = page.locator(".assistant-turn").first();
  await expect(verdict.getByText(/Điều kiện tham gia ·/)).toBeVisible();
  // The page admits two alternative groups (alumni of the organising university, or students of any university or
  // college); the fixture student meets the second, and the answer names the group it was decided on.
  await expect(verdict.getByText("Bạn đáp ứng điều kiện tham gia", { exact: true })).toBeVisible();
  await expect(verdict.getByText(/^Theo nhóm: Sinh viên/)).toBeVisible();
});
