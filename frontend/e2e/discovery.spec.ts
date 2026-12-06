import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("anonymous visitor searches competitions and inspects provenance", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Cuộc thi cho sinh viên" })).toBeVisible();
  await page.getByLabel("Tìm cuộc thi").fill("cuộc thi khởi nghiệp online");
  await page.getByLabel("Tìm cuộc thi").press("Enter");
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByText("Đã hiểu:")).toBeVisible();

  const first = page.locator("article h3 a").first();
  await expect(first).toBeVisible();
  await first.click();
  await page.waitForURL(/\/competitions\//);
  await expect(page.getByRole("complementary", { name: "Thông tin chính" })).toBeVisible({ timeout: 30_000 });
  // Key facts first; a fact the sources do not state is labelled, never invented.
  await expect(page.getByText("Hạn đăng ký").first()).toBeVisible();
  // Evidence for each field is one disclosure away, in the single sources section.
  const sources = page.locator("section", { has: page.getByRole("heading", { name: "Nguồn và thể lệ" }) });
  await expect(sources.getByText(/Nguồn chính thức|Trang tổng hợp|Đơn vị liên quan|Cộng đồng/).first()).toBeVisible();
  await sources.getByText("Đối chiếu từng thông tin với nguồn").click();
  await expect(sources.locator("dl dt").first()).toBeVisible();
  expect(await sources.locator("dl dd").count()).toBeGreaterThan(0);
  const a11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  const serious = a11y.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});

test("search with no results shows guidance", async ({ page }) => {
  await page.goto("/?q=zzzz-khong-co-cuoc-thi-nao");
  await expect(page.getByText("Không có cuộc thi phù hợp")).toBeVisible();
});

test("filters update the result list", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Miễn phí" }).click();
  await expect(page).toHaveURL(/free=true/);
  await page.getByLabel("Trạng thái").selectOption("all");
  await expect(page).toHaveURL(/status=all/);
});

for (const path of ["/", "/login", "/register", "/about/data", "/about/privacy"]) {
  test(`no serious accessibility violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}
