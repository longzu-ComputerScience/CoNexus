import { type APIRequestContext, type Browser, expect, type Page, test, type TestInfo } from "@playwright/test";

import { api, apiLogin, FIXTURE_PASSWORD, login } from "./helpers";

// Fixed competitions from e2e/fixtures/competitions.py (loaded by scripts/e2e.mjs): no fixture account starts in the
// pool of the first, and the three others differ only in team size.
const POOL = "e2e-tim-dong-doi";
const SOLO = "e2e-thi-ca-nhan";
const SOLO_OR_TEAM = "e2e-thi-ca-nhan-hoac-doi";
const UNKNOWN_SIZE = "e2e-thi-chua-ro-quy-mo";

const A = "phuonglinh@example.com";
const B = "ductri@example.com";
const H = { "X-Requested-With": "conexus" };

const AUDIENCE_MEMBERS = "Thành viên đã đăng nhập xem được hồ sơ của bạn sẽ thấy bạn trong danh sách.";
const AUDIENCE_HIDDEN = "Hồ sơ của bạn đang chỉ hiện với đồng đội và người đã kết nối, nên người khác chưa thấy bạn trong danh sách dù bạn đã tham gia.";
const JOIN = "Tham gia danh sách tìm đội";
const SELF_TEXT = "Bạn đã tham gia danh sách này.";
const CONFLICT = "e2e-thi-ca-nhan-mau-thuan";

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

/** The person's interest in the competition is removed, whatever it was (a test starts from "not in the list"). */
async function clearInterest(request: APIRequestContext, slug: string) {
  await request.delete(`/api/competitions/${slug}/interest`, { headers: H });
}

async function otherAccount(browser: Browser, info: TestInfo, email: string, phone: boolean): Promise<Page> {
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    locale: "vi-VN",
    ...(phone ? PHONE : { viewport: { width: 1280, height: 800 } }),
  });
  const page = await ctx.newPage();
  await apiLogin(page.request, email);
  return page;
}

/** My teams' "Cuộc thi bạn đang tìm đội", with every competition shown (it opens with the first three). */
async function allSeeking(page: Page) {
  const seeking = page.getByRole("region", { name: "Cuộc thi bạn đang tìm đội" });
  await expect(seeking).toBeVisible();
  const more = seeking.getByRole("button", { name: /^Xem thêm \d+ cuộc thi$/ });
  if (await more.isVisible()) await more.click();
  return seeking;
}

/** The PUT the dialog sends when "Lưu" is pressed, as the API received it. */
function nextInterestSave(page: Page, slug: string) {
  return page
    .waitForRequest((r) => r.method() === "PUT" && r.url().endsWith(`/api/competitions/${slug}/interest`))
    .then((r) => r.postDataJSON() as { status: string; visible_in_pool: boolean; note: string | null });
}

const topFind = (page: Page) => page.getByRole("link", { name: "Tìm đồng đội", exact: true }).first();
const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

for (const phone of [false, true]) {
  test.describe(phone ? "teammates on a 390 px phone" : "teammates on desktop", () => {
    if (phone) test.use(PHONE);

    test("a visitor's 'Tìm đồng đội' at the top opens the recruiting teams, from any tab", async ({ page, playwright }, info) => {
      // A recruiting team, created for this test by another account.
      const owner = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
      await apiLogin(owner, "giabao@example.com");
      const name = `Đội tuyển ${phone ? "mobile" : "desktop"} ${Date.now() % 100000}`;
      const team = await api<{ id: string }>(owner, "POST", "/api/teams", {
        competition_slug: POOL, name, max_members: 4, use_suggested_roles: false,
      });
      try {
        await page.goto(`/competitions/${POOL}`);
        // Another tab open first: the button still brings the recruiting teams.
        await tab(page, "Người đang tìm đội").click();
        await expect(tab(page, "Người đang tìm đội")).toHaveAttribute("aria-selected", "true");
        await topFind(page).click();
        await expect(tab(page, "Đội đang tuyển")).toHaveAttribute("aria-selected", "true");
        await expect(tab(page, "Đội đang tuyển")).toBeFocused();
        await expect(page).toHaveURL(new RegExp(`/competitions/${POOL}#teammates$`));
        const panel = page.getByRole("tabpanel", { name: /Đội đang tuyển/ });
        await expect(panel.getByRole("link", { name })).toBeVisible();
        await expect(panel.getByRole("link", { name })).toBeInViewport();
        if (phone) await page.screenshot({ path: info.outputPath("guest-recruiting-teams.png") });
      } finally {
        await api(owner, "POST", `/api/teams/${team.id}/leave`);
        await owner.dispose();
      }
    });

    test("joining the list shows the 'Bạn' row at once, and another member sees it come and go", async ({ page, browser }, info) => {
      await apiLogin(page.request, A);
      await clearInterest(page.request, POOL);
      const me = await api<{ user: { display_name: string } }>(page.request, "GET", "/api/auth/me");
      const other = await otherAccount(browser, info, B, phone);
      try {
        await page.goto(`/competitions/${POOL}`);
        await tab(page, "Người đang tìm đội").click();
        const people = page.getByRole("tabpanel", { name: /Người đang tìm đội/ });
        await expect(people.getByText("Tham gia danh sách tìm đội để các đội đang tuyển có thể thấy và mời bạn.")).toBeVisible();
        const self = people.locator("li[data-self]");
        await expect(self).toHaveCount(0);
        // No reload happens between saving and the row changing.
        await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1));

        const open = people.getByRole("button", { name: "Tìm đồng đội" });
        await open.click();
        const dialog = page.getByRole("dialog", { name: "Bạn muốn tham gia thế nào?" });
        const save = dialog.getByRole("button", { name: "Lưu" });
        const join = dialog.getByRole("radio", { name: new RegExp(JOIN) });
        const onlyInterested = dialog.getByRole("radio", { name: /Chỉ quan tâm/ });
        const notSeeking = dialog.getByRole("radio", { name: /Không còn tìm đội/ });
        // One way into the list, no separate "show me" box, and nothing chosen for someone who never saved.
        await expect(dialog.getByRole("radio")).toHaveCount(3);
        await expect(dialog.getByText("Đội đang tuyển có thể thấy và mời bạn", { exact: true })).toBeVisible();
        await expect(dialog.getByText(/Đang tìm đội|Sẵn sàng nhận lời mời/)).toHaveCount(0);
        await expect(dialog.getByRole("checkbox")).toHaveCount(0);
        await expect(dialog.getByText(/Hiển thị tôi trong danh sách/)).toHaveCount(0);
        await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
        await expect(save).toBeDisabled();
        // Roles and the note belong to joining the list.
        await expect(dialog.getByRole("combobox", { name: /Vai trò bạn muốn đảm nhận/ })).toHaveCount(0);
        await join.check();
        // Apart from the choice: who can see the profile (fixture profiles are visible to signed-in members).
        await expect(dialog.getByText(AUDIENCE_MEMBERS)).toBeVisible();
        await expect(dialog.getByRole("combobox", { name: /Vai trò bạn muốn đảm nhận/ })).toBeVisible();
        await dialog.getByRole("textbox", { name: /Lời nhắn ngắn/ }).fill("Mình làm frontend, rảnh buổi tối.");
        if (phone) await page.screenshot({ path: info.outputPath("dialog-join.png") });
        let sent = nextInterestSave(page, POOL);
        await save.click();
        expect(await sent).toMatchObject({ status: "seeking_team", visible_in_pool: true, note: "Mình làm frontend, rảnh buổi tối." });
        await expect(dialog).toBeHidden();
        await expect(page.getByText(`Đã tham gia danh sách tìm đội. ${AUDIENCE_MEMBERS}`)).toBeVisible();
        await expect(open).toBeFocused();
        await expect(self).toBeVisible();
        await expect(self.getByText(SELF_TEXT)).toBeVisible();
        await expect(self.getByText(AUDIENCE_MEMBERS)).toBeVisible();
        await expect(self.getByText("Bạn", { exact: true })).toBeVisible();
        await expect(self.getByText(me.user.display_name)).toBeVisible();
        await expect(self.getByRole("button", { name: "Kết nối" })).toHaveCount(0);
        await self.scrollIntoViewIfNeeded();
        if (phone) {
          await page.screenshot({ path: info.outputPath("self-row-after-save.png") });
          await page.emulateMedia({ colorScheme: "dark" });
          await page.screenshot({ path: info.outputPath("self-row-after-save-dark.png") });
          await page.emulateMedia({ colorScheme: "light" });
        }

        // B, a signed-in member who may see A's profile, finds A in the list.
        await other.goto(`/competitions/${POOL}`);
        await tab(other, "Người đang tìm đội").click();
        const othersList = other.getByRole("tabpanel", { name: /Người đang tìm đội/ });
        const row = othersList.getByRole("listitem").filter({ hasText: me.user.display_name });
        await expect(row).toBeVisible();
        await expect(row.getByRole("button", { name: "Kết nối" })).toBeVisible();

        // The dialog opens on what was saved. "Chỉ quan tâm" leaves the list, without a reload.
        await open.click();
        await expect(join).toBeChecked();
        await expect(dialog.getByRole("textbox", { name: /Lời nhắn ngắn/ })).toHaveValue("Mình làm frontend, rảnh buổi tối.");
        await onlyInterested.check();
        await expect(dialog.getByRole("combobox", { name: /Vai trò bạn muốn đảm nhận/ })).toHaveCount(0);
        sent = nextInterestSave(page, POOL);
        await save.click();
        expect(await sent).toMatchObject({ status: "interested", visible_in_pool: false });
        await expect(dialog).toBeHidden();
        await expect(page.getByText("Đã lưu. Bạn không hiển thị trong danh sách tìm đội.")).toBeVisible();
        await expect(self).toHaveCount(0);

        // Back in, then "Không còn tìm đội": the row goes at once and B no longer finds A.
        await open.click();
        await expect(onlyInterested).toBeChecked();
        await join.check();
        await save.click();
        await expect(dialog).toBeHidden();
        await expect(self).toBeVisible();
        await open.click();
        await notSeeking.check();
        sent = nextInterestSave(page, POOL);
        await save.click();
        expect(await sent).toMatchObject({ status: "not_seeking", visible_in_pool: false });
        await expect(dialog).toBeHidden();
        await expect(self).toHaveCount(0);
        expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
        await open.click();
        await expect(notSeeking).toBeChecked();
        await expect(join).not.toBeChecked();
        await page.keyboard.press("Escape");
        await expect(open).toBeFocused();

        await other.reload();
        await tab(other, "Người đang tìm đội").click();
        await expect(othersList.getByText(/Chưa có ai trong danh sách tìm đội|Kết nối/).first()).toBeVisible();
        await expect(othersList.getByText(me.user.display_name)).toHaveCount(0);
      } finally {
        await clearInterest(page.request, POOL);
        await other.context().close();
      }
    });
  });
}

test("a visitor who chooses 'Tìm đồng đội' in the people tab signs in and comes back to the dialog", async ({ page }) => {
  await apiLogin(page.request, A);
  await clearInterest(page.request, POOL);
  await page.context().clearCookies();
  await page.goto(`/competitions/${POOL}`);
  await tab(page, "Người đang tìm đội").click();
  const people = page.getByRole("tabpanel", { name: /Người đang tìm đội/ });
  await people.getByRole("link", { name: "Tìm đồng đội" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(A);
  await page.getByLabel("Mật khẩu").fill(FIXTURE_PASSWORD);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  // Back on the same competition, on the people tab, with the dialog the person was about to open.
  const dialog = page.getByRole("dialog", { name: "Bạn muốn tham gia thế nào?" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/competitions/${POOL}#teammates$`));
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // Opened by itself, so no button was pressed: closing it puts the keyboard on "Tìm đồng đội", not the page body.
  await expect(people.getByRole("button", { name: "Tìm đồng đội" })).toBeFocused();
  // (While the dialog is open the page behind it is hidden from assistive technology, tabs included.)
  await expect(tab(page, "Người đang tìm đội")).toHaveAttribute("aria-selected", "true");
  // Nothing was saved by coming back.
  const detail = await api<{ me: { interest: unknown } }>(page.request, "GET", `/api/competitions/${POOL}`);
  expect(detail.me.interest).toBeNull();
});

test.describe("team actions follow the competition's team size", () => {
  test("individual only: no team or teammate actions; registration and an existing entry stay", async ({ page }) => {
    await page.goto(`/competitions/${SOLO}`);
    await expect(page.getByRole("link", { name: /Đăng ký với ban tổ chức/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Tạo đội", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Tìm đồng đội", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Tìm đồng đội" })).toHaveCount(0);
    await expect(page.getByText(/Tạo đội với các vai trò này|Tìm đội đang tuyển/)).toHaveCount(0);

    // Signed in, with a one-person entry: the API keeps its rule, and the page links the entry.
    await apiLogin(page.request, "maikhanh@example.com");
    const tooBig = await page.request.post("/api/teams", { headers: H, data: { competition_slug: SOLO, name: "Đội ba người", max_members: 3, use_suggested_roles: false } });
    expect(tooBig.status()).toBe(422);
    const entry = await api<{ id: string }>(page.request, "POST", "/api/teams", {
      competition_slug: SOLO, name: "Bài dự thi của Mai Khanh", max_members: 1, use_suggested_roles: false,
    });
    try {
      await page.goto(`/competitions/${SOLO}`);
      await expect(page.getByRole("link", { name: /Đội của bạn: Bài dự thi của Mai Khanh/ })).toHaveAttribute("href", `/teams/${entry.id}`);
      await expect(page.getByRole("link", { name: /Đăng ký với ban tổ chức/ })).toBeVisible();
      await expect(page.getByRole("link", { name: "Tìm đồng đội", exact: true })).toHaveCount(0);
      await expect(page.getByText(/Tìm người bù chỗ thiếu|Soạn mô tả tuyển người/)).toHaveCount(0);
    } finally {
      await api(page.request, "POST", `/api/teams/${entry.id}/leave`);
    }
  });

  for (const slug of [SOLO_OR_TEAM, UNKNOWN_SIZE]) {
    test(`${slug === SOLO_OR_TEAM ? "one person or a team" : "size not stated"}: the team flow stays`, async ({ page }) => {
      await page.goto(`/competitions/${slug}`);
      await expect(page.getByRole("link", { name: /Đăng ký với ban tổ chức/ })).toBeVisible();
      await expect(page.getByRole("link", { name: "Tạo đội", exact: true })).toBeVisible();
      await expect(topFind(page)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Tìm đồng đội" })).toBeVisible();
      await expect(tab(page, "Đội đang tuyển")).toBeVisible();
      await expect(tab(page, "Người đang tìm đội")).toBeVisible();
    });
  }
});

test.describe("the teammate dialog on a phone", () => {
  test.use(PHONE);

  test("'Lưu' stays in view with long content, a short screen and the keyboard open; focus stays in and returns", async ({ page }) => {
    await login(page, A);
    await clearInterest(page.request, POOL);
    try {
      await page.goto(`/competitions/${POOL}`);
      await tab(page, "Người đang tìm đội").click();
      const open = page.getByRole("tabpanel", { name: /Người đang tìm đội/ }).getByRole("button", { name: "Tìm đồng đội" });
      await open.click();
      const dialog = page.getByRole("dialog", { name: "Bạn muốn tham gia thế nào?" });
      const save = dialog.getByRole("button", { name: "Lưu" });
      await dialog.getByRole("radio", { name: new RegExp(JOIN) }).check();
      // Long content: four roles and a long note.
      const roles = dialog.getByRole("combobox", { name: /Vai trò bạn muốn đảm nhận/ });
      await expect(roles.locator("option").nth(4)).toBeAttached();
      for (let i = 1; i <= 4; i++) await roles.selectOption({ index: 1 + (i - 1) });
      await expect(dialog.getByRole("button", { name: /^Bỏ vai trò/ })).toHaveCount(4);
      const note = dialog.getByRole("textbox", { name: /Lời nhắn ngắn/ });
      await note.fill("Mình muốn tham gia một đội làm sản phẩm thật. ".repeat(10).slice(0, 480));

      for (const height of [844, 600]) {
        await page.setViewportSize({ width: 390, height });
        await expect(save).toBeInViewport();
        await expect(dialog.getByRole("heading", { name: "Bạn muốn tham gia thế nào?" })).toBeInViewport();
      }
      // The content scrolls by itself; the actions do not move with it.
      const body = dialog.locator("[data-dialog-body]");
      expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      const before = await save.boundingBox();
      await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      expect((await save.boundingBox())?.y).toBe(before?.y);
      // An on-screen keyboard leaves about 400 px: the field being typed in and "Lưu" both stay reachable.
      await note.focus();
      await page.setViewportSize({ width: 390, height: 400 });
      await expect(save).toBeInViewport();
      await note.scrollIntoViewIfNeeded();
      await expect(note).toBeInViewport({ ratio: 0.3 });
      await expect(save).toBeInViewport();
      await page.setViewportSize({ width: 390, height: 844 });

      // Keyboard order runs through the dialog and stays inside it.
      const order: string[] = [];
      await dialog.getByRole("button", { name: "Đóng" }).focus();
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press("Tab");
        order.push(await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return `${el?.closest('[role="dialog"]') ? "in" : "out"}:${el?.getAttribute("aria-label") ?? el?.textContent?.trim().slice(0, 20) ?? ""}`;
        }));
      }
      expect(order.every((x) => x.startsWith("in:"))).toBe(true);
      expect(order.some((x) => x === "in:Lưu")).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(open).toBeFocused();
    } finally {
      await clearInterest(page.request, POOL);
    }
  });

  test("the competition actions keep readable labels and 44 px targets", async ({ page }, info) => {
    for (const slug of [POOL, SOLO]) {
      await page.goto(`/competitions/${slug}`);
      const register = page.getByRole("link", { name: /Đăng ký với ban tổ chức/ });
      await expect(register).toBeVisible();
      await register.locator("xpath=..").screenshot({ path: info.outputPath(`actions-${slug}.png`) });
      const bar = register.locator("xpath=..");
      const width = await bar.evaluate((el) => el.clientWidth);
      expect((await register.boundingBox())!.width).toBeGreaterThanOrEqual(width - 1);
      const actions = bar.locator(":scope > a, :scope > button");
      for (let i = 0; i < (await actions.count()); i++) {
        const el = actions.nth(i);
        const box = (await el.boundingBox())!;
        expect(box.height, await el.innerText()).toBeGreaterThanOrEqual(44);
        // The whole label is drawn: no clipped or hidden text.
        expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), await el.innerText()).toBe(true);
        expect((await el.innerText()).trim().length).toBeGreaterThan(0);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    }
  });
});

test("a profile only teammates may see: the option is on, the person is told others do not see them, and they do not", async ({ page, browser }, info) => {
  const a = "ngochan@example.com";
  await login(page, a);
  await clearInterest(page.request, POOL);
  await api(page.request, "PATCH", "/api/me/profile", { visibility: "hidden" });
  const me = await api<{ user: { display_name: string } }>(page.request, "GET", "/api/auth/me");
  const other = await otherAccount(browser, info, "quochuy@example.com", false);
  try {
    await page.goto(`/competitions/${POOL}`);
    await tab(page, "Người đang tìm đội").click();
    const people = page.getByRole("tabpanel", { name: /Người đang tìm đội/ });
    await people.getByRole("button", { name: "Tìm đồng đội" }).click();
    const dialog = page.getByRole("dialog", { name: "Bạn muốn tham gia thế nào?" });
    await dialog.getByRole("radio", { name: new RegExp(JOIN) }).check();
    await expect(dialog.getByText(AUDIENCE_HIDDEN)).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Quyền xem hồ sơ" })).toHaveAttribute("href", "/settings#privacy");
    await dialog.getByRole("button", { name: "Lưu" }).click();
    await expect(page.getByText(`Đã tham gia danh sách tìm đội. ${AUDIENCE_HIDDEN}`)).toBeVisible();
    const self = people.locator("li[data-self]");
    await expect(self.getByText(SELF_TEXT)).toBeVisible();
    await expect(self.getByText(AUDIENCE_HIDDEN)).toBeVisible();
    await expect(self.getByRole("link", { name: "Đổi quyền xem hồ sơ" })).toBeVisible();

    // Another signed-in member, not a teammate or connection, does not find them.
    await other.goto(`/competitions/${POOL}`);
    await tab(other, "Người đang tìm đội").click();
    const list = other.getByRole("tabpanel", { name: /Người đang tìm đội/ });
    await expect(list.getByText(/Chưa có ai trong danh sách tìm đội|Kết nối/).first()).toBeVisible();
    await expect(list.getByText(me.user.display_name)).toHaveCount(0);
    // The profile setting is what hid them: visible to members again, the same entry is found.
    await api(page.request, "PATCH", "/api/me/profile", { visibility: "members" });
    await other.reload();
    await tab(other, "Người đang tìm đội").click();
    await expect(list.getByText(me.user.display_name)).toBeVisible();
  } finally {
    await api(page.request, "PATCH", "/api/me/profile", { visibility: "members" });
    await clearInterest(page.request, POOL);
    await other.context().close();
  }
});

test("an e-mail not yet confirmed cannot choose to join the list; the other choices stay", async ({ page }) => {
  await login(page, A);
  await clearInterest(page.request, POOL);
  // The account as the page sees it, with an e-mail still to confirm (the API keeps its own check).
  await page.route("**/api/auth/me", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, user: { ...body.user, verification_required: true, email_verified: false } } });
  });
  try {
    await page.goto(`/competitions/${POOL}`);
    await tab(page, "Người đang tìm đội").click();
    await page.getByRole("tabpanel", { name: /Người đang tìm đội/ }).getByRole("button", { name: "Tìm đồng đội" }).click();
    const dialog = page.getByRole("dialog", { name: "Bạn muốn tham gia thế nào?" });
    const join = dialog.getByRole("radio", { name: new RegExp(JOIN) });
    await expect(join).toBeDisabled();
    await expect(join).toHaveAccessibleName(/Cần xác nhận email trước/);
    await expect(dialog.getByRole("radio", { name: /Chỉ quan tâm/ })).toBeEnabled();
    await dialog.getByRole("radio", { name: /Chỉ quan tâm/ }).check();
    const sent = nextInterestSave(page, POOL);
    await dialog.getByRole("button", { name: "Lưu" }).click();
    expect(await sent).toMatchObject({ status: "interested", visible_in_pool: false });
    await expect(dialog).toBeHidden();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await clearInterest(page.request, POOL);
  }
});

test("links to a competition's teammates follow what its page shows", async ({ page }) => {
  // Put the account in three lists so the cards and "Đang tìm đội" show these competitions.
  await login(page, A);
  const seek = { status: "seeking_team", visible_in_pool: true, desired_roles: [], note: null };
  for (const slug of [SOLO, CONFLICT, SOLO_OR_TEAM]) await api(page.request, "PUT", `/api/competitions/${slug}/interest`, seek);
  try {
    // Discover cards: the "người tìm đội" link only where the page has the section; the card still opens the page.
    await page.goto(`/?q=${encodeURIComponent("Cuộc thi kiểm thử")}&status=all`);
    const card = (title: string) => page.locator("article").filter({ has: page.getByRole("link", { name: title, exact: true }) });
    const team = card("Cuộc thi kiểm thử cho cá nhân hoặc đội");
    await expect(team.getByRole("link", { name: /người tìm đội/ })).toHaveAttribute("href", `/competitions/${SOLO_OR_TEAM}#teammates`);
    const solo = card("Cuộc thi kiểm thử dành cho cá nhân");
    await expect(solo).toBeVisible();
    await expect(solo.getByRole("link", { name: /đội đang tuyển|người tìm đội/ })).toHaveCount(0);
    // A card does not know the sources disagree: individual only on record, so no teammates link either.
    await expect(card("Cuộc thi kiểm thử nguồn ghi khác nhau về quy mô đội").getByRole("link", { name: /người tìm đội/ })).toHaveCount(0);
    await solo.getByRole("link", { name: "Cuộc thi kiểm thử dành cho cá nhân", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/competitions/${SOLO}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cuộc thi kiểm thử dành cho cá nhân");

    // My teams → "Cuộc thi bạn đang tìm đội": the page of an individual-only competition, the teammates of the others.
    // The account is in more lists than the section shows at first, so open them all.
    await page.goto("/me/teams");
    const seeking = await allSeeking(page);
    const sheet = page.getByRole("dialog");
    const go = sheet.getByRole("link", { name: "Xem cuộc thi" });
    await seeking.getByRole("button", { name: /Cuộc thi kiểm thử dành cho cá nhân/ }).click();
    await expect(sheet).toContainText("dành cho cá nhân.");
    await expect(go).toHaveAttribute("href", `/competitions/${SOLO}`);
    await page.keyboard.press("Escape");
    await seeking.getByRole("button", { name: /nguồn ghi khác nhau/ }).click();
    await expect(sheet).toContainText("Các nguồn ghi khác nhau về quy mô đội");
    await expect(go).toHaveAttribute("href", `/competitions/${CONFLICT}#teammates`);
    await go.click();
    // The page knows of the dispute: it says so and keeps the team flow.
    await expect(page.getByText(/Các nguồn ghi khác nhau về .*quy mô đội/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tìm đồng đội" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Tạo đội", exact: true })).toBeVisible();
    await page.goto("/me/teams");
    await (await allSeeking(page)).getByRole("button", { name: /Cuộc thi kiểm thử cho cá nhân hoặc đội/ }).click();
    await expect(go).toHaveAttribute("href", `/competitions/${SOLO_OR_TEAM}#teammates`);
    await go.click();
    await expect(tab(page, "Đội đang tuyển")).toHaveAttribute("aria-selected", "true");

    // An entry made alone stays reachable from My teams.
    const entry = await api<{ id: string }>(page.request, "POST", "/api/teams", { competition_slug: SOLO, name: "Bài dự thi cá nhân", max_members: 1, use_suggested_roles: false });
    try {
      await page.goto("/me/teams");
      await expect(page.getByRole("link", { name: /Bài dự thi cá nhân/ }).first()).toHaveAttribute("href", new RegExp(`/teams/${entry.id}`));
    } finally {
      await api(page.request, "POST", `/api/teams/${entry.id}/leave`);
    }
  } finally {
    for (const slug of [SOLO, CONFLICT, SOLO_OR_TEAM]) await clearInterest(page.request, slug);
  }
});

test("another dialog returns focus to the button that opened it", async ({ page }) => {
  await login(page, A);
  await page.goto(`/competitions/${POOL}`);
  const report = page.getByRole("button", { name: "Báo thông tin sai" });
  await report.click();
  const dialog = page.getByRole("dialog", { name: "Báo cáo" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Lý do" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(report).toBeFocused();
});
