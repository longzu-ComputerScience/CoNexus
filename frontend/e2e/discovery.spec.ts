import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { login } from "./helpers";

test("anonymous visitor searches competitions and inspects provenance", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Cuộc thi cho sinh viên" })).toBeVisible();
  await page.getByLabel("Tìm cuộc thi").fill("cuộc thi khởi nghiệp online");
  await page.getByLabel("Tìm cuộc thi").press("Enter"); // Enter searches at once instead of waiting for the pause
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

test("results follow the search box as the visitor types, without Enter", async ({ page }) => {
  await page.goto("/?category=startup");
  const box = page.getByRole("searchbox", { name: "Tìm cuộc thi" });
  const searches: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    // Navigations only: link prefetches (the next results page, say) carry their own header.
    if (u.pathname === "/" && u.searchParams.has("_rsc") && u.searchParams.has("q") && !r.headers()["next-router-prefetch"]) searches.push(u.searchParams.get("q")!);
  });
  await box.pressSequentially("khởi nghiệp", { delay: 60 });
  // One request for the run of typing, the filter kept, focus and every character still in the box.
  await expect(page).toHaveURL(/q=kh%E1%BB%9Fi\+nghi%E1%BB%87p|q=kh%E1%BB%9Fi%20nghi%E1%BB%87p/);
  await expect(page).toHaveURL(/category=startup/);
  await expect(page.locator("[aria-busy='true']")).toHaveCount(0);
  expect(searches).toEqual(["khởi nghiệp"]);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("khởi nghiệp");
  await expect(page.locator("#results-title")).toContainText("phù hợp");

  // After a pause to read the results, clearing the words is a new search; Back returns to the previous one and the
  // box follows it.
  await page.waitForTimeout(1700);
  await box.fill("");
  await expect(page).not.toHaveURL(/q=/);
  await page.goBack();
  await expect(page).toHaveURL(/q=/);
  await expect(box).toHaveValue("khởi nghiệp");
  await page.goBack();
  await expect(page).not.toHaveURL(/q=/);
  await expect(box).toHaveValue("");
});

test("a slow earlier response never replaces the results of a later query", async ({ page }) => {
  await page.goto("/");
  let first = true;
  await page.route(/_rsc=/, async (route) => {
    if (first && new URL(route.request().url()).searchParams.get("q") === "thiết kế") {
      first = false;
      await new Promise((r) => setTimeout(r, 2500));
    }
    await route.continue();
  });
  const box = page.getByRole("searchbox", { name: "Tìm cuộc thi" });
  await box.fill("thiết kế");
  await page.waitForTimeout(500);
  await box.fill("khởi nghiệp");
  await page.waitForTimeout(3500);
  await expect(page).toHaveURL(/q=kh/);
  await expect(box).toHaveValue("khởi nghiệp");
  await expect(page.getByText(/Đã hiểu/)).toBeVisible();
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

for (const path of ["/", "/login", "/register", "/about/data", "/privacy", "/terms", "/watching"]) {
  test(`no serious accessibility violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}

test("suggestions are not repeated in the list below them, on any page", async ({ page }) => {
  const hrefs = (scope: string) => page.locator(`${scope} article h3 a`).evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Gợi ý cho bạn" })).toHaveCount(0); // signed out
  await login(page, "minhanh@example.com");
  await page.goto("/");
  const suggestions = page.locator('section[aria-labelledby="rec-title"]');
  await expect(suggestions.getByRole("heading", { name: "Gợi ý cho bạn" })).toBeVisible();
  const suggested = await hrefs('section[aria-labelledby="rec-title"]');
  expect(suggested.length).toBeGreaterThan(0);
  expect(suggested.length).toBeLessThanOrEqual(3);
  const results = 'section[aria-labelledby="results-title"]';
  await expect(page.locator(results).getByRole("heading", { name: /cuộc thi khác/ })).toBeVisible();
  const listed = await hrefs(results);
  expect(listed.filter((h) => suggested.includes(h))).toEqual([]);
  if (await page.getByRole("link", { name: /Trang sau/ }).count()) {
    await page.goto("/?page=2");
    expect((await hrefs(results)).filter((h) => suggested.includes(h))).toEqual([]);
  }
  // With a filter the suggestions are not shown, so nothing is left out of the list.
  await page.goto("/?status=all");
  await expect(page.getByRole("heading", { name: "Gợi ý cho bạn" })).toHaveCount(0);
});

test("resting on a card prefetches that page, so the click needs no request; a quick click still works", async ({ page }) => {
  await page.goto("/");
  const links = page.locator('section[aria-labelledby="results-title"] article h3 a');
  const facts = page.getByRole("complementary", { name: "Thông tin chính" });

  // Pointer rests on the card: the whole page is fetched ahead, so it opens even with that page's requests blocked.
  const first = links.nth(0);
  const href = (await first.getAttribute("href"))!;
  const prefetched = page.waitForResponse((r) => new URL(r.url()).pathname === decodeURI(href) && r.request().headers()["next-router-prefetch"] !== undefined);
  await first.hover();
  await prefetched;
  await page.waitForLoadState("networkidle");
  await page.route((url) => url.pathname === decodeURI(href), (route) => route.abort());
  await first.click();
  await expect(facts).toBeVisible();
  await expect(page).toHaveURL(href);
  await page.unrouteAll();

  // A click with no rest before it (Playwright moves and presses at once) fetches on click and gives feedback.
  await page.goto("/");
  const second = links.nth(1);
  const target = (await second.getAttribute("href"))!;
  await second.click();
  await expect(page).toHaveURL(target);
  await expect(facts).toBeVisible();
});

test("a slow page shows a delayed status with the mark; a fast one never flashes it", async ({ page }) => {
  // Records whether the delayed status was ever painted visibly.
  await page.addInitScript(() => {
    const w = window as unknown as { __shown: boolean };
    w.__shown = false;
    const check = () => {
      const el = document.querySelector(".wait-reveal");
      if (el && parseFloat(getComputedStyle(el).opacity) > 0.01) w.__shown = true;
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
  await page.goto("/");
  const links = page.locator('section[aria-labelledby="results-title"] article h3 a');
  const wait = page.getByText("Đang mở cuộc thi…");
  const facts = page.getByRole("complementary", { name: "Thông tin chính" });

  // Fast server (local): the page arrives well inside the delay, and the status never shows.
  await links.nth(3).click();
  await expect(facts).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __shown: boolean }).__shown)).toBe(false);
  await page.goBack();
  // Slow server: hold the page's request so the navigation stays pending.
  const href = (await links.nth(2).getAttribute("href"))!;
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route((url) => url.pathname === decodeURI(href), async (route) => {
    await held;
    await route.continue();
  });
  await links.nth(2).click();
  await expect(page.locator("article [data-loading]")).toHaveCount(1); // immediate: the bar on the clicked card
  await expect(page.getByRole("status").filter({ hasText: "Đang mở" })).toHaveCount(1);
  await expect(wait).toBeVisible(); // after the reveal delay
  release();
  await expect(facts).toBeVisible();
  await expect(wait).toHaveCount(0); // gone the moment the page is ready
});
