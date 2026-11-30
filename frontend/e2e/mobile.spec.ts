import { expect, test } from "@playwright/test";

import { login } from "./helpers";

async function noHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("discovery works on a phone: menu, filters and results", async ({ page }) => {
  await page.goto("/");
  await noHorizontalOverflow(page);
  await page.getByRole("button", { name: "Bộ lọc" }).click();
  await expect(page.getByRole("button", { name: "Miễn phí" })).toBeVisible();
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
