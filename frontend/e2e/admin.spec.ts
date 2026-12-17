import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

import { FIXTURE_PASSWORD, login } from "./helpers";

async function adminLogin(page: import("@playwright/test").Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(FIXTURE_PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
}

test("staff sign in to a separate admin area and land on the page they asked for", async ({ page }) => {
  await page.goto("/admin/review");
  await expect(page).toHaveURL(/\/admin\/login/);
  await adminLogin(page, "admin@example.com");
  await expect(page).toHaveURL(/\/admin\/review$/);
  await expect(page.getByRole("heading", { level: 1, name: "Hàng chờ duyệt" })).toBeVisible();
  // Not the student shell: no student header navigation.
  await expect(page.getByRole("navigation", { name: "Quản trị" })).toBeVisible();
  await expect(page.locator("header")).toHaveCount(0);

  await page.getByRole("link", { name: /Tổng quan/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Cần xử lý" })).toBeVisible();
  // The worker's state comes first, from its heartbeats; then what public competitions lack, each opening its list.
  await expect(page.getByRole("heading", { level: 2, name: /worker|hệ thống/i }).first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Thông tin còn thiếu" })).toBeVisible();
  // What happened lately is told by the runs themselves; the filter keeps one kind of event.
  const recent = page.getByRole("region", { name: "Vừa xảy ra" });
  await recent.getByRole("button", { name: "Đọc nguồn" }).click();
  await expect(recent.getByRole("listitem").first()).toContainText(/Đọc .+: (\d+|không có) trang mới/);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  const gap = page.getByRole("link", { name: /thiếu \d+/ }).first();
  const lacking = Number(/thiếu (\d+)/.exec((await gap.innerText()).replace(/\s+/g, " "))![1]);
  await gap.click();
  await expect(page).toHaveURL(/\/admin\/competitions\?view=missing&field=/);
  await expect(page.locator("main tbody tr")).toHaveCount(lacking);

  await page.getByRole("link", { name: /Phân tích/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Từ xem đến lập đội" })).toBeVisible();
  await expect(page.getByText("Không phải số đăng ký thành công", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL(/\/admin\/login/);
  await page.goto("/admin/dashboard");
  await expect(page).toHaveURL(/\/admin\/login/);
});

test("students cannot use the admin area, and a refused portal sign-in leaves their site session", async ({ page }) => {
  await login(page, "ngochan@example.com");
  await page.goto("/admin/dashboard");
  await expect(page).toHaveURL(/\/admin\/login/);
  expect((await page.request.get("/api/admin/dashboard")).status()).toBe(401);
  await adminLogin(page, "ngochan@example.com");
  await expect(page.getByText("Tài khoản này không có quyền quản trị", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/login/);
  expect((await page.request.get("/api/admin/dashboard")).status()).toBe(401);
  expect(((await (await page.request.get("/api/auth/me")).json()) as { user: { email: string } }).user.email).toBe("ngochan@example.com");
});

test("a student on the site and an admin in the portal share one browser, each signing out alone", async ({ page, context }) => {
  await login(page, "ngochan@example.com");
  const portal = await context.newPage();
  await portal.goto("/admin/login");
  await adminLogin(portal, "admin@example.com");
  await expect(portal).toHaveURL(/\/admin\/dashboard$/);
  // Both sessions work side by side in two tabs.
  await page.goto("/me/skills");
  await expect(page.getByText("Vui lòng đăng nhập")).toHaveCount(0);
  const me = async () => ((await (await page.request.get("/api/auth/me")).json()) as { user: { email: string } }).user.email;
  expect(await me()).toBe("ngochan@example.com");
  expect((await page.request.get("/api/admin/dashboard")).status()).toBe(200);
  // Signing out of the portal leaves the student signed in.
  await portal.getByRole("button", { name: "Đăng xuất" }).first().click();
  await expect(portal).toHaveURL(/\/admin\/login/);
  expect(await me()).toBe("ngochan@example.com");
  expect((await page.request.get("/api/admin/dashboard")).status()).toBe(401);
  // And signing out of the site leaves the portal signed in.
  await adminLogin(portal, "admin@example.com");
  await expect(portal).toHaveURL(/\/admin\/dashboard$/);
  expect((await page.request.post("/api/auth/logout", { headers: { "X-Requested-With": "conexus" } })).status()).toBe(204);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  await portal.reload();
  await expect(portal.getByRole("navigation", { name: "Quản trị" })).toBeVisible();
});
