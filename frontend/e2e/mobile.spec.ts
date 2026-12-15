import { expect, test } from "@playwright/test";

import { api, apiLogin, createTeam, disbandTeam, login } from "./helpers";

async function noHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("discovery works on a phone: menu, filters and results", async ({ page }) => {
  await page.goto("/");
  await noHorizontalOverflow(page);
  // Filters open in a bottom sheet; choosing one updates the results behind it and stays removable outside it.
  await page.getByRole("button", { name: "Bộ lọc" }).click();
  const sheet = page.getByRole("dialog", { name: "Bộ lọc" });
  await sheet.getByRole("button", { name: "Miễn phí" }).click();
  await expect(page).toHaveURL(/free=true/);
  await sheet.getByRole("button", { name: /^Xem \d+ cuộc thi$/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Bỏ lọc: Miễn phí" })).toBeVisible();
  await noHorizontalOverflow(page);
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

test("on a phone the assistant is a sheet over the page, and closes back to it", async ({ page }) => {
  await page.goto("/competitions/startup-challenge-2027");
  await page.getByRole("button", { name: "Hỏi trợ lý CoNexus về Startup Challenge 2027" }).click();
  const sheet = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  await expect(sheet.getByRole("button", { name: "Cuộc thi này yêu cầu những gì?" })).toBeVisible();
  const box = (await sheet.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(vp.width - 1);
  expect(box.y + box.height).toBeGreaterThanOrEqual(vp.height - 1);
  await noHorizontalOverflow(page);
  await sheet.getByRole("button", { name: "Đóng" }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/competitions\/startup-challenge-2027$/);
});

test("on a phone a toast and the end of the page leave the assistant launcher's taps alone", async ({ page }) => {
  await login(page, "giabao@example.com");
  await page.goto("/");
  await page.getByRole("button", { name: "Mở menu" }).click();
  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page.getByText("Đã đăng xuất.")).toBeVisible();
  // Points across the launcher (inside its rounded ends) all reach the launcher, not the toast or its close button.
  const reach = () =>
    page.evaluate(() => {
      const l = document.querySelector("button.launcher")!.getBoundingClientRect();
      const y = l.top + l.height / 2;
      const x = l.left + l.width / 2;
      return [[l.left + 24, y], [x, y], [l.right - 24, y], [x, l.top + 4], [x, l.bottom - 4]].every(([px, py]) =>
        document.elementFromPoint(px, py)?.closest("button.launcher"),
      );
    });
  expect(await reach()).toBe(true);
  // A real tap, with the toast still up, opens the assistant.
  await expect(page.getByText("Đã đăng xuất.")).toBeVisible();
  await page.getByRole("button", { name: "Hỏi trợ lý CoNexus" }).click();
  const sheet = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Đóng" }).click();
  await expect(sheet).toBeHidden();
  // At the end of the page no footer link sits under the launcher.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const covered = await page.evaluate(() => {
    const l = document.querySelector("button.launcher")!.getBoundingClientRect();
    return [...document.querySelectorAll("footer a")]
      .filter((a) => {
        const r = a.getBoundingClientRect();
        return !(r.bottom <= l.top || r.top >= l.bottom || r.right <= l.left || r.left >= l.right);
      })
      .map((a) => a.textContent);
  });
  expect(covered).toEqual([]);
});

test("on a phone My teams keeps each answer easy to reach: long names wrap, details open in place, links and buttons stay uncovered", async ({ page, playwright }, info) => {
  const inviter = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
  const invitee = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
  await apiLogin(inviter, "maikhanh@example.com");
  await apiLogin(invitee, "giabao@example.com");
  const name = `E2E Liên minh Thiết kế và Truyền thông Sinh viên Toàn quốc ${Date.now() % 100000}`;
  const team = await createTeam(inviter, name, [{ title: "Thiết kế giao diện", skill: "figma" }], [invitee]);
  try {
    const me = await api<{ user: { id: string } }>(invitee, "GET", "/api/auth/me");
    const message = "Chào bạn, đội mình cần một người lo giao diện và slide thuyết trình, mình rất mong bạn tham gia cùng đội trong mùa giải này nhé!";
    await api(inviter, "POST", `/api/teams/${team.id}/invitations`, { invites: [{ user_id: me.user.id, message }] });
    await login(page, "giabao@example.com");
    await page.goto("/me/teams");
    const row = page.getByRole("list", { name: /^Lời mời vào đội/ }).getByRole("listitem").filter({ hasText: name });
    const competition = (await api<{ title: string }>(inviter, "GET", `/api/competitions/${team.slug}`)).title;
    const details = row.getByRole("button", { name: "Xem chi tiết" });
    await expect(details).toBeVisible();
    // Folded: the sentence and when it was sent; the competition waits behind the button.
    await expect(row.locator("p").nth(1)).toHaveText(/^(vừa xong|\d+ phút trước)$/);
    await expect(row.getByText(competition, { exact: true })).toBeHidden();
    // A text button on the left under the text (its words line up with the sentence), no border, 40 px tall.
    const onTheLeft = async (b: typeof details) => {
      const [box, what] = [(await b.boundingBox())!, (await row.locator("p").first().boundingBox())!];
      expect(box.height).toBeGreaterThanOrEqual(40);
      expect(Math.abs(box.x + 8 - what.x)).toBeLessThanOrEqual(1);
      expect(await b.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
    };
    await onTheLeft(details);
    await details.tap();
    await expect(row.getByText(message)).toBeVisible();
    await expect(row.locator("[id$='-detail'] > p").first()).toHaveText(competition);
    const fold = row.getByRole("button", { name: "Thu gọn" });
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await onTheLeft(fold);
    // The keyboard folds and opens it again.
    await fold.focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: "Xem chi tiết" })).toHaveAttribute("aria-expanded", "false");
    await expect(row.getByText(message)).toBeHidden();
    await page.keyboard.press("Space");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    const accept = row.getByRole("button", { name: "Vào đội" });
    await expect(accept).toBeVisible();
    await noHorizontalOverflow(page);
    // The team's name (a link) can be reached with the launcher on screen, wherever the long name wraps.
    const teamLink = row.getByRole("link", { name, exact: true });
    await teamLink.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const linkHit = await teamLink.evaluate((el) =>
      [...el.getClientRects()].some((r) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("a") === el),
    );
    expect(linkHit).toBe(true);
    // Brought level with the launcher, the toggle (on the left, away from it) still takes a tap right there. The row sits
    // high on the page, so where scrolling cannot bring it down that far the screen is made shorter instead (as when the
    // browser's bars or the keyboard take room).
    const screen = page.viewportSize()!;
    const level = async (b: typeof fold) => {
      await page.setViewportSize(screen);
      await page.evaluate(() => window.scrollTo(0, 0));
      let launcher = (await page.locator("button.launcher").boundingBox())!;
      const box = (await b.boundingBox())!;
      const dy = box.y + box.height / 2 - (launcher.y + launcher.height / 2);
      if (dy >= 0) await page.evaluate((d) => window.scrollBy(0, d), dy);
      else await page.setViewportSize({ width: screen.width, height: Math.round(screen.height + dy) });
      launcher = (await page.locator("button.launcher").boundingBox())!;
      const at = (await b.boundingBox())!;
      expect(at.x + at.width).toBeLessThan(launcher.x);
      expect(Math.abs(at.y + at.height / 2 - (launcher.y + launcher.height / 2))).toBeLessThanOrEqual(2);
      expect(await b.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === el;
      })).toBe(true);
      await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    };
    await level(fold);
    await expect(row.getByRole("button", { name: "Xem chi tiết" })).toHaveAttribute("aria-expanded", "false");
    await level(row.getByRole("button", { name: "Xem chi tiết" }));
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await page.setViewportSize(screen);
    await noHorizontalOverflow(page);
    for (const b of [accept, row.getByRole("button", { name: "Từ chối" })]) {
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      // Brought to the bottom of the screen, where the assistant launcher sits, the button still takes its own taps.
      await b.evaluate((el) => el.scrollIntoView({ block: "end" }));
      await page.evaluate(() => window.scrollBy(0, 8));
      const hit = await b.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === el;
      });
      expect(hit).toBe(true);
    }
  } finally {
    await disbandTeam(inviter, team.id);
    await inviter.dispose();
    await invitee.dispose();
  }
});
