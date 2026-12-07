import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { participantStatements } from "../src/lib/participation";
import { apiLogin } from "./helpers";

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
  // Source documents are one disclosure away, in the single sources section.
  const sources = page.locator("section", { has: page.getByRole("heading", { name: "Nguồn và thể lệ" }) });
  await sources.getByText(/Xem nguồn và tài liệu/).click();
  await expect(sources.getByText(/Nguồn chính thức|Trang tổng hợp|Đơn vị liên quan|Cộng đồng/).first()).toBeVisible();
  await expect(sources.locator("details a[href^='http']").first()).toBeVisible();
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

test("registration resources and participation terms remain accessible with and without a profile", async ({ page }) => {
  const slug = "startup-challenge-2027";
  const detail = await (await page.request.get("/api/competitions/" + slug)).json();
  expect(detail.entry_forms).toHaveLength(2);
  for (const signedIn of [false, true]) {
    if (signedIn) await apiLogin(page.request, "minhanh@example.com");
    await page.goto("/competitions/" + slug);
    const eligibility = page.getByRole("region", { name: "Điều kiện tham gia" });
    if (signedIn) await expect(eligibility.getByText("Chưa xác định đủ điều kiện")).toBeVisible();
    expect((await eligibility.innerText()).split(detail.target_participants).length - 1).toBe(1);
    await page.getByRole("link", { name: "Chọn biểu mẫu đăng ký" }).focus();
    await page.keyboard.press("Enter");
    const milestone = page.locator("section[aria-labelledby=timeline] #entry-forms");
    await expect(milestone).toBeFocused();
    await expect(milestone).toContainText("Mở đăng ký");
    await expect(milestone.getByRole("link")).toHaveCount(2);
    for (const form of detail.entry_forms) await expect(milestone.locator(`a[href="${form.url}"]`)).toBeVisible();
  }
});

test("participation wording preserves distinct audiences, exclusions and thresholds", () => {
  const audience = "Sinh viên toàn quốc";
  const extra = ["Sinh viên Tôn Đức Thắng", "Chỉ sinh viên Tôn Đức Thắng", "Sinh viên hoặc cựu sinh viên Tôn Đức Thắng",
    "Không áp dụng cho cựu sinh viên", "Nhóm phải có ít nhất 50% sinh viên Tôn Đức Thắng"];
  const rules = [audience + ".", ...extra, ...extra].map((raw_text) => ({ kind: "other", params: {}, raw_text, origin: "official" }));
  expect(participantStatements(audience, rules).conditions).toEqual(extra);
  expect(participantStatements(null, rules).conditions).toEqual([audience + ".", ...extra]);
});
