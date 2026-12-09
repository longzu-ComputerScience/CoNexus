import { expect, test } from "@playwright/test";

import { api, apiLogin, createTeam, disbandTeam, login } from "./helpers";

type MyTeams = { teams: { id: string; is_owner: boolean; competition: { slug: string } }[] };

test("two members chat in their team room; leaving revokes access", async ({ browser }) => {
  // ngochan creates a team for this test; giabao is invited, accepts, and leaves at the end.
  const leaderCtx = await browser.newContext();
  const mateCtx = await browser.newContext();
  const leader = await leaderCtx.newPage();
  const mate = await mateCtx.newPage();
  await apiLogin(leaderCtx.request, "ngochan@example.com");
  await apiLogin(mateCtx.request, "giabao@example.com");
  const team = await createTeam(leaderCtx.request, `E2E chat ${Date.now() % 100000}`, [{ title: "Thuyết trình", skill: "thuyết trình" }], [mateCtx.request]);
  const mine = await api<MyTeams>(mateCtx.request, "GET", "/api/me/teams");
  for (const t of mine.teams.filter((x) => x.competition.slug === team.slug)) await api(mateCtx.request, "POST", `/api/teams/${t.id}/leave`);
  await api(mateCtx.request, "PUT", `/api/competitions/${team.slug}/interest`, { status: "seeking_team", visible_in_pool: true });
  const mateId = (await api<{ user: { id: string } }>(mateCtx.request, "GET", "/api/auth/me")).user.id;
  const inv = await api<{ results: { application_id?: string }[] }>(leaderCtx.request, "POST", `/api/teams/${team.id}/invitations`, { invites: [{ user_id: mateId }] });
  await api(mateCtx.request, "POST", `/api/applications/${inv.results[0].application_id}/accept`);

  await login(leader, "ngochan@example.com");
  await login(mate, "giabao@example.com");
  await leader.goto(`/teams/${team.id}?tab=chat`);
  await mate.goto(`/teams/${team.id}?tab=chat`);

  const text = `Hẹn họp nhóm lúc 20h nhé ${Date.now()}`;
  await leader.getByLabel("Tin nhắn cho đội").fill(text);
  await leader.getByLabel("Tin nhắn cho đội").press("Enter");
  await expect(leader.getByText(text)).toBeVisible();
  // Delivered to the other member by polling, without a reload.
  await expect(mate.getByText(text)).toBeVisible({ timeout: 10_000 });

  const reply = `Ok, mình sẽ chuẩn bị slide ${Date.now()}`;
  await mate.getByLabel("Tin nhắn cho đội").fill(reply);
  await mate.getByRole("button", { name: "Gửi tin nhắn" }).click();
  await expect(leader.getByText(reply)).toBeVisible({ timeout: 10_000 });
  await leader.reload();
  await expect(leader.getByText(reply)).toBeVisible();

  // Leaving the team ends access to the room on the next request.
  await api(mateCtx.request, "POST", `/api/teams/${team.id}/leave`);
  const r = await mateCtx.request.get(`/api/teams/${team.id}/messages`);
  expect(r.status()).toBe(403);
  await expect(leader.getByText(/đã rời đội/).last()).toBeVisible({ timeout: 10_000 });
  await disbandTeam(leaderCtx.request, team.id);
  await leaderCtx.close();
  await mateCtx.close();
});
