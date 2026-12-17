import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";
import { api, apiLogin } from "./helpers";

const map = (page: Page) => page.getByRole("region", { name: "Bản đồ kỹ năng" });
const python = (page: Page) => page.locator(".react-flow__node-skill", { hasText: "Python" });
const failure = (status: number) => ({ status, json: { error: { code: "test_error", message: "Lỗi thử nghiệm" } } });

async function openSkills(page: Page) {
  await apiLogin(page.request, "minhanh@example.com");
  await page.goto("/me/skills");
  await expect(page.getByRole("heading", { name: "Hồ sơ năng lực" })).toBeVisible();
}

async function newProfile(page: Page) {
  const suffix = crypto.randomUUID();
  await api(page.request, "POST", "/api/auth/register", {
    email: `skills-${suffix}@example.com`,
    password: "e2e-password-2026",
    display_name: `Hồ sơ kiểm thử ${suffix.slice(0, 8)}`,
  });
}

for (const [resource, current] of [
  ["skills", (p: Page) => p.getByRole("heading", { name: "Bạn tự đánh giá" })],
  ["graph", (p: Page) => python(p)],
  ["projects", (p: Page) => p.getByRole("region", { name: "Dự án", exact: true }).locator("ul")],
  ["profile", (p: Page) => p.getByText("Ngành kiểm thử tái tải", { exact: false })],
] as const) {
  for (const status of [0, 401, 403, 404, 503] as const) {
    test(`${resource} refresh with status ${status} handles cached data`, async ({ page }) => {
      let fail = false;
      await page.route(`**/api/me/${resource}`, async (route) => {
        if (fail) return status === 0 ? route.abort() : route.fulfill(failure(status));
        if (resource !== "profile") return route.continue();
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...await response.json(), major: "Ngành kiểm thử tái tải" } });
      });
      await openSkills(page);
      await expect(current(page)).toBeVisible();
      fail = true;
      const options = {
        predicate: (r: Request) => r.url().endsWith(`/api/me/${resource}`),
        timeout: 15_000,
      };
      const request = status === 0 ? page.waitForEvent("requestfailed", options) : page.waitForEvent("requestfinished", options);
      // The app revalidates on reconnect after the initial deduplication window.
      const timer = setInterval(() => void page.evaluate(() => window.dispatchEvent(new Event("online"))).catch(() => {}), 1000);
      try {
        await request;
      } finally {
        clearInterval(timer);
      }
      if (status === 0 || status === 503) {
        await expect(current(page)).toBeVisible();
        await expect(page.getByRole("button", { name: "Thử lại" })).toHaveCount(0);
      } else {
        const title = { 401: "Phiên đăng nhập đã hết hạn", 403: "Bạn không có quyền xem phần này", 404: "Không tìm thấy nội dung" }[status];
        await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
        await expect(current(page)).toBeHidden();
      }
    });
  }
}

test("a waiting overview is labelled and a failed suggestions read releases it", async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await apiLogin(page.request, "minhanh@example.com");
  await page.route("**/api/me/profile/suggestions", async (route) => {
    await hold;
    await route.fulfill(failure(403));
  });
  await page.goto("/me/skills");
  try {
    await expect(page.locator('[aria-busy="true"][aria-label="Đang tải hồ sơ năng lực"]')).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { name: "Hồ sơ năng lực" })).toBeVisible();
  await expect(page.getByText("Bạn không có quyền xem phần này")).toBeVisible();
});

test("a transient failure after a refusal cannot restore the revoked graph", async ({ page }) => {
  let status = 200;
  await page.route("**/api/me/graph", (route) => status === 200 ? route.continue() : route.fulfill(failure(status)));
  await openSkills(page);
  await expect(python(page)).toBeVisible();
  async function reconnect(nextStatus: number) {
    status = nextStatus;
    const completed = page.waitForEvent("requestfinished", {
      predicate: (request) => request.url().endsWith("/api/me/graph"),
      timeout: 15_000,
    });
    const timer = setInterval(() => void page.evaluate(() => window.dispatchEvent(new Event("online"))).catch(() => {}), 1000);
    try {
      await completed;
    } finally {
      clearInterval(timer);
    }
  }
  await reconnect(403);
  await expect(map(page).getByText("Bạn không có quyền xem phần này")).toBeVisible();
  await reconnect(503);
  await expect(map(page).getByText("Không tải được dữ liệu")).toBeVisible();
  await expect(python(page)).toBeHidden();
  await page.getByRole("link", { name: "Chỉnh sửa hồ sơ" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole("navigation", { name: "Điều hướng chính" }).getByRole("link", { name: "Hồ sơ năng lực" }).click();
  await expect(map(page).getByText("Không tải được dữ liệu")).toBeVisible();
  await expect(python(page)).toBeHidden();
  status = 200;
  await map(page).getByRole("button", { name: "Thử lại" }).click();
  await expect(python(page)).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`graph keyboard focus in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await openSkills(page);
    await map(page).getByRole("textbox", { name: "Tìm trong đồ thị" }).focus();
    for (let i = 0; i < 30 && !await python(page).evaluate((el) => el === document.activeElement); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(python(page)).toBeFocused();
    await expect(python(page)).toHaveCSS("outline-width", "2px");
    await page.keyboard.press("Space");
    const close = map(page).getByRole("button", { name: "Bỏ chọn" });
    await close.focus();
    await page.keyboard.press("Escape");
    await expect(close).toBeHidden();
    await expect(python(page)).toBeFocused();
  });
}

for (const [name, status] of [
  ["Hiển thị trên hồ sơ công khai", "confirmed"],
  ["Từ chối Python", "rejected"],
  ["Không hiển thị trên hồ sơ công khai", "hidden"],
] as const) {
  test(`closing completed review after ${status} focuses the map heading and writes once`, async ({ page }) => {
    await newProfile(page);
    await api(page.request, "POST", "/api/me/skills/extract", { source: "cv", text: "Tôi dùng Python trong một bài thực hành thử nghiệm." });
    const writes: string[] = [];
    await page.route("**/api/me/evidence/*", async (route) => {
      if (route.request().method() === "PATCH") writes.push(route.request().postDataJSON().status);
      await route.continue();
    });
    await page.goto("/me/skills");
    await page.getByRole("button", { name: /đang chờ bạn xác nhận/ }).click();
    const review = page.getByRole("dialog", { name: /kỹ năng chờ bạn xác nhận/i });
    await expect(review.getByRole("button", { name: /^Ẩn/ })).toHaveCount(0);
    await expect(python(page)).toHaveCount(0);
    await expect(page.locator("h2#nang-luc")).toHaveText("Vẽ bản đồ kỹ năng của bạn");
    if (status !== "rejected") await review.getByRole("button", { name: /^Đúng\s*, Python/ }).click();
    await page.getByRole("button", { name, exact: true }).evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
    await expect(page.getByRole("heading", { name: "Đã xác nhận hết" })).toBeVisible();
    expect(writes).toEqual([status]);
    await page.getByRole("button", { name: "Xong" }).click();
    await expect(page.locator("h2#nang-luc")).toBeFocused();
    await page.reload();
    await expect(page.getByRole("button", { name: /đang chờ bạn xác nhận/ })).toHaveCount(0);
    if (status === "rejected") await expect(python(page)).toHaveCount(0);
    else await expect(python(page)).toBeVisible();
    if (status === "hidden") {
      const { user } = await api<{ user: { handle: string } }>(page.request, "GET", "/api/auth/me");
      await api(page.request, "PATCH", "/api/me/profile", { visibility: "public" });
      const visitor = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin });
      try {
        const publicPath = `/api/users/${user.handle}/graph`;
        const hasPython = async () => (await api<{ nodes: { label: string }[] }>(visitor.request, "GET", publicPath))
          .nodes.some((node) => node.label === "Python");
        expect(await hasPython()).toBe(false);
        await python(page).click();
        await expect(page.getByText(/đang ẩn/)).toBeVisible();
        await page.getByRole("button", { name: "Hiện trên hồ sơ công khai", exact: true }).click();
        await expect(page.getByRole("button", { name: "Ẩn khỏi hồ sơ công khai", exact: true })).toBeVisible();
        expect(await hasPython()).toBe(true);
        await expect(page.getByRole("button", { name: /đang chờ bạn xác nhận/ })).toHaveCount(0);
      } finally {
        await visitor.close();
      }
    }
  });
}

for (const width of [1440, 390]) {
  test(`review visibility can be dismissed by keyboard or pointer at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await newProfile(page);
    await api(page.request, "POST", "/api/me/skills/extract", { source: "cv", text: "Tôi dùng Python trong một bài thực hành thử nghiệm." });
    const writes: Request[] = [];
    page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/api/me/evidence/")) writes.push(r); });
    await page.goto("/me/skills");
    await page.getByRole("button", { name: /đang chờ bạn xác nhận/ }).click();
    const review = page.getByRole("dialog", { name: /kỹ năng chờ bạn xác nhận/i });
    const trigger = review.getByRole("button", { name: /^Đúng\s*, Python/ });
    const menu = page.getByRole("dialog", { name: "Quyền hiển thị bằng chứng" });
    const heading = (await review.getByRole("heading", { level: 2 }).boundingBox())!;
    for (const dismiss of ["escape", "close", "outside"]) {
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(menu).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(menu.locator(":focus")).toHaveCount(1);
      if (dismiss === "escape") {
        const a11y = await new AxeBuilder({ page })
          .include('[role="dialog"][aria-label="Quyền hiển thị bằng chứng"]')
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        const serious = a11y.violations.filter(({ impact }) => impact === "serious" || impact === "critical");
        expect(serious.flatMap(({ id, nodes }) => nodes.map(({ target, failureSummary }) => ({ id, target, failureSummary })))).toEqual([]);
        await page.keyboard.press("Escape");
      } else if (dismiss === "close") {
        await menu.getByRole("button", { name: "Đóng" }).click();
      } else {
        await page.mouse.click(heading.x + 4, heading.y + 4);
      }
      await expect(menu).toBeHidden();
      await expect(review).toBeVisible();
      await expect(trigger).toBeFocused();
      expect(writes).toHaveLength(0);
      expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.reload();
    await expect(page.getByRole("button", { name: /đang chờ bạn xác nhận/ })).toBeVisible();
  });
}

test("a failed evidence decision leaves the suggestion pending and sends no retry", async ({ page }) => {
  await newProfile(page);
  await api(page.request, "POST", "/api/me/skills/extract", { source: "cv", text: "Tôi dùng Python trong một bài thực hành thử nghiệm." });
  let writes = 0;
  await page.route("**/api/me/evidence/*", async (route) => {
    writes++;
    await route.fulfill(failure(503));
  });
  await page.goto("/me/skills");
  await page.getByRole("button", { name: /đang chờ bạn xác nhận/ }).click();
  await page.getByRole("button", { name: /^Đúng\s*, Python/ }).click();
  await page.getByRole("button", { name: "Hiển thị trên hồ sơ công khai", exact: true }).click();
  await expect(page.getByText("Lỗi thử nghiệm", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /đang chờ bạn xác nhận/ })).toBeVisible();
  expect(writes).toBe(1);
});

test("bulk review applies a single visibility decision to the chosen source only", async ({ page }) => {
  await newProfile(page);
  await api(page.request, "POST", "/api/me/skills/extract", { source: "cv", text: "Tôi dùng Python và SQL trong một bài thực hành thử nghiệm." });
  await api(page.request, "POST", "/api/me/skills/extract", { source: "portfolio", text: "Tôi dùng Figma trong một bài thực hành thử nghiệm." });
  const { pending } = await api<{ pending: { evidence: { id: string; source_type: string } }[] }>(page.request, "GET", "/api/me/skills");
  const writes: { id: string; status: string }[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/api/me/evidence/")) writes.push({ id: r.url().split("/").at(-1)!, status: r.postDataJSON().status });
  });
  await page.goto("/me/skills");
  await page.getByRole("button", { name: /đang chờ bạn xác nhận/ }).click();
  await page.getByRole("button", { name: "Đúng cả 2" }).click();
  await page.getByRole("button", { name: "Không hiển thị trên hồ sơ công khai", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Đúng\s*, Figma/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Đúng\s*, Python/ })).toHaveCount(0);
  expect(writes.sort((a, b) => a.id.localeCompare(b.id))).toEqual(
    pending.filter(({ evidence }) => evidence.source_type === "cv").map(({ evidence }) => ({ id: evidence.id, status: "hidden" })).sort((a, b) => a.id.localeCompare(b.id)),
  );
});

test("self-reported skill removal confirms and restores focus", async ({ page }) => {
  await newProfile(page);
  const { items } = await api<{ items: { id: number }[] }>(page.request, "GET", "/api/skills?q=python");
  const id = items[0].id;
  await api(page.request, "POST", "/api/me/skills", { skill_id: id });
  let writes = 0;
  await page.route(`**/api/me/skills/${id}`, async (route) => {
    if (route.request().method() === "PATCH" && route.request().postDataJSON().rejected) writes++;
    await route.continue();
  });
  await page.goto("/me/skills");
  const remove = page.getByRole("button", { name: "Xóa Python", exact: true });
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "Xóa kỹ năng" });
  await expect(confirm.getByText(/Python/)).toBeVisible();
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(remove).toBeFocused();
  expect(writes).toBe(0);
  await remove.click();
  await confirm.getByRole("button", { name: "Xóa kỹ năng" }).click();
  await expect(remove).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Tìm kỹ năng" })).toBeFocused();
  expect(writes).toBe(1);
});

test("CV file validation blocks incorrect signatures and oversize files before upload", async ({ page }) => {
  await newProfile(page);
  let uploads = 0;
  await page.route("**/api/me/skills/extract-file", (route) => {
    uploads++;
    return route.fulfill({ json: { suggestions: 0 } });
  });
  await page.goto("/me/skills");
  await expect(map(page).getByRole("heading", { name: "Vẽ bản đồ kỹ năng của bạn" })).toBeVisible();
  await map(page).getByRole("button", { name: "Nhập CV" }).click();
  const dialog = page.getByRole("dialog", { name: "Nhập CV hoặc portfolio" });
  const file = dialog.locator('input[type="file"]');
  const alert = dialog.getByRole("alert");
  await file.setInputFiles({ name: "invalid.pdf", mimeType: "application/pdf", buffer: Buffer.from("text") });
  await expect(alert).toHaveText(/PDF/);
  expect(await file.getAttribute("aria-describedby")).toBe(await alert.getAttribute("id"));
  await file.setInputFiles({ name: "large.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(1_999_996)]) });
  await expect(alert).toHaveText(/2 MB/);
  expect(uploads).toBe(0);
  await file.setInputFiles({ name: "valid.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF") });
  await expect.poll(() => uploads).toBe(1);
  await expect(alert).toBeHidden();
});

test("reopening CV import while a file is in flight cannot send it again", async ({ page }) => {
  await newProfile(page);
  let uploads = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/me/skills/extract-file", async (route) => {
    uploads++;
    await pending;
    await route.fulfill({ json: { suggestions: 1 } });
  });
  try {
    await page.goto("/me/skills");
    const open = page.getByRole("button", { name: /CV hoặc portfolio/ });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Nhập CV hoặc portfolio" });
    const file = dialog.locator('input[type="file"]');
    const pdf = { name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF") };
    await file.setInputFiles(pdf);
    await expect.poll(() => uploads).toBe(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#cv-file")).toHaveCount(0);
    await open.click();
    await file.setInputFiles(pdf);
    release();
    await expect(file).not.toHaveAttribute("aria-disabled", "true");
    await expect(dialog).toBeVisible();
    expect(uploads).toBe(1);
  } finally {
    release();
  }
});

test("a failed canvas chunk in the mobile sheet leaves the list available and recovers on reload", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSkills(page);
  const open = (p: Page) => map(p).getByRole("button", { name: "Mở đồ thị" });
  const chunks = new Set<string>();
  page.on("request", (r) => {
    if (r.resourceType() === "script" && r.url().includes("/_next/static/chunks/")) chunks.add(r.url());
  });
  await open(page).click();
  await expect(python(page)).toBeVisible();
  expect(chunks.size).toBeGreaterThan(0);
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 390, height: 844 },
    storageState: await page.context().storageState(),
  });
  try {
    const broken = await context.newPage();
    await broken.goto("/me/skills");
    await broken.route((url) => chunks.has(url.href), (route) => route.abort());
    await open(broken).click();
    const sheet = broken.getByRole("dialog", { name: "Đồ thị năng lực" });
    await expect(sheet.getByText("Không mở được đồ thị")).toBeVisible();
    await broken.keyboard.press("Escape");
    await expect(open(broken)).toBeFocused();
    await expect(map(broken).getByRole("button", { name: /^Python/ })).toBeVisible();
    await open(broken).click();
    await broken.unrouteAll();
    await sheet.getByRole("button", { name: "Tải lại trang" }).click();
    await open(broken).click();
    await expect(python(broken)).toBeVisible();
  } finally {
    await context.close();
  }
});

test("rapid skill addition, skill updates, project saves and PDF drops write once each", async ({ page }) => {
  await newProfile(page);
  const writes: string[] = [];
  await page.route(/\/api\/me\/(skills(?:\/[^/?]+)?|projects)$/, async (route) => {
    if (route.request().method() !== "GET") {
      writes.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    }
    if (route.request().url().endsWith("/extract-file")) return route.fulfill({ json: { suggestions: 0 } });
    await route.continue();
  });
  await page.goto("/me/skills");
  await page.getByRole("combobox", { name: "Tìm kỹ năng" }).fill("Python");
  await page.getByRole("option", { name: /^Python/ }).first().evaluate((el) => {
    for (let i = 0; i < 2; i++) el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  });
  const hide = page.getByRole("button", { name: "Ẩn Python khỏi hồ sơ công khai" });
  await hide.evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await expect(page.getByRole("button", { name: "Hiện Python trên hồ sơ công khai" })).toBeVisible();
  await page.getByRole("region", { name: "Dự án", exact: true }).getByRole("button", { name: "Thêm dự án" }).click();
  const project = page.getByRole("dialog", { name: "Thêm dự án" });
  await project.getByLabel("Tên dự án").fill("Mùa thu bên hồ");
  await project.getByRole("button", { name: "Lưu", exact: true }).evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await expect(page.getByRole("region", { name: "Dự án", exact: true }).getByText("Mùa thu bên hồ", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: /CV hoặc portfolio/ }).click();
  await page.locator('label[for="cv-file"]').evaluate((el) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["%PDF-1.7\n%%EOF"], "sample.pdf", { type: "application/pdf" }));
    for (let i = 0; i < 2; i++) el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await expect(page.getByText(/Chưa nhận ra kỹ năng nào/)).toBeVisible();
  expect(writes).toEqual([
    "POST /api/me/skills",
    expect.stringMatching(/^PATCH \/api\/me\/skills\/\d+$/),
    "POST /api/me/projects",
    "POST /api/me/skills/extract-file",
  ]);
});

test("a canvas mount error is isolated and can be retried", async ({ page }) => {
  await page.addInitScript(() => {
    const observe = ResizeObserver.prototype.observe;
    let failed = false;
    ResizeObserver.prototype.observe = function (target, options) {
      if (!failed && target.className === "min-w-0" && target.closest('[aria-label="Bản đồ kỹ năng"]')) {
        failed = true;
        throw new Error("Simulated canvas mount failure");
      }
      observe.call(this, target, options);
    };
  });
  await openSkills(page);
  await expect(map(page).getByText("Không mở được đồ thị")).toBeVisible();
  await expect(page.getByRole("region", { name: "Dự án", exact: true })).toBeVisible();
  await map(page).getByRole("button", { name: "Thử lại" }).click();
  await expect(python(page)).toBeVisible();
});

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`skills evidence screenshot ${width} ${colorScheme}`, async ({ page }) => {
      const directory = process.env.CONEXUS_ARTIFACTS;
      const stage = process.env.CONEXUS_SCREENSHOT_STAGE;
      test.skip(!directory || !stage, "Screenshot output is enabled for before/after verification");
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await openSkills(page);
      await expect(page.getByRole("region", { name: "Dự án", exact: true }).locator("ul")).toBeVisible();
      if (width === 1440) await expect(python(page)).toBeVisible();
      else await expect(map(page).getByRole("button", { name: "Mở đồ thị" })).toBeVisible();
      await page.screenshot({ path: `${directory}/${stage}-${width}-${colorScheme}.png`, fullPage: true, animations: "disabled" });
    });
  }
}
