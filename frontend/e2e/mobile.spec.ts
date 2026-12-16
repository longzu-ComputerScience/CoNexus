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
  // Phones show the skills as a list; the graph is a full-screen view opened on purpose.
  const skills = page.getByRole("region", { name: "Năng lực và bằng chứng" });
  await expect(skills.getByRole("button", { name: "Mở đồ thị" })).toBeVisible();
  await expect(skills.getByRole("button", { name: "Đồ thị", exact: true })).toHaveCount(0);
});

test("on a phone the skill graph opens full screen and shows the chosen skill's evidence in view", async ({ page }) => {
  await login(page, "minhanh@example.com");
  await page.goto("/me/skills");
  const open = page.getByRole("region", { name: "Năng lực và bằng chứng" }).getByRole("button", { name: "Mở đồ thị" });
  await open.click();
  const sheet = page.getByRole("dialog", { name: "Đồ thị năng lực" });
  await expect(sheet).toBeVisible();
  await sheet.locator(".react-flow__node-skill", { hasText: "Python" }).click();
  // The evidence opens in the sheet's own panel, on screen, without scrolling anything.
  await expect(sheet.getByRole("heading", { name: "Python", level: 3 })).toBeInViewport();
  await noHorizontalOverflow(page);
  await sheet.getByRole("button", { name: "Đóng" }).click();
  await expect(sheet).toBeHidden();
  await expect(open).toBeFocused();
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

// The assistant launcher can be moved: pressed, then dragged at once. Real touches through the browser's own input
// (the DevTools protocol), so the page sees touch and pointer events as from a finger, scrolling included.
type Box = { x: number; y: number; width: number; height: number };
async function finger(page: import("@playwright/test").Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x, y }] });
  /** Press the launcher (or `from`, elsewhere on the page), wait `hold` ms and move to `to`; then lift the finger, or have the gesture cancelled. */
  const drag = async (
    to: { x: number; y: number },
    { hold = 0, end = "touchEnd" as "touchEnd" | "touchCancel", from = null as { x: number; y: number } | null } = {},
  ) => {
    const b = (await page.locator("button.launcher").boundingBox())!;
    from ??= { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await send("touchStart", from.x, from.y);
    await page.waitForTimeout(hold);
    for (let i = 1; i <= 12; i++) {
      await send("touchMove", from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
      await page.waitForTimeout(16);
    }
    const carried = (await page.locator("button.launcher").boundingBox())!;
    await send(end, to.x, to.y);
    return carried;
  };
  /** A touch let go where it began, after `hold` ms. */
  const press = async (hold: number) => {
    const b = (await page.locator("button.launcher").boundingBox())!;
    await send("touchStart", b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(hold);
    await send("touchEnd");
  };
  return { drag, press };
}
const settled = async (page: import("@playwright/test").Page) => {
  const launcher = page.locator("button.launcher");
  let last: Box | null = null;
  await expect(async () => {
    const now = (await launcher.boundingBox())!;
    const same = last && Math.abs(now.x - last.x) < 0.5 && Math.abs(now.y - last.y) < 0.5;
    last = now;
    expect(same).toBe(true);
  }).toPass({ intervals: [100, 100, 100, 200, 400] });
  return last!;
};
/** The same place, give or take the 1 px the launcher lifts by under keyboard focus. */
const samePlace = (a: Box, b: Box) => {
  expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1.5);
};
/** Wholly on screen, 16 px in from its edge, below the header and above the bottom margin. */
async function onItsEdge(page: import("@playwright/test").Page, side: "left" | "right") {
  const b = await settled(page);
  const vp = page.viewportSize()!;
  if (side === "left") expect(Math.round(b.x)).toBe(16);
  else expect(Math.round(vp.width - b.x - b.width)).toBe(16);
  expect(b.y).toBeGreaterThanOrEqual(64 - 1.5);
  expect(b.y + b.height).toBeLessThanOrEqual(vp.height - 16 + 1.5);
  await expect(page.locator("button.launcher")).toHaveAttribute("data-side", side);
  return b;
}

test("on a phone the launcher is dragged right after the touch to either edge, stays there across reloads, pages and sizes, and still opens with a tap or the keyboard", async ({ page }) => {
  await page.goto("/competitions/startup-challenge-2027");
  const launcher = page.getByRole("button", { name: "Hỏi trợ lý CoNexus về Startup Challenge 2027" });
  const sheet = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  const { drag } = await finger(page);
  // At first: bottom right, as before.
  const start = await onItsEdge(page, "right");
  expect(Math.round(page.viewportSize()!.height - start.y - start.height)).toBe(16);
  // A quick tap opens the assistant.
  await launcher.tap();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Đóng" }).click();
  await expect(sheet).toBeHidden();
  await expect(launcher).toBeFocused();

  // Carried to the left the moment the finger moves: it follows the finger, then rests on the left edge at that height, and stays shut.
  const carried = await drag({ x: 70, y: 420 });
  expect(carried.x).toBeLessThan(start.x - 100);
  const left = await onItsEdge(page, "left");
  expect(Math.abs(left.y + left.height / 2 - 420)).toBeLessThanOrEqual(2);
  await expect(sheet).toBeHidden();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("conexus-launcher-place")))!)).toMatchObject({ side: "left" });

  // Back to the right, higher up; it is kept on reload and on another page.
  await drag({ x: 330, y: 250 });
  const right = await onItsEdge(page, "right");
  expect(Math.abs(right.y + right.height / 2 - 250)).toBeLessThanOrEqual(2);
  await expect(sheet).toBeHidden();
  await page.reload();
  samePlace(await onItsEdge(page, "right"), right);
  await page.goto("/");
  samePlace(await onItsEdge(page, "right"), right);

  // A shorter screen, a phone turned sideways and a window past 768 px keep the same edge and share of the height.
  const phone = page.viewportSize()!;
  for (const size of [{ width: phone.width, height: 560 }, { width: 740, height: 360 }, { width: 1024, height: 700 }]) {
    await page.setViewportSize(size);
    await onItsEdge(page, "right");
  }
  await page.setViewportSize(phone);
  samePlace(await onItsEdge(page, "right"), right);

  // The keyboard opens it where it is, and closing hands focus back to it there.
  await page.goto("/competitions/startup-challenge-2027");
  await launcher.focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(launcher).toBeFocused();
  samePlace(await onItsEdge(page, "right"), right);
  await page.keyboard.press("Space");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(launcher).toBeFocused();

  // A saved place that does not read as one leaves the default.
  await page.evaluate(() => localStorage.setItem("conexus-launcher-place", '{"side":"top","y":7}'));
  await page.reload();
  samePlace(await onItsEdge(page, "right"), start);
});

test("on a phone a touch that starts on the launcher moves it, not the page; a swipe elsewhere scrolls; a long press opens it; a cancelled drag puts it back; with reduced motion it rests at once", async ({ page }) => {
  await page.goto("/");
  const launcher = page.locator("button.launcher");
  const sheet = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  const { drag, press } = await finger(page);
  const start = await settled(page);
  const scrollY = () => page.evaluate(() => window.scrollY);
  const stillPage = async () => {
    // Wait for the page to stop gliding: a touch during a fling belongs to the scroll.
    let y = -1;
    await expect(async () => {
      const now = await scrollY();
      const still = now === y;
      y = now;
      expect(still).toBe(true);
    }).toPass({ intervals: [150, 150, 150, 300, 500] });
  };
  // A swipe that starts outside the button scrolls the page and leaves the launcher where it is.
  await page.evaluate(() => window.scrollTo(0, 600));
  const before = await scrollY();
  await drag({ x: 200, y: 400 }, { from: { x: 200, y: 650 } });
  await expect.poll(scrollY).toBeGreaterThan(before + 100);
  await stillPage();
  samePlace(await settled(page), start);
  // A swipe that starts on the button moves the button, and the page stays put.
  const at = await scrollY();
  await drag({ x: start.x + start.width / 2, y: start.y - 300 });
  const higher = await onItsEdge(page, "right");
  expect(higher.y).toBeLessThan(start.y - 250);
  expect(await scrollY()).toBe(at);
  await expect(sheet).toBeHidden();
  // A long press let go in place opens the assistant, once.
  await press(800);
  await expect(sheet).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await sheet.getByRole("button", { name: "Đóng" }).click();
  await expect(sheet).toBeHidden();
  // A drag the browser cancels halfway goes back to where it was, without opening the assistant.
  const carried = await drag({ x: 80, y: 600 }, { end: "touchCancel" });
  expect(carried.x).toBeLessThan(higher.x - 100);
  samePlace(await settled(page), higher);
  await expect(launcher).toHaveAttribute("data-side", "right");
  await expect(sheet).toBeHidden();
  // With reduced motion it is on its edge the moment the finger lifts.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await drag({ x: 90, y: 400 });
  const now = (await launcher.boundingBox())!;
  expect(Math.round(now.x)).toBe(16);
  await expect(sheet).toBeHidden();
});

test("on a phone a toast keeps clear of a launcher moved where toasts come up: both it and the toast's close button take their taps", async ({ page }) => {
  await login(page, "giabao@example.com");
  await page.goto("/");
  const { drag } = await finger(page);
  const vp = page.viewportSize()!;
  // Low on the left, where a toast comes up.
  await drag({ x: 70, y: vp.height - 110 });
  const placed = await onItsEdge(page, "left");
  await page.getByRole("button", { name: "Mở menu" }).click();
  await page.getByRole("button", { name: "Đăng xuất" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Đã đăng xuất." });
  await expect(toast).toBeVisible();
  const t = (await toast.boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(placed.y);
  const hits = await page.evaluate(() => {
    const at = (el: Element) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    };
    const launcher = document.querySelector("button.launcher")!;
    const close = document.querySelector('[aria-label="Đóng thông báo"]')!;
    return { launcher: at(launcher)?.closest("button") === launcher, close: at(close)?.closest("button") === close };
  });
  expect(hits).toEqual({ launcher: true, close: true });
  // The assistant still opens from there with the toast up.
  await page.locator("button.launcher").tap();
  await expect(page.getByRole("dialog", { name: "Trợ lý CoNexus" })).toBeVisible();
});

test("on a phone a long toast that takes a short one's place, their number the same, lifts the toasts above the launcher they now reach, and a short one lets them back down", async ({ page }) => {
  // Unwatching gives a short toast and watching a long one. From watched, presses give short, long, short: three
  // toasts that stand clear of the launcher; the fourth press adds a long one and drops the first, short, one: still
  // three, but taller; the fifth brings back short-long-short.
  await apiLogin(page.request, "giabao@example.com");
  const path = "/api/competitions/startup-challenge-2027/watch";
  const watched = () => api(page.request, "PUT", path, { notify_deadline: true, notify_changes: true });
  const unwatch = () => api(page.request, "DELETE", path).catch(() => undefined);
  await watched();
  try {
    await page.goto("/competitions/startup-challenge-2027");
    const watch = page.getByRole("button", { name: /theo dõi/i });
    const toasts = page.locator('div:has(> button[aria-label="Đóng thông báo"])');
    const flip = async (n: number) => {
      const was = await watch.getAttribute("aria-pressed");
      await watch.click();
      await expect(watch).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
      await expect(toasts).toHaveCount(Math.min(n, 3));
      await expect(toasts.last()).toHaveText(was === "true" ? "Đã bỏ theo dõi." : /Bạn sẽ nhận nhắc hạn/);
    };
    // Where the stack stands once the newest toast has finished coming in (it slides up 2 px as it appears).
    const stack = async () => {
      const read = async () => {
        const boxes = await Promise.all((await toasts.all()).map(async (t) => (await t.boundingBox())!));
        return { top: Math.min(...boxes.map((b) => b.y)), bottom: Math.max(...boxes.map((b) => b.y + b.height)) };
      };
      let last: { top: number; bottom: number } | null = null;
      await expect(async () => {
        const now = await read();
        const same = last && Math.abs(now.top - last.top) < 0.25 && Math.abs(now.bottom - last.bottom) < 0.25;
        last = now;
        expect(same).toBe(true);
      }).toPass({ intervals: [100, 100, 100, 200] });
      return last!;
    };
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    await expect(watch).toHaveAttribute("aria-pressed", "true");

    // First with the launcher where it starts, clear of the toasts: how tall each stack of three stands.
    for (let n = 1; n <= 3; n++) await flip(n);
    const shortLongShort = await stack();
    await flip(4);
    const longShortLong = await stack();
    near(longShortLong.bottom, shortLongShort.bottom);
    expect(shortLongShort.top - longShortLong.top).toBeGreaterThanOrEqual(12);

    // Then with the launcher on the left, its foot between those two tops: under the taller stack, not the shorter.
    await watched();
    await page.reload();
    await expect(watch).toHaveAttribute("aria-pressed", "true");
    const { drag } = await finger(page);
    await drag({ x: 70, y: (shortLongShort.top + longShortLong.top) / 2 - 24 });
    const placed = await onItsEdge(page, "left");
    expect(placed.y + placed.height).toBeGreaterThan(longShortLong.top + 2);
    expect(placed.y + placed.height).toBeLessThan(shortLongShort.top - 2);

    for (let n = 1; n <= 3; n++) await flip(n);
    // Short-long-short does not reach it: the toasts keep their own place.
    let now = await stack();
    near(now.top, shortLongShort.top);
    near(now.bottom, shortLongShort.bottom);
    // A long one in place of a short one, still three: they now reach it, and rise to just above it.
    await flip(4);
    now = await stack();
    near(now.bottom, placed.y - 8);
    const hits = await page.evaluate(() => {
      const at = (el: Element) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      };
      const launcher = document.querySelector("button.launcher")!;
      const closes = [...document.querySelectorAll('[aria-label="Đóng thông báo"]')];
      return { launcher: at(launcher)?.closest("button") === launcher, closes: closes.every((c) => at(c)?.closest("button") === c) };
    });
    expect(hits).toEqual({ launcher: true, closes: true });
    // Short-long-short again, still three: clear of it once more, they go back to their own place.
    await flip(5);
    now = await stack();
    near(now.top, shortLongShort.top);
    near(now.bottom, shortLongShort.bottom);
  } finally {
    await unwatch();
  }
});
