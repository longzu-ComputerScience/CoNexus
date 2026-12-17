import { expect, type Page, test } from "@playwright/test";

import { activeCompetitionWithPool, api, apiLogin, createTeam, disbandTeam } from "./helpers";

// Failures are simulated in the browser (Playwright answers the page's own /api request with 503 until told to stop);
// "not found" is the real API's 404. The competition is a fixed one from e2e/fixtures/competitions.py.
const POOL = "e2e-tim-dong-doi";

const BODY: Record<number, { code: string; message: string }> = {
  503: { code: "unavailable", message: "Dịch vụ tạm thời không khả dụng." },
  401: { code: "unauthorized", message: "Cần đăng nhập." },
  403: { code: "forbidden", message: "Bạn không có quyền xem đội này." },
  404: { code: "not_found", message: "Không tìm thấy." },
};

/**
 * Answers requests matching `url` with `state.status` (503 to start) while `state.on` is true, and counts every
 * request. Switch `status` to simulate a refusal (401, 403, 404) instead of a passing failure.
 */
async function flaky(page: Page, url: string | RegExp) {
  const state = { on: true, calls: 0, status: 503 };
  await page.route(url, async (route) => {
    state.calls++;
    if (!state.on) return route.fallback();
    await route.fulfill({ status: state.status, contentType: "application/json", body: JSON.stringify({ error: { ...BODY[state.status], details: null } }) });
  });
  return state;
}

/**
 * Makes SWR read again what the page shows (it revalidates when the browser comes back online). SWR drops a read
 * within 2 s of the last one, so the signal is repeated until a request actually goes out.
 */
async function refresh(page: Page, state: { calls: number }) {
  const before = state.calls;
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(() => state.calls, { timeout: 1000 }).toBeGreaterThan(before);
  }).toPass({ timeout: 10_000 });
}

test("the personal map shows and retries a failed evidence read", async ({ page }) => {
  await apiLogin(page.request, "minhanh@example.com");
  const skills = await flaky(page, "**/api/me/skills");
  await page.goto("/me/skills");
  const map = page.getByRole("region", { name: "Bản đồ kỹ năng" });
  await map.getByRole("button", { name: "Danh sách" }).click();
  await map.getByRole("button", { name: /^FastAPI/ }).click();
  await expect(map.getByText("Không tải được dữ liệu")).toBeVisible();
  skills.on = false;
  await map.getByRole("button", { name: "Thử lại" }).click();
  await expect(map.getByText("Không tải được dữ liệu")).toBeHidden();
  await expect(map.getByText(/Phân loại rác/).first()).toBeVisible();
});

test("a team that does not exist says so; a server failure offers a retry instead", async ({ page }) => {
  await apiLogin(page.request, "giabao@example.com");
  await page.goto("/teams/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText("Không tìm thấy đội")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thử lại" })).toHaveCount(0);

  const name = `Đội thử lỗi ${Date.now() % 100000}`;
  const team = await createTeam(page.request, name, [{ title: "Thuyết trình", skill: "thuyết trình" }]);
  const askTeam = page.getByRole("button", { name: `Hỏi trợ lý CoNexus về ${name}` });
  try {
    const fail = await flaky(page, new RegExp(`/api/teams/${team.id}$`));
    await page.goto(`/teams/${team.id}`);
    await expect(page.getByText("Không tải được dữ liệu")).toBeVisible();
    await expect(page.getByText("Không tìm thấy đội")).toHaveCount(0);
    fail.on = false;
    const calls = fail.calls;
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Đội thử lỗi");
    expect(fail.calls).toBeGreaterThan(calls);

    // From a team on screen: a refresh that fails for a passing reason (503) keeps it.
    fail.on = true;
    await refresh(page, fail);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Đội thử lỗi");
    await expect(page.getByText("Không tải được dữ liệu")).toHaveCount(0);
    // The assistant keeps the team as its context, and opens and closes as before.
    await expect(askTeam).toBeVisible();
    await askTeam.click();
    const panel = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
    await expect(panel.getByText("Đang hỏi về")).toBeVisible();
    await expect(panel.getByRole("link", { name })).toBeVisible();
    await expect(panel.locator("[data-assistant-input]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(askTeam).toBeFocused();
    // A refusal (403: no longer allowed to see it) removes the team and every action it offered.
    const actions = page.getByRole("button", { name: /^(Rời đội|Chỉnh vai trò|Soạn mô tả tuyển)$/ });
    await expect(actions.first()).toBeVisible();
    fail.status = 403;
    await refresh(page, fail);
    await expect(page.getByText("Bạn không có quyền xem phần này")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(actions).toHaveCount(0);
    // Nor does the assistant keep asking about it.
    await expect(askTeam).toHaveCount(0);
    await page.getByRole("button", { name: "Hỏi trợ lý CoNexus" }).click();
    await expect(panel.getByRole("link", { name })).toHaveCount(0);
    await expect(panel.getByText("Đang hỏi về")).toHaveCount(0);
    await expect(panel.locator("[data-assistant-input]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Hỏi trợ lý CoNexus" })).toBeFocused();
    // And a team that has gone (404) says so, with no context either.
    fail.status = 404;
    await refresh(page, fail);
    await expect(page.getByText("Không tìm thấy đội")).toBeVisible();
    await expect(askTeam).toHaveCount(0);
    fail.on = false;
    fail.status = 503;

    // Team Composer: the same, for its own read.
    const composer = await flaky(page, new RegExp(`/api/teams/${team.id}/composer$`));
    await page.goto(`/teams/${team.id}?tab=composer`);
    await expect(page.getByText("Không tải được dữ liệu")).toBeVisible();
    composer.on = false;
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByRole("heading", { name: /Đội đang thiếu gì/ })).toBeVisible();
    // Loaded, then refused (the person was removed from the team): the candidates and their actions go.
    composer.on = true;
    composer.status = 403;
    await refresh(page, composer);
    await expect(page.getByText("Bạn không có quyền xem phần này")).toBeVisible();
    await expect(page.getByRole("heading", { name: /Đội đang thiếu gì/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Thử lại" })).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await disbandTeam(page.request, team.id);
  }
});

test("the recruiting teams, the people looking and the suggestions recover with 'Thử lại'", async ({ page }) => {
  // Signed out: the public list of recruiting teams.
  const teams = await flaky(page, new RegExp(`/api/competitions/${POOL}/teams$`));
  await page.goto(`/competitions/${POOL}`);
  const teamsPanel = page.getByRole("tabpanel", { name: /Đội đang tuyển/ });
  await expect(teamsPanel.getByText("Không tải được dữ liệu")).toBeVisible();
  teams.on = false;
  await teamsPanel.getByRole("button", { name: "Thử lại" }).click();
  await expect(teamsPanel.getByText(/Chưa có đội nào|thành viên/).first()).toBeVisible();

  // Signed in: the people looking for a team, and the teams suggested for this person.
  await apiLogin(page.request, "thaovy@example.com");
  const pool = await flaky(page, new RegExp(`/api/competitions/${POOL}/pool$`));
  const forMe = await flaky(page, new RegExp(`/api/competitions/${POOL}/recommended-teams$`));
  await page.goto(`/competitions/${POOL}`);
  await page.getByRole("tab", { name: /^Người đang tìm đội/ }).click();
  const people = page.getByRole("tabpanel", { name: /Người đang tìm đội/ });
  await expect(people.getByText("Không tải được dữ liệu")).toBeVisible();
  pool.on = false;
  await people.getByRole("button", { name: "Thử lại" }).click();
  await expect(people.getByText(/Chưa có ai trong danh sách tìm đội|Kết nối/).first()).toBeVisible();

  await page.getByRole("tab", { name: "Đội phù hợp với bạn" }).click();
  const mine = page.getByRole("tabpanel", { name: "Đội phù hợp với bạn" });
  await expect(mine.getByText("Không tải được dữ liệu")).toBeVisible();
  forMe.on = false;
  await mine.getByRole("button", { name: "Thử lại" }).click();
  await expect(mine.getByText(/Chưa có đội phù hợp|Vai trò phù hợp/).first()).toBeVisible();

  // A session that ended is not a server failure: it asks to sign in again, back to this page.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route(new RegExp(`/api/competitions/${POOL}/pool$`), (r) =>
    r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "unauthorized", message: "Cần đăng nhập.", details: null } }) }));
  await page.goto(`/competitions/${POOL}`);
  await page.getByRole("tab", { name: /^Người đang tìm đội/ }).click();
  await expect(people.getByText("Phiên đăng nhập đã hết hạn")).toBeVisible();
  await expect(people.getByRole("link", { name: "Đăng nhập" })).toHaveAttribute("href", `/login?next=${encodeURIComponent(`/competitions/${POOL}`)}`);
  await expect(people.getByRole("button", { name: "Thử lại" })).toHaveCount(0);
  await api(page.request, "GET", "/api/auth/me");
});

test("lists already on screen: kept through a 503, removed when the server refuses", async ({ page, playwright }, info) => {
  // A recruiting team on the fixed competition, so the public list has something on it.
  const owner = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
  await apiLogin(owner, "giabao@example.com");
  const name = `Đội danh sách ${Date.now() % 100000}`;
  const team = await api<{ id: string }>(owner, "POST", "/api/teams", { competition_slug: POOL, name, max_members: 4, use_suggested_roles: false });
  try {
    const teams = await flaky(page, new RegExp(`/api/competitions/${POOL}/teams$`));
    teams.on = false;
    await page.goto(`/competitions/${POOL}`);
    const panel = page.getByRole("tabpanel", { name: /Đội đang tuyển/ });
    await expect(panel.getByRole("link", { name })).toBeVisible();
    teams.on = true;
    await refresh(page, teams);
    await expect(panel.getByRole("link", { name })).toBeVisible();
    await expect(panel.getByText("Không tải được dữ liệu")).toHaveCount(0);
    teams.status = 404;
    await refresh(page, teams);
    await expect(panel.getByText("Không tìm thấy nội dung")).toBeVisible();
    await expect(panel.getByRole("link", { name })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /^Đội đang tuyển/ })).toHaveText("Đội đang tuyển");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(owner, "POST", `/api/teams/${team.id}/leave`);
    await owner.dispose();
  }

  // The people looking for a team, signed in, on a competition with a fixture pool.
  await apiLogin(page.request, "thaovy@example.com");
  const slug = await activeCompetitionWithPool(page.request);
  const pool = await flaky(page, new RegExp(`/api/competitions/${slug}/pool$`));
  pool.on = false;
  await page.goto(`/competitions/${slug}`);
  await page.getByRole("tab", { name: /^Người đang tìm đội/ }).click();
  const people = page.getByRole("tabpanel", { name: /Người đang tìm đội/ });
  await expect(people.getByRole("button", { name: "Kết nối" }).first()).toBeVisible();
  const rows = await people.getByRole("button", { name: "Kết nối" }).count();
  pool.on = true;
  await refresh(page, pool);
  await expect(people.getByRole("button", { name: "Kết nối" })).toHaveCount(rows);
  await expect(people.getByText("Không tải được dữ liệu")).toHaveCount(0);
  // The session ended: the list, the person's own row and "Tìm đồng đội" go; only signing in again is offered.
  pool.status = 401;
  await refresh(page, pool);
  await expect(people.getByText("Phiên đăng nhập đã hết hạn")).toBeVisible();
  await expect(people.getByRole("button", { name: "Kết nối" })).toHaveCount(0);
  await expect(people.locator("li[data-self]")).toHaveCount(0);
  await expect(people.getByRole("button", { name: "Tìm đồng đội" })).toHaveCount(0);
  await expect(people.getByRole("link", { name: "Đăng nhập" })).toBeVisible();
});
