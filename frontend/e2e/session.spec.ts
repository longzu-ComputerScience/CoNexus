import { expect, test } from "@playwright/test";

import { apiLogin, createTeam, disbandTeam, login } from "./helpers";

test("signing out and in as someone else leaves nothing of the first account on screen", async ({ page }) => {
  // minhanh owns a team made for this test; giabao must not see it, nor minhanh's assistant conversation.
  await apiLogin(page.request, "minhanh@example.com");
  const name = `E2E phiên ${Date.now() % 100000}`;
  const team = await createTeam(page.request, name, [{ title: "Thuyết trình", skill: "thuyết trình" }]);
  try {
    await login(page, "minhanh@example.com");
    await page.goto("/me/teams");
    await expect(page.getByText(name)).toBeVisible();
    await page.getByRole("button", { name: /^Hỏi trợ lý/ }).click();
    const panel = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
    await panel.locator("[data-assistant-input]").fill("Tìm cuộc thi AI online còn hạn đăng ký");
    await panel.locator("[data-assistant-input]").press("Enter");
    await expect(panel.locator(".assistant-turn")).toHaveCount(1);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Tài khoản" }).click();
    await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
    await expect(page.getByRole("link", { name: "Đăng nhập" }).first()).toBeVisible();
    await login(page, "giabao@example.com");
    await page.goto("/me/teams");
    await expect(page.getByRole("heading", { name: "Đội đang tham gia" })).toBeVisible();
    await expect(page.getByText(name)).toHaveCount(0);
    await page.getByRole("button", { name: /^Hỏi trợ lý/ }).click();
    await expect(page.getByRole("dialog", { name: "Trợ lý CoNexus" }).locator(".assistant-turn")).toHaveCount(0);
  } finally {
    await apiLogin(page.request, "minhanh@example.com");
    await disbandTeam(page.request, team.id);
  }
});

test("a server that cannot answer who you are is a connection problem, not a sign-in prompt", async ({ page }) => {
  await login(page, "giabao@example.com");
  let down = true;
  let asked = 0;
  await page.route("**/api/auth/me", (r) => {
    if (!down) return r.continue();
    asked += 1;
    return r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable", message: "down" } }) });
  });
  await page.goto("/me/teams");
  await expect(page.getByText("Không tải được dữ liệu")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thử lại" })).toBeVisible();
  await expect(page.getByText("Vui lòng đăng nhập")).toHaveCount(0);
  // Once it answers again, retrying recovers the page without a reload.
  expect(asked).toBeLessThanOrEqual(4);
  down = false;
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByRole("heading", { name: "Đội đang tham gia" })).toBeVisible();
});

test("my teams puts what needs an answer first, then active teams, own requests, then the search", async ({ page }) => {
  await login(page, "giabao@example.com");
  await page.goto("/me/teams");
  const headings = page.getByRole("heading", { level: 2 });
  await expect(page.getByRole("heading", { name: "Đội đang tham gia" })).toBeVisible();
  const order = await headings.allTextContents();
  const at = (h: string) => order.indexOf(h);
  expect(at("Đội đang tham gia")).toBeGreaterThanOrEqual(0);
  if (at("Cần bạn trả lời") >= 0) expect(at("Cần bạn trả lời")).toBeLessThan(at("Đội đang tham gia"));
  if (at("Đang chờ đội duyệt") >= 0) expect(at("Đang chờ đội duyệt")).toBeGreaterThan(at("Đội đang tham gia"));
  if (at("Cuộc thi bạn đang tìm đội") >= 0) {
    expect(at("Cuộc thi bạn đang tìm đội")).toBeGreaterThan(Math.max(at("Đội đang tham gia"), at("Đang chờ đội duyệt")));
  }
});
