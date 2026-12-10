import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { api, apiLogin, createTeam, disbandTeam, login } from "./helpers";

type Me = { user: { id: string } };
type Competitions = { items: { slug: string }[] };

test("each row of My Teams opens one place: the team, or the competition's recruiting teams", async ({ page, context }) => {
  await apiLogin(page.request, "giabao@example.com");
  const name = `E2E hàng ${Date.now() % 100000}`;
  const team = await createTeam(page.request, name, [{ title: "Thuyết trình", skill: "thuyết trình" }]);
  const list = await api<Competitions>(page.request, "GET", "/api/competitions?page_size=50");
  const other = list.items.find((c) => c.slug !== team.slug)!;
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
    const seeking = page.getByRole("listitem").filter({ has: page.locator(`a[href="/competitions/${other.slug}#teammates"]`) });
    await seeking.click({ position: { x: 20, y: 50 } });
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
