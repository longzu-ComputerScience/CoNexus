import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { api, apiLogin, createTeam, disbandTeam, login } from "./helpers";

type Me = { user: { id: string } };
type Competitions = { items: { slug: string; title: string; team_max: number | null }[] };

test("each row of My Teams opens one place: the team, or the competition's recruiting teams", async ({ page, context }) => {
  await apiLogin(page.request, "giabao@example.com");
  const name = `E2E hàng ${Date.now() % 100000}`;
  const team = await createTeam(page.request, name, [{ title: "Thuyết trình", skill: "thuyết trình" }]);
  const list = await api<Competitions>(page.request, "GET", "/api/competitions?page_size=50");
  const other = list.items.find((c) => c.slug !== team.slug && c.team_max !== 1)!;
  await api(page.request, "PUT", `/api/competitions/${other.slug}/interest`, { status: "seeking_team", visible_in_pool: true });
  try {
    await login(page, "giabao@example.com");
    await page.goto("/me/teams");
    const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
    await test.step("a click anywhere in the row opens the team", async () => {
      // The row's link covers the whole row, so a real click on the deadline text lands on that link.
      const box = (await row.getByText("Hạn", { exact: false }).first().boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page).toHaveURL(new RegExp(`/teams/${team.id}$`));
      await page.goBack();
    });
    await test.step("Ctrl-click opens the team in a new tab", async () => {
      const [tab] = await Promise.all([
        context.waitForEvent("page", { timeout: 10_000 }),
        row.getByRole("link", { name, exact: true }).click({ modifiers: ["ControlOrMeta"] }),
      ]);
      await expect(tab).toHaveURL(new RegExp(`/teams/${team.id}$`));
      await tab.close();
      await expect(page).toHaveURL(/\/me\/teams$/);
    });
    await test.step("the keyboard reaches the row and Enter opens it", async () => {
      await row.getByRole("link", { name, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/teams/${team.id}$`));
    });

    // A competition being searched: the row lands on its recruiting teams, even if another tab was chosen there.
    await page.goto(`/competitions/${other.slug}`);
    await page.getByRole("tab", { name: /Người đang tìm đội/ }).click();
    await page.goto("/me/teams");
    // The section opens with three competitions; this account is in more lists than that, so show them all.
    await expect(page.getByRole("region", { name: "Cuộc thi bạn đang tìm đội" })).toBeVisible();
    const more = page.getByRole("button", { name: /^Xem thêm \d+ cuộc thi$/ });
    if (await more.isVisible()) await more.click();
    const seeking = page.getByRole("region", { name: "Cuộc thi bạn đang tìm đội" }).getByRole("button").filter({ hasText: other.title });
    // The teams show beside the list, which stays in view with the chosen competition marked.
    const beside = page.getByRole("region", { name: `Đội đang tuyển cho ${other.title}` });
    await seeking.click({ position: { x: 20, y: 50 } });
    await expect(seeking).toHaveAttribute("aria-pressed", "true");
    await expect(beside).toContainText(other.title);
    await expect(page).toHaveURL(/\/me\/teams$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await beside.getByRole("link", { name: "Xem cuộc thi" }).click();
    await expect(page).toHaveURL(new RegExp(`/competitions/${other.slug}#teammates$`));
    await expect(page.getByRole("tab", { name: /Đội đang tuyển/ })).toHaveAttribute("aria-selected", "true");
    // A #teammates link on the same page also brings that tab back.
    await page.getByRole("tab", { name: /Người đang tìm đội/ }).click();
    await page.evaluate(() => {
      const a = Object.assign(document.createElement("a"), { href: "#teammates", textContent: "đội đang tuyển" });
      a.id = "probe";
      document.querySelector("main")!.prepend(a);
    });
    await page.locator("#probe").click();
    await expect(page.getByRole("tab", { name: /Đội đang tuyển/ })).toHaveAttribute("aria-selected", "true");
  } finally {
    await api(page.request, "PUT", `/api/competitions/${other.slug}/interest`, { status: "interested", visible_in_pool: false });
    await disbandTeam(page.request, team.id);
  }
});

test("the owner manages a member from a compact menu that never squeezes the member's details", async ({ browser }) => {
  const ownerCtx = await browser.newContext();
  const mateCtx = await browser.newContext();
  await apiLogin(ownerCtx.request, "ngochan@example.com");
  await apiLogin(mateCtx.request, "thaovy@example.com");
  const team = await createTeam(
    ownerCtx.request,
    `E2E thành viên ${Date.now() % 100000}`,
    [{ title: "Thuyết trình và gọi vốn cho nhà đầu tư", skill: "thuyết trình" }, { title: "Lập trình", skill: "python" }],
    [mateCtx.request],
  );
  const mine = await api<{ teams: { id: string; competition: { slug: string } }[] }>(mateCtx.request, "GET", "/api/me/teams");
  for (const t of mine.teams.filter((x) => x.competition.slug === team.slug)) await api(mateCtx.request, "POST", `/api/teams/${t.id}/leave`);
  await api(mateCtx.request, "PUT", `/api/competitions/${team.slug}/interest`, { status: "seeking_team", visible_in_pool: true });
  const contact = "thaovy.nguyen.lien.he.cong.viec@example.com · Zalo 0901 234 567";
  await api(mateCtx.request, "PATCH", "/api/me/profile", { contact_info: contact });
  const mateId = (await api<Me>(mateCtx.request, "GET", "/api/auth/me")).user.id;
  const inv = await api<{ results: { application_id?: string }[] }>(ownerCtx.request, "POST", `/api/teams/${team.id}/invitations`, { invites: [{ user_id: mateId }] });
  await api(mateCtx.request, "POST", `/api/applications/${inv.results[0].application_id}/accept`);

  const page = await ownerCtx.newPage();
  try {
    await login(page, "ngochan@example.com");
    await page.goto(`/teams/${team.id}`);
    const members = page.locator("aside").getByRole("listitem");
    const mate = members.filter({ hasText: contact });
    await expect(mate).toBeVisible();
    // The details keep most of the sidebar: the old select took it and left a few characters per line.
    const details = mate.locator("div.min-w-0").first();
    expect((await details.boundingBox())!.width).toBeGreaterThan(200);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    const trigger = mate.getByRole("button", { name: /^Thao tác với/ });
    await trigger.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio", { name: /Chưa phân vai trò/ })).toHaveAttribute("aria-checked", "true");
    expect((await new AxeBuilder({ page }).include('[role="menu"]').analyze()).violations.map((v) => v.id)).toEqual([]);
    await menu.getByRole("menuitemradio", { name: /Lập trình/ }).click();
    await expect(mate.getByText("Lập trình", { exact: true })).toBeVisible();

    // Removing someone is asked first; cancelling changes nothing.
    await trigger.click();
    await page.getByRole("menuitem", { name: "Mời rời đội…" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("sẽ không còn xem được trò chuyện");
    await dialog.getByRole("button", { name: "Hủy" }).click();
    await expect(dialog).toBeHidden();
    await expect(mate).toBeVisible();
    await trigger.click();
    await page.getByRole("menuitem", { name: "Mời rời đội…" }).click();
    await dialog.getByRole("button", { name: "Mời rời đội" }).click();
    await expect(dialog).toBeHidden();
    await expect(members.filter({ hasText: contact })).toHaveCount(0);

    // Alone in the team, leaving says it will disband the team.
    await page.getByRole("button", { name: "Rời đội" }).click();
    await expect(page.getByRole("dialog")).toContainText("giải tán đội");
    await page.getByRole("dialog").getByRole("button", { name: "Hủy" }).click();
  } finally {
    await disbandTeam(ownerCtx.request, team.id);
    await ownerCtx.close();
    await mateCtx.close();
  }
});

/** A new account with nothing yet (no team, no list, no request); e-mail confirmation is off in the e2e stack. */
async function freshAccount(playwright: import("@playwright/test").PlaywrightWorkerArgs["playwright"], baseURL: string, name: string) {
  const request = await playwright.request.newContext({ baseURL });
  const email = `e2e-moi-${Date.now()}-${Math.floor(Math.random() * 1000)}@example.com`;
  await api(request, "POST", "/api/auth/register", { email, password: "e2e-password-2026", display_name: name });
  return { request, email, password: "e2e-password-2026" };
}

test("someone whose only news is a request they sent sees it waiting, can withdraw it, and then sees the empty page", async ({ page, playwright }, info) => {
  const baseURL = info.project.use.baseURL!;
  const me = await freshAccount(playwright, baseURL, "Sinh viên chờ duyệt");
  const owner = await playwright.request.newContext({ baseURL });
  await apiLogin(owner, "ngochan@example.com");
  const name = `E2E chờ duyệt ${Date.now() % 100000}`;
  const team = await createTeam(owner, name, [{ title: "Thuyết trình", skill: "thuyết trình" }], [me.request]);
  try {
    await api(me.request, "POST", `/api/teams/${team.id}/join-requests`, {});
    await login(page, me.email, me.password);
    await page.goto("/me/teams");
    const waiting = page.getByRole("region", { name: "Đang chờ đội duyệt" });
    await expect(waiting).toBeVisible();
    await expect(page.getByText("Bạn chưa tham gia đội nào")).toHaveCount(0);
    const row = waiting.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
    await expect(row).toContainText("gửi ");

    await row.getByRole("button", { name: "Rút yêu cầu" }).click();
    await expect(page.getByText(`Đã rút yêu cầu vào đội ${name}.`)).toBeVisible();
    // Nothing else is left, so the page says so and points to the next step.
    await expect(waiting).toHaveCount(0);
    await expect(page.getByText("Bạn chưa tham gia đội nào")).toBeVisible();
    await expect(page.getByRole("link", { name: "Tìm cuộc thi" })).toBeVisible();
    // The team no longer has it to review; the person's own list keeps it as withdrawn.
    const forOwner = await api<{ to_review: { team: { id: string } }[] }>(owner, "GET", "/api/me/applications");
    expect(forOwner.to_review.filter((a) => a.team.id === team.id)).toEqual([]);
    await page.getByRole("link", { name: "Lời mời và kết nối" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lời mời và kết nối");
    await page.getByRole("tab", { name: /Yêu cầu của tôi/ }).click();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText("Đã thu hồi");
  } finally {
    await disbandTeam(owner, team.id);
    await owner.dispose();
    await me.request.dispose();
  }
});

test("an owner sees the two latest of each kind of answer, folded, opens one in place, and reaches the rest on the right tab", async ({ page, playwright }, info) => {
  const baseURL = info.project.use.baseURL!;
  const owner = await playwright.request.newContext({ baseURL });
  await apiLogin(owner, "quochuy@example.com");
  const ownerId = (await api<Me>(owner, "GET", "/api/auth/me")).user.id;
  const stamp = Date.now() % 100000;
  // Three people ask to join the owner's team...
  const askers = [];
  for (const n of [1, 2, 3]) askers.push(await freshAccount(playwright, baseURL, `Người Xin Vào ${n} ${stamp}`));
  const mine = await createTeam(owner, `E2E đội mình ${stamp}`, [{ title: "Thuyết trình", skill: "thuyết trình" }], askers.map((a) => a.request));
  // ...and three other teams invite the owner (in competitions where the owner has no team).
  const inviters: { request: import("@playwright/test").APIRequestContext; team: { id: string; slug: string } }[] = [];
  try {
    for (const [n, a] of askers.entries()) {
      await api(a.request, "POST", `/api/teams/${mine.id}/join-requests`, { message: `Lời nhắn ${n + 1}: mình làm được phần thuyết trình và kịch bản.` });
    }
    for (const [n, email] of ["maikhanh@example.com", "thaovy@example.com", "ductri@example.com"].entries()) {
      const r = await playwright.request.newContext({ baseURL });
      await apiLogin(r, email);
      const team = await createTeam(r, `E2E đội mời ${n + 1} ${stamp}`, [{ title: "Lập trình", skill: "python" }], [owner], [mine.slug]);
      inviters.push({ request: r, team });
      await api(r, "POST", `/api/teams/${team.id}/invitations`, { invites: [{ user_id: ownerId, message: `Lời mời ${n + 1}: đội cần bạn lo phần phần cứng.` }] });
    }

    await login(page, "quochuy@example.com");
    await page.goto("/me/teams");
    const todo = page.getByRole("region", { name: "Cần bạn trả lời" });
    const invites = todo.getByRole("list", { name: /^Lời mời vào đội/ });
    const requests = todo.getByRole("list", { name: /^Xin vào đội của bạn/ });
    // The heading counts every pending one; the list shows the latest two.
    await expect(todo.getByRole("heading", { name: /^Lời mời vào đội \(3\)$/ })).toBeVisible();
    await expect(todo.getByRole("heading", { name: /^Xin vào đội của bạn \(3\)$/ })).toBeVisible();
    await expect(invites.getByRole("listitem")).toHaveCount(2);
    await expect(requests.getByRole("listitem")).toHaveCount(2);
    await expect(invites).toContainText(`E2E đội mời 3 ${stamp}`);
    await expect(invites).toContainText(`E2E đội mời 2 ${stamp}`);
    await expect(invites).not.toContainText(`E2E đội mời 1 ${stamp}`);
    await expect(requests).toContainText(`Người Xin Vào 3 ${stamp}`);
    await expect(requests).not.toContainText(`Người Xin Vào 1 ${stamp}`);

    // Folded: who and which team, and when; the competition, the message and the answers wait inside the dialog.
    const inviteCompetition = (await api<{ title: string }>(owner, "GET", `/api/competitions/${inviters[2].team.slug}`)).title;
    const invite = invites.getByRole("listitem").filter({ hasText: `E2E đội mời 3 ${stamp}` });
    await expect(invite).toContainText("mời bạn vào đội");
    // The second line is only when it was sent, with no word before it.
    await expect(invite.locator("time")).toHaveText(/^(vừa xong|\d+ phút trước)$/);
    await expect(invite.getByText(inviteCompetition, { exact: true })).toBeHidden();
    await expect(invite.getByText("Lời mời 3:")).toBeHidden();
    await expect(invite.getByRole("button", { name: "Vào đội", exact: true })).toBeHidden();
    const more = invite.getByRole("button");
    const panel = page.getByRole("dialog");
    await expect(more).toHaveAttribute("aria-haspopup", "dialog");
    await expect(more).toHaveAttribute("aria-expanded", "false");
    const before = (await invite.boundingBox())!;
    expect((await more.boundingBox())!.width).toBeGreaterThanOrEqual(before.width - 2);
    await more.press("Enter");
    await expect(panel.getByText(inviteCompetition, { exact: true })).toBeVisible();
    await expect(panel.getByText("Lời mời 3: đội cần bạn lo phần phần cứng.")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Vào đội" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Từ chối" })).toBeVisible();
    await expect(panel.getByRole("link", { name: "Xem đội" })).toHaveAttribute("href", `/teams/${inviters[2].team.id}`);
    await expect(page).toHaveURL(/\/me\/teams$/);
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    expect((await invite.boundingBox())!.height).toBe(before.height);
    await expect(panel).toBeHidden();

    // "Xem tất cả" opens the tab that holds the rest, and a reload keeps it.
    await todo.getByRole("link", { name: "Xem tất cả 3 lời mời" }).click();
    await expect(page).toHaveURL(/\/me\/invitations\?tab=invites$/);
    await expect(page.getByRole("tab", { name: /Lời mời vào đội/ })).toHaveAttribute("aria-selected", "true");
    await page.goto("/me/teams");
    await todo.getByRole("link", { name: "Xem tất cả 3 yêu cầu" }).click();
    await expect(page).toHaveURL(/\/me\/invitations\?tab=review$/);
    const reviewTab = page.getByRole("tab", { name: /Cần tôi duyệt/ });
    await expect(reviewTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toContainText(`Người Xin Vào 1 ${stamp}`);
    await page.reload();
    await expect(reviewTab).toHaveAttribute("aria-selected", "true");
    // Choosing another tab is kept in the address too.
    await page.getByRole("tab", { name: /Kết nối/ }).click();
    await expect(page).toHaveURL(/tab=connections/);
    await page.reload();
    await expect(page.getByRole("tab", { name: /Kết nối/ })).toHaveAttribute("aria-selected", "true");
    // The plain link at the top still opens the page as it always did.
    await page.goto("/me/teams");
    await page.getByRole("link", { name: "Lời mời và kết nối" }).click();
    await expect(page).toHaveURL(/\/me\/invitations$/);
    await expect(page.getByRole("tab", { name: /Lời mời vào đội/ })).toHaveAttribute("aria-selected", "true");

    // An answer given from an opened row goes through and the group updates.
    await page.goto("/me/teams");
    const request = requests.getByRole("listitem").filter({ hasText: `Người Xin Vào 3 ${stamp}` });
    await expect(request).toContainText(`xin vào E2E đội mình ${stamp}`);
    const myCompetition = (await api<{ title: string }>(owner, "GET", `/api/competitions/${mine.slug}`)).title;
    await expect(request.getByText(myCompetition, { exact: true })).toBeHidden();
    await request.getByRole("button").click();
    await expect(panel.getByText(myCompetition, { exact: true })).toHaveText(myCompetition);
    await expect(panel.getByText("Lời nhắn 3: mình làm được phần thuyết trình và kịch bản.")).toBeVisible();
    await expect(panel.getByText("Thuyết trình", { exact: true })).toHaveCount(0); // no role asked for
    await expect(panel.getByRole("link", { name: "Xem hồ sơ" })).toBeVisible();
    await panel.getByRole("button", { name: "Nhận vào đội" }).click();
    await expect(panel).toBeHidden();
    await expect(page.locator("#teams-heading")).toBeFocused();
    await expect(page.getByText(`Người Xin Vào 3 ${stamp} đã vào đội.`)).toBeVisible();
    await expect(todo.getByRole("heading", { name: /^Xin vào đội của bạn \(2\)$/ })).toBeVisible();
    await expect(requests.getByRole("listitem")).toHaveCount(2);
    await expect(todo.getByRole("link", { name: /Xem tất cả \d+ yêu cầu/ })).toHaveCount(0);
    await more.click();
    await panel.getByRole("button", { name: "Từ chối" }).click();
    await expect(panel).toBeHidden();
    await expect(invite).toHaveCount(0);
    await expect(todo.getByRole("heading", { name: /^Lời mời vào đội \(2\)$/ })).toBeVisible();
    // The team row says in words who the person is in it.
    await expect(page.getByRole("region", { name: "Đội đang tham gia" }).getByRole("listitem").filter({ hasText: `E2E đội mình ${stamp}` })).toContainText("Trưởng nhóm");
  } finally {
    for (const i of inviters) {
      await disbandTeam(i.request, i.team.id);
      await i.request.dispose();
    }
    await disbandTeam(owner, mine.id);
    for (const r of [owner, ...askers.map((a) => a.request)]) await r.dispose();
  }
});

test("recruiting loads on demand and handles private, solo, closed, failed and empty states", async ({ page }) => {
  await apiLogin(page.request, "minhanh@example.com");
  const sample = (await api<{ items: object[] }>(page.request, "GET", "/api/me/interests")).items[0];
  const items = ["Đăng ký nhóm", "Cá nhân", "Hết hạn"].map((title, i) => ({
    ...sample, id: String(i), title, slug: `test-${i}`, team_max: i === 1 ? 1 : 4, status: i === 2 ? "closed" : "open",
    interest: { status: "seeking_team", visible_in_pool: false },
  }));
  await page.route("**/api/me/interests", (route) => route.fulfill({ json: { items } }));
  await page.route("**/api/competitions/test-1?compact=true", (route) => route.fulfill({ json: { conflicts: [] } }));
  const reads: string[] = [];
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/competitions/test-*/teams", async (route) => {
    reads.push(new URL(route.request().url()).pathname);
    if (reads.length === 1) {
      await waiting;
      return route.fulfill({ status: 503, json: {} });
    }
    return route.fulfill({ json: { teams: [] } });
  });
  await page.goto("/me/teams");
  // Wide screen: the first competition's teams are read and shown beside the list; choosing another swaps them.
  const region = page.getByRole("region", { name: "Cuộc thi bạn đang tìm đội" });
  const beside = region.getByRole("region", { name: /^Đội đang tuyển cho/ });
  await expect(beside).toContainText("đang ẩn");
  await expect(region).not.toContainText("có thể thấy");
  await expect(beside.locator(".skeleton").first()).toBeVisible();
  release();
  await beside.getByRole("button", { name: "Thử lại" }).click();
  await expect(beside).toContainText("Chưa có đội nào đang tuyển");
  for (const [title, text] of [["Cá nhân", "dành cho cá nhân"], ["Hết hạn", "đã hết hạn"]]) {
    const button = region.getByRole("button").filter({ hasText: title });
    await button.click();
    await expect(beside).toContainText(text);
    await expect(button).toBeFocused();
  }
  // Nothing is read for a competition that is over or entered alone.
  expect(reads).toEqual(["/api/competitions/test-0/teams", "/api/competitions/test-0/teams"]);

  // Narrow screen: nothing is read until a competition is opened, in a dialog that gives focus back.
  reads.length = 1; // past the failing first answer
  await page.setViewportSize({ width: 800, height: 800 });
  await page.reload();
  await expect(region).toBeVisible();
  await expect(beside).toHaveCount(0);
  expect(reads).toHaveLength(1);
  const open = region.getByRole("button", { name: /Đăng ký nhóm/ });
  await open.click();
  const panel = page.getByRole("dialog", { name: "Đội đang tuyển" });
  await expect(panel).toContainText("Chưa có đội nào đang tuyển");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});
