import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { api, login, staffLogin } from "./helpers";

test("anonymous visitor searches competitions and inspects provenance", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Cuộc thi cho sinh viên" })).toBeVisible();
  await page.getByLabel("Tìm cuộc thi").fill("cuộc thi khởi nghiệp online");
  await page.getByLabel("Tìm cuộc thi").press("Enter"); // Enter searches at once instead of waiting for the pause
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByText("Đã hiểu:")).toBeVisible();

  // The team-size fixtures have no public source documents and can rank first after a pin test.
  // Exercise the same search and disclosure on a catalog entry with real provenance.
  const first = page.locator('article h3 a:not([href^="/competitions/e2e-"])').first();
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

for (const width of [1440, 390]) {
  test(`team size filters distinguish unannounced rules at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const query = new URLSearchParams({ status: "all", q: "Cuộc thi kiểm thử" });
    const unknown = "e2e-thi-chua-ro-quy-mo";
    const solo = "e2e-thi-ca-nhan";
    const flexible = "e2e-thi-ca-nhan-hoac-doi";
    const team = "e2e-tim-dong-doi";
    const labels = ["Mọi quy mô", "Thi cá nhân", "Đội 2 người", "Đội 3 người", "Đội 4 người", "Đội 5 người", "Chưa công bố"];
    const selection = page.getByRole("combobox", { name: "Quy mô đội" });
    const openFilters = async () => {
      if (width === 390) await page.getByRole("button", { name: /^Bộ lọc/ }).click();
    };

    await page.goto(`/?${query}`);
    const link = page.locator(`article h3 a[href="/competitions/${unknown}"]`);
    await expect(link).toBeVisible();
    await openFilters();
    expect(await selection.locator("option").allTextContents()).toEqual(labels);

    for (const [value, expected] of [
      ["unknown", [unknown]], ["1", [solo, flexible]], ["2", [flexible, team]],
      ["3", [flexible, team]], ["4", [flexible, team]], ["5", [flexible]], ["", [unknown, solo, flexible, team]],
    ] as const) {
      await selection.selectOption(value);
      if (value) {
        query.set("team_size", value);
        await expect(page).toHaveURL(new RegExp(`team_size=${value}`));
      } else {
        query.delete("team_size");
        await expect(page).not.toHaveURL(/team_size=/);
      }
      const result = await api<{ items: { slug: string }[] }>(page.request, "GET", `/api/competitions?${query}`);
      expect(result.items.map((c) => c.slug).filter((slug) => [unknown, solo, flexible, team].includes(slug)).sort())
        .toEqual([...expected].sort());
      if (width === 390) {
        await page.getByRole("button", { name: /^Xem.*cuộc thi|^Xem kết quả/ }).click();
        if (value === "unknown") await expect(page.getByRole("button", { name: "Bỏ lọc: Chưa công bố" })).toBeVisible();
        expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(width);
      }
      await expect(link).toHaveCount(value === "unknown" || !value ? 1 : 0);
      if (value) await openFilters();
    }

    await link.click();
    await expect(page.getByRole("complementary", { name: "Thông tin chính" })).toContainText(/chưa rõ|chưa công bố/i);
  });
}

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

test("when the only open competition is pinned, Discover does not say nothing is open; with none open, it still does", async ({ page, playwright }, info) => {
  // A fixture competition (e2e/fixtures/competitions.py), open for registration.
  const slug = "e2e-tim-dong-doi";
  const title = "Cuộc thi kiểm thử tìm đồng đội";
  type Item = { id: string; slug: string };
  const admin = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
  await staffLogin(admin, "admin@example.com");
  // Every competition the default list holds (open, upcoming and undated), as a visitor's list has them.
  const open: Item[] = [];
  for (let p = 1; ; p++) {
    const r = await api<{ items: Item[]; total: number }>(page.request, "GET", `/api/competitions?page_size=50&page=${p}`);
    open.push(...r.items);
    if (r.items.length === 0 || open.length >= r.total) break;
  }
  const target = open.find((c) => c.slug === slug)!;
  expect(target, `${slug} is open`).toBeTruthy();
  // Public is "published" or "disputed": each goes back to what it was.
  const disputed = new Set(
    (await api<{ items: Item[] }>(admin, "GET", "/api/admin/competitions?state=disputed&limit=300")).items.map((c) => c.id),
  );
  const setState = (c: Item, state: string) => api(admin, "POST", `/api/admin/competitions/${c.id}/state`, { publication_state: state });
  const pin = (pinned: boolean) => api(admin, "POST", `/api/admin/competitions/${target.id}/pin`, { pinned });
  const hidden: Item[] = [];
  let pinned = false;
  const featured = page.locator('section[aria-labelledby="featured-title"]');
  const results = page.locator('section[aria-labelledby="results-title"]');
  try {
    // Only the pinned competition is still open: it shows in "Cuộc thi nổi bật" and the list below is empty.
    await pin(true);
    pinned = true;
    for (const c of open) {
      if (c.id === target.id) continue;
      await setState(c, "review");
      hidden.push(c);
    }
    await page.goto("/");
    await expect(featured.getByRole("link", { name: title, exact: true })).toBeVisible();
    await expect(results.getByRole("heading", { name: "0 cuộc thi khác" })).toBeVisible();
    await expect(page.getByText("Chưa có cuộc thi nào còn hạn đăng ký")).toHaveCount(0);
    await expect(results.getByText("Không còn cuộc thi nào khác còn hạn đăng ký")).toBeVisible();
    await expect(results.getByText("Các cuộc thi còn hạn đăng ký đều đang hiển thị ở trên.", { exact: false })).toBeVisible();
    await expect(results.getByRole("link", { name: "Xem cả cuộc thi đã kết thúc" })).toHaveAttribute("href", "/?status=all");

    // Unpinned, the same competition is simply the list.
    await pin(false);
    pinned = false;
    await page.goto("/");
    // Other competitions an admin pinned (they may be closed) keep their place there.
    await expect(featured.getByRole("link", { name: title, exact: true })).toHaveCount(0);
    await expect(results.getByRole("link", { name: title, exact: true })).toBeVisible();
    await expect(results.getByText(/Không còn cuộc thi nào khác|Chưa có cuộc thi nào còn hạn/)).toHaveCount(0);

    // Nothing open at all: the message is the one it always was.
    await setState(target, "review");
    hidden.push(target);
    await page.goto("/");
    await expect(results.getByText("Chưa có cuộc thi nào còn hạn đăng ký")).toBeVisible();
    await expect(results.getByRole("link", { name: "Xem cả cuộc thi đã kết thúc" })).toBeVisible();
    await expect(results.getByText("Không còn cuộc thi nào khác còn hạn đăng ký")).toHaveCount(0);
  } finally {
    if (pinned) await pin(false);
    for (const c of hidden) await setState(c, disputed.has(c.id) ? "disputed" : "published");
    await admin.dispose();
  }
  // Everything is back as it was.
  const after = await api<{ total: number }>(page.request, "GET", "/api/competitions?page_size=1");
  expect(after.total).toBe(open.length);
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
  // Opened once before, so this measures a running server and not the first render after it starts.
  await page.request.get((await links.nth(3).getAttribute("href"))!);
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
