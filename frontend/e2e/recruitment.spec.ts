import { expect, test } from "@playwright/test";

import { api, apiLogin, login } from "./helpers";

type Team = { id: string; looking_for: string | null; roles: { id: string; title: string; notes: string | null }[] };
type MyTeams = { teams: { id: string; is_owner: boolean }[] };

test("a leader drafts, edits and saves a role's recruitment note, and it survives later edits", async ({ page }) => {
  await apiLogin(page.request, "ngochan@example.com");
  const mine = await api<MyTeams>(page.request, "GET", "/api/me/teams");
  const teamId = mine.teams.find((t) => t.is_owner)!.id;
  const before = await api<Team>(page.request, "GET", `/api/teams/${teamId}`);
  const role = before.roles[before.roles.length - 1];
  const original = role.notes;

  await login(page, "ngochan@example.com");
  await page.goto(`/teams/${teamId}`);
  await page.getByRole("button", { name: "Soạn mô tả tuyển" }).click();
  const dialog = page.getByRole("dialog", { name: "Soạn mô tả tuyển thành viên" });
  await dialog.getByLabel("Soạn cho").selectOption({ label: `Vai trò ${role.title}` });
  await dialog.getByRole("button", { name: "Thêm điều mong muốn" }).click();
  await dialog.getByLabel("Điều mong muốn 1").fill("trình bày được bằng tiếng Anh");
  await dialog.getByRole("button", { name: "Tạo bản nháp" }).click();
  const draft = dialog.getByLabel("Bản nháp");
  await expect(draft).toHaveValue(/Ưu tiên: trình bày được bằng tiếng Anh/);
  const edited = `${await draft.inputValue()}\nĐội họp online tối thứ Năm.`;
  await draft.fill(edited);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toBeHidden();

  // Persisted, shown on the team page after a reload, kept when another role is saved through the roles editor.
  await page.reload();
  await expect(page.getByText("Đội họp online tối thứ Năm.")).toBeVisible();
  await page.getByRole("button", { name: "Chỉnh vai trò" }).click();
  await expect(page.getByLabel(`Ghi chú tuyển cho vai trò ${role.title}`)).toHaveValue(edited.trim());
  await page.getByRole("button", { name: "Lưu vai trò" }).click();
  const after = await api<Team>(page.request, "GET", `/api/teams/${teamId}`);
  expect(after.roles.find((r) => r.title === role.title)!.notes).toBe(edited.trim());

  // Restore the fixture.
  await api(page.request, "PUT", `/api/teams/${teamId}/recruitment`, { role_id: after.roles.find((r) => r.title === role.title)!.id, text: original ?? "", base: edited.trim() });
});
