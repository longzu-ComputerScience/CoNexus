import { expect, type Locator, type Page, test } from "@playwright/test";

import { api, apiLogin, disbandTeam, login } from "./helpers";

type Detail = {
  slug: string; status: string; team_max: number | null; topics: { items: { key: string; name: string }[] } | null; me?: { team: unknown };
  topic_options: { options: { key: string }[]; default: string | null };
};

test("a topic chosen on the competition page carries into the team, the leader's role is marked and survives role edits", async ({ page }) => {
  const user = "ductri@example.com";
  await apiLogin(page.request, user);
  const list = await api<{ items: { slug: string }[] }>(page.request, "GET", "/api/competitions?page_size=50");
  let comp: Detail | undefined;
  for (const { slug } of list.items) {
    const d = await api<Detail>(page.request, "GET", `/api/competitions/${slug}`);
    if ((d.topics?.items.length ?? 0) > 1 && d.team_max !== 1 && !d.me?.team && !["closed", "ended", "cancelled"].includes(d.status)) {
      comp = d;
      break;
    }
  }
  expect(comp, "an open team competition that lists topics, without a team of this account").toBeTruthy();
  // A topic other than the default, so choosing it is the person's own choice.
  const topic = comp!.topics!.items.find((t) => t.key !== comp!.topic_options.default)!;
  const picker = (scope: Locator | Page) => scope.locator("select").filter({ hasText: "Tự nhập lĩnh vực…" });
  let teamId: string | undefined;
  try {
    await login(page, user);
    await page.goto(`/competitions/${comp!.slug}`);
    const roles = page.locator("section[aria-labelledby=roles]");
    await test.step("the page opens on the default topic, never a blank general choice", async () => {
      await expect(picker(roles)).toHaveValue(comp!.topic_options.default!);
      await expect(roles.getByRole("link", { name: "Tạo đội với các vai trò này" })).toHaveAttribute("href", new RegExp(`topic=${comp!.topic_options.default}`));
    });
    await test.step("choosing a topic updates the plan in place", async () => {
      const plan = page.waitForResponse((r) => r.url().includes("/role-plan") && r.url().includes(`topic=${topic.key}`));
      await roles.getByRole("combobox").first().selectOption(topic.key);
      expect((await plan).ok()).toBeTruthy();
      await expect(roles.getByRole("link", { name: "Tạo đội với các vai trò này" })).toHaveAttribute("href", new RegExp(`topic=${topic.key}`));
    });
    await test.step("the team form starts from that topic, and the leader picks a role", async () => {
      await roles.getByRole("link", { name: "Tạo đội với các vai trò này" }).click();
      await expect(page).toHaveURL(/\/teams\/new/);
      await expect(picker(page)).toHaveValue(topic.key);
      await page.getByLabel("Tên đội").fill(`E2E lĩnh vực ${Date.now() % 100000}`);
      const own = page.getByLabel(/Vai trò của bạn/);
      await expect(own.locator("option")).not.toHaveCount(1);
      await own.selectOption({ index: 1 });
      await page.getByRole("button", { name: "Tạo đội" }).click();
      await expect(page).toHaveURL(/\/teams\/[0-9a-f-]{36}$/);
      teamId = page.url().split("/").pop();
    });
    const crown = page.getByRole("img", { name: "Trưởng nhóm đảm nhận vai trò này" });
    await test.step("the team shows its topic and the leader's role", async () => {
      await expect(picker(page)).toHaveValue(topic.key);
      await expect(crown).toHaveCount(1);
    });
    await test.step("renaming roles keeps who holds them", async () => {
      // The role's own text, without the icon's accessible title.
      const roleText = () => crown.evaluate((el) => el.parentElement!.textContent!.replace(el.textContent ?? "", "").trim());
      const held = await roleText();
      await page.getByRole("button", { name: "Chỉnh vai trò" }).click();
      const dialog = page.getByRole("dialog");
      const inputs = dialog.getByLabel("Tên vai trò");
      for (let i = 0; i < (await inputs.count()); i++) {
        if ((await inputs.nth(i).inputValue()) === held) await inputs.nth(i).fill(`${held} chính`);
      }
      await dialog.getByRole("button", { name: "Lưu vai trò" }).click();
      await expect(dialog).toBeHidden();
      await expect.poll(roleText).toBe(`${held} chính`);
    });
  } finally {
    if (teamId) await disbandTeam(page.request, teamId);
  }
});
