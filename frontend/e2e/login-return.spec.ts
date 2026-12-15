import { expect, type Page, test } from "@playwright/test";

import { FIXTURE_PASSWORD } from "./helpers";

// Signing in from the header (phone menu or desktop bar) returns to the exact page, query and filters included.
const DETAIL = "/competitions/e2e-thi-ca-nhan-hoac-doi";
const FILTERED = "/?free=true&mode=online&status=all";

async function signIn(page: Page, email: string) {
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(FIXTURE_PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

test.describe("from the phone menu", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  async function menuLogin(page: Page) {
    await page.getByRole("button", { name: "Mở menu" }).click();
    await page.getByRole("navigation", { name: "Điều hướng" }).getByRole("link", { name: "Đăng nhập" }).click();
  }

  test("a competition page", async ({ page }) => {
    await page.goto(DETAIL);
    await menuLogin(page);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(DETAIL)}`);
    await signIn(page, "quochuy@example.com");
    await expect(page).toHaveURL(DETAIL);
    await expect(page.getByRole("button", { name: "Mở menu" })).toBeVisible();
    await page.getByRole("button", { name: "Mở menu" }).click();
    await expect(page.getByRole("navigation", { name: "Điều hướng" }).getByRole("link", { name: "Đăng nhập" })).toHaveCount(0);
  });

  test("discovery with filters", async ({ page }) => {
    await page.goto(FILTERED);
    await expect(page.getByRole("button", { name: "Bỏ lọc: Miễn phí" })).toBeVisible();
    await menuLogin(page);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(FILTERED)}`);
    await signIn(page, "quochuy@example.com");
    await expect(page).toHaveURL(FILTERED);
    await expect(page.getByRole("button", { name: "Bỏ lọc: Miễn phí" })).toBeVisible();
  });
});

test("the desktop bar builds the same link, query included", async ({ page }) => {
  await page.goto(FILTERED);
  const bar = page.getByRole("banner");
  await expect(bar.getByRole("link", { name: "Đăng nhập" })).toHaveAttribute("href", `/login?next=${encodeURIComponent(FILTERED)}`);
  await expect(bar.getByRole("link", { name: "Tạo tài khoản" })).toHaveAttribute("href", `/register?next=${encodeURIComponent(FILTERED)}`);
  await bar.getByRole("link", { name: "Đăng nhập" }).click();
  await signIn(page, "quochuy@example.com");
  await expect(page).toHaveURL(FILTERED);
});
