import { expect, test } from "@playwright/test";

import { api, apiLogin, createTeam, disbandTeam, login } from "./helpers";

type Team = { id: string; looking_for: string | null; roles: { id: string; title: string; notes: string | null }[] };

test("a leader drafts, edits and saves a role's recruitment note, and it survives later edits", async ({ page }) => {
  await apiLogin(page.request, "ngochan@example.com");
  const { id: teamId } = await createTeam(page.request, `E2E tuyển ${Date.now() % 100000}`, [
    { title: "Phân tích dữ liệu", skill: "phân tích dữ liệu" },
    { title: "Thuyết trình", skill: "thuyết trình" },
  ]);
  const before = await api<Team>(page.request, "GET", `/api/teams/${teamId}`);
  const role = before.roles[before.roles.length - 1];
  expect(role.notes).toBeNull();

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

  await disbandTeam(page.request, teamId);
});
