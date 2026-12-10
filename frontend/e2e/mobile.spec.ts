import { expect, test } from "@playwright/test";

import { login } from "./helpers";

async function noHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("discovery works on a phone: menu, filters and results", async ({ page }) => {
  await page.goto("/");
  await noHorizontalOverflow(page);
  // Filters open in a bottom sheet; choosing one updates the results behind it and stays removable outside it.
  await page.getByRole("button", { name: "Bộ lọc" }).click();
  const sheet = page.getByRole("dialog", { name: "Bộ lọc" });
  await sheet.getByRole("button", { name: "Miễn phí" }).click();
  await expect(page).toHaveURL(/free=true/);
  await sheet.getByRole("button", { name: /^Xem \d+ cuộc thi$/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Bỏ lọc: Miễn phí" })).toBeVisible();
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "Mở menu" }).click();
  await expect(page.getByRole("navigation", { name: "Điều hướng" }).getByRole("link", { name: "Hồ sơ năng lực" })).toBeVisible();
});

test("signed-in pages fit a phone screen", async ({ page }) => {
  await login(page, "giabao@example.com");
  for (const path of ["/me/skills", "/settings", "/me/teams", "/me/invitations", "/notifications"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await noHorizontalOverflow(page);
  }
  await page.goto("/me/skills");
  // Phones default to the list view of the skill graph.
  await expect(page.getByRole("button", { name: "Danh sách" })).toHaveAttribute("aria-pressed", "true");
});

test("on a phone the assistant is a sheet over the page, and closes back to it", async ({ page }) => {
  await page.goto("/competitions/startup-challenge-2027");
  await page.getByRole("button", { name: "Hỏi trợ lý về Startup Challenge 2027" }).click();
  const sheet = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  await expect(sheet.getByRole("button", { name: "Cuộc thi này yêu cầu những gì?" })).toBeVisible();
  const box = (await sheet.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(vp.width - 1);
  expect(box.y + box.height).toBeGreaterThanOrEqual(vp.height - 1);
  await noHorizontalOverflow(page);
  await sheet.getByRole("button", { name: "Đóng" }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/competitions\/startup-challenge-2027$/);
});
