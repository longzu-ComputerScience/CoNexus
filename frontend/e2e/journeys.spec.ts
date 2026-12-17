import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { activeCompetitionWithPool, api, apiLogin, login } from "./helpers";

const FIXTURE_EMAIL: Record<string, string> = {
  "Nguyễn Minh Anh": "minhanh", "Trần Thảo Vy": "thaovy", "Lê Quốc Huy": "quochuy", "Võ Gia Bảo": "giabao",
  "Đỗ Phương Linh": "phuonglinh", "Hoàng Đức Trí": "ductri", "Bùi Mai Khanh": "maikhanh",
};

test("new student registers, completes onboarding without GitHub and adds a skill", async ({ page }) => {
  const email = `e2e${Date.now()}@example.com`;
  await page.goto("/register");
  await page.getByLabel("Tên hiển thị").fill("Sinh viên E2E");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill("e2e-password-2026");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page).toHaveURL(/\/onboarding/);

  await page.getByLabel("Chuyên ngành").fill("Quản trị kinh doanh");
  await page.getByRole("button", { name: "Kinh doanh", exact: true }).click();
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await expect(page.getByRole("heading", { name: "Bạn muốn tham gia cuộc thi thế nào?" })).toBeVisible();
  await page.getByRole("button", { name: "Giành giải" }).click();
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await expect(page.getByRole("heading", { name: "Bạn có những kỹ năng nào?" })).toBeVisible();

  await page.getByRole("combobox", { name: "Tìm kỹ năng" }).fill("nghiên cứu thị trường");
  await page.getByRole("option", { name: /Nghiên cứu thị trường/ }).first().click();
  await expect(page.getByText("Nghiên cứu thị trường")).toBeVisible();
  await page.getByRole("button", { name: "Hoàn tất" }).click();
  await expect(page).toHaveURL("/");

  await page.goto("/me/skills");
  await expect(page.getByRole("heading", { name: "Hồ sơ năng lực" })).toBeVisible();
  await expect(page.getByText("Nghiên cứu thị trường").first()).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude(".react-flow").analyze();
  expect(axe.violations.filter((v) => v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("the skills page starts an empty profile from the map and settles found skills in a dialog that names their place", async ({ page }) => {
  const H = { "X-Requested-With": "conexus" };
  const reg = await page.request.post("/api/auth/register", { headers: H, data: { email: `e2e-skills${Date.now()}@example.com`, password: "e2e-password-2026", display_name: "Hồ Sơ Thử" } });
  expect(reg.ok()).toBeTruthy();
  await page.goto("/me/skills");
  await expect(page.getByText("Hồ Sơ Thử")).toBeVisible();
  // An empty profile: the way in sits where the skills will be, and leads to the skill search.
  await page.getByRole("region", { name: "Bản đồ kỹ năng" }).getByRole("button", { name: "Thêm kỹ năng" }).click();
  await expect(page.getByRole("combobox", { name: "Tìm kỹ năng" })).toBeFocused();

  // A project brings suggestions, settled in a dialog: each with the sentence that names it, not the whole text.
  const project = await page.request.post("/api/me/projects", { headers: H, data: {
    title: "Dự báo nhu cầu xe đạp công cộng", user_role: "Phân tích dữ liệu",
    description: "Thu thập dữ liệu bằng SQL. Làm sạch bằng pandas và xây dựng mô hình hồi quy với scikit-learn. Dựng dashboard Power BI.",
  } });
  const { suggestions } = (await project.json()) as { suggestions: number };
  expect(suggestions).toBeGreaterThan(3);
  await page.reload();
  const pending = page.getByRole("button", { name: /đang chờ bạn xác nhận/ });
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  await expect(page.getByRole("region", { name: "Dự án", exact: true }).getByText("Dự báo nhu cầu xe đạp công cộng", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vẽ bản đồ kỹ năng của bạn" })).toBeVisible();
  const before = await height();
  await pending.click();
  const review = page.getByRole("dialog", { name: /kỹ năng chờ bạn xác nhận/ });
  await expect(review.getByRole("heading", { name: /Dự báo nhu cầu xe đạp công cộng/ })).toBeVisible();
  await expect(review.getByRole("listitem")).toHaveCount(suggestions);
  expect(await height()).toBe(before); // the page under the dialog does not move
  const sql = review.getByRole("listitem").filter({ has: page.getByText("SQL", { exact: true }) }).first();
  await expect(sql).toContainText("Thu thập dữ liệu bằng SQL.");
  await expect(sql).not.toContainText("Power BI");
  const showEvidence = page.getByRole("button", { name: "Hiển thị trên hồ sơ công khai", exact: true });
  await sql.getByRole("button", { name: /^Đúng/ }).click();
  await showEvidence.click();
  await expect(review.getByRole("listitem")).toHaveCount(suggestions - 1);
  await review.getByRole("button", { name: /^Đúng cả \d+$/ }).click();
  await showEvidence.click();
  await expect(page.getByRole("dialog", { name: "Đã xác nhận hết" })).toBeVisible();
  await page.getByRole("button", { name: "Xong" }).click();
  await expect(pending).toHaveCount(0);
  await expect(page.locator(".react-flow__node-project")).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude(".react-flow").analyze();
  expect(axe.violations.filter((v) => v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("the skill graph opens a skill's evidence by click or keyboard and leaves the wheel to the page", async ({ page }) => {
  await login(page, "minhanh@example.com");
  await page.goto("/me/skills");
  const figure = page.getByRole("figure", { name: /Đồ thị kỹ năng/ });
  const panel = page.locator("aside").filter({ has: page.getByRole("button", { name: "Bỏ chọn" }) });
  const node = figure.locator(".react-flow__node-skill", { hasText: "Python" });
  const project = figure.locator(".react-flow__node-project").first();
  await expect(project).toHaveCSS("opacity", "1");
  const fast = figure.locator(".react-flow__node-skill", { hasText: "FastAPI" });
  await fast.click();
  await expect(fast).toHaveAttribute("aria-pressed", "true");
  await expect(project).toHaveCSS("opacity", "1");
  await expect(node).toHaveCSS("opacity", "0.35");
  await expect(panel).toContainText("Mới bắt đầu");
  await expect(panel).toContainText("Phân loại rác");
  // The sentence that names the skill is quoted; the role belongs to the project's own detail.
  await expect(panel.getByText(/Huấn luyện mô hình/)).toContainText("FastAPI");
  await expect(panel).not.toContainText("Phụ trách mô hình học máy");
  await project.click();
  await expect(panel).toContainText("Phụ trách mô hình học máy");
  await expect(panel.getByText(/Huấn luyện mô hình/)).toBeVisible();
  await expect(panel).toContainText("FastAPI");
  await expect(panel).not.toContainText("Tự đánh giá");
  // The detail card lies over one side of the map; putting it away gives the whole map back.
  await panel.getByRole("button", { name: "Bỏ chọn" }).click();
  await figure.locator(".react-flow__node-skill_group").first().click();
  await expect(panel).toContainText("2 kỹ năng");
  await figure.locator(".react-flow__node-student").click();
  await expect(panel).toContainText("Hồ sơ");
  await panel.getByRole("button", { name: "Bỏ chọn" }).click();
  await expect(node).toHaveCSS("opacity", "1");
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("aside").getByRole("heading", { name: "Python", level: 3 })).toBeVisible();
  await expect(panel).toContainText("Thành thạo");
  await expect(panel).not.toContainText("Tự khai báo");
  const box = (await figure.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
});

test("only missing profile fields change the banner action, and optional sources explain privacy on demand", async ({ page }) => {
  await apiLogin(page.request, "minhanh@example.com");
  let missing = true;
  await page.route("**/api/me/profile/suggestions", (route) => route.fulfill({ json: {
    proposals: [{ field: "desired_roles", suggested: ["pitch"], display: "Thuyết trình", kind: "inferred", evidence: ["CV"] }],
    pending_skill_suggestions: 0,
    missing: missing ? [{ field: "skills", label: "Kỹ năng", href: "/me/skills" }] : [],
  } }));
  await page.goto("/me/skills");
  const complete = page.getByRole("button", { name: "Hoàn thiện hồ sơ" });
  await complete.click();
  await page.getByRole("dialog", { name: "Hoàn thiện hồ sơ" }).getByRole("button", { name: "Kỹ năng" }).click();
  await expect(page.getByRole("combobox", { name: "Tìm kỹ năng" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Xem hồ sơ", exact: true })).toHaveAttribute("href", /^\/u\//);
  missing = false;
  await page.reload();
  await expect(page.getByRole("link", { name: "Xem hồ sơ", exact: true })).toBeVisible();
  await expect(complete).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Chỉnh sửa hồ sơ" })).toHaveAttribute("href", "/settings");
  await page.getByRole("button", { name: "1 đề xuất cho hồ sơ" }).click();
  await expect(page.getByRole("button", { name: "Thêm vào hồ sơ" })).toBeVisible();
  await page.keyboard.press("Escape");
  for (const [source, label] of [["GitHub", "Cách phân tích GitHub"], ["CV hoặc portfolio", "Quyền riêng tư khi nhập CV"]]) {
    await page.getByRole("region", { name: "Nhập từ nơi khác" }).getByRole("button", { name: new RegExp(`^${source}`) }).click();
    const info = page.getByRole("button", { name: label });
    await info.press("Enter");
    await expect(page.getByRole("dialog", { name: label })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(info).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("team owner composes a team, invites, and the invitee accepts", async ({ page, request, browser, playwright }) => {
  await apiLogin(request, "ngochan@example.com");
  const slug = await activeCompetitionWithPool(request);
  const mine = await api<{ teams: { id: string; competition: { slug: string } }[] }>(request, "GET", "/api/me/teams");
  for (const t of mine.teams.filter((x) => x.competition.slug === slug)) await api(request, "POST", `/api/teams/${t.id}/leave`);
  const teamName = `E2E ${Date.now() % 100000}`;
  const team = await api<{ id: string }>(request, "POST", "/api/teams", {
    competition_slug: slug, name: teamName, max_members: 3, use_suggested_roles: false,
  });
  const skill = await api<{ items: { id: number }[] }>(request, "GET", `/api/skills?q=${encodeURIComponent("thuyết trình")}`);
  await api(request, "PUT", `/api/teams/${team.id}/roles`, {
    roles: [{ title: "Thuyết trình", slots: 1, skills: [{ skill_id: skill.items[0].id, importance: "critical" }] }],
  });

  await login(page, "ngochan@example.com");
  await page.goto(`/teams/${team.id}?tab=composer`);
  await expect(page.getByText("Độ bao phủ kỹ năng")).toBeVisible();
  await page.getByRole("button", { name: "Gợi ý phương án" }).click();
  await expect(page.getByRole("heading", { name: "Phương án gợi ý" })).toBeVisible();
  await page.getByRole("button", { name: "Xem phương án này" }).first().click();
  await expect(page.getByRole("heading", { name: "Vì sao phương án này" })).toBeVisible();
  await page.getByRole("button", { name: /Gửi lời mời/ }).click();
  await expect(page.getByText(/Đã gửi \d lời mời/)).toBeVisible();

  const detail = await api<{ pending: { direction: string; user: { display_name: string; user_id: string } }[] }>(request, "GET", `/api/teams/${team.id}`);
  const invited = detail.pending.find((p) => p.direction === "invite");
  expect(invited).toBeTruthy();

  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await login(p2, `${FIXTURE_EMAIL[invited!.user.display_name]}@example.com`);
  await p2.goto("/me/invitations");
  await p2.locator("li", { hasText: teamName }).getByRole("button", { name: "Vào đội" }).click();
  await expect(p2.getByText(/Bạn đã vào đội/)).toBeVisible();
  await ctx.close();

  await page.goto(`/teams/${team.id}`);
  await expect(page.getByRole("link", { name: invited!.user.display_name })).toBeVisible();
  // Leave the fixtures as they were: remove the member, put them back in the pool, disband the team.
  await api(request, "POST", `/api/teams/${team.id}/remove-member`, { user_id: invited!.user.user_id });
  await api(request, "POST", `/api/teams/${team.id}/leave`);
  const inviteeApi = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
  await apiLogin(inviteeApi, `${FIXTURE_EMAIL[invited!.user.display_name]}@example.com`);
  await api(inviteeApi, "PUT", `/api/competitions/${slug}/interest`, { status: "seeking_team", visible_in_pool: true });
  await inviteeApi.dispose();
});

test("protected pages ask anonymous visitors to sign in", async ({ page }) => {
  await page.goto("/me/skills");
  await expect(page.getByText("Vui lòng đăng nhập")).toBeVisible();
  // The admin area has its own sign-in and keeps the requested page.
  await page.goto("/admin/review?priority=high");
  await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Freview/);
  await expect(page.getByRole("heading", { name: "Quản trị CoNexus" })).toBeVisible();
});


test("Google sign-in is offered only when the server has it configured", async ({ page, request }) => {
  // The E2E server runs without Google credentials.
  expect((await (await request.get("/api/auth/providers")).json()).google).toBe(false);
  await page.goto("/login");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("link", { name: "Tiếp tục với Google" })).toHaveCount(0);
  // Starting anyway returns to the login page with an explanation, never to Google.
  await page.goto("/api/auth/google/start");
  await expect(page).toHaveURL(/\/login\?google=unavailable/);
  await expect(page.getByText("Đăng nhập bằng Google hiện chưa được bật.")).toBeVisible();
  // An e-mail collision explains how to link instead of merging accounts.
  await page.goto("/login?google=account_exists");
  await expect(page.getByText(/liên kết Google trong Cài đặt/)).toBeVisible();
});
