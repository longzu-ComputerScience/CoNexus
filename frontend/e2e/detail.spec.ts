import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import type { CompetitionDetail } from "../src/lib/types";
import { api, apiLogin } from "./helpers";

const startup = "/competitions/startup-challenge-2027";

test("key facts are visible and eligibility starts with the decision", async ({ page }) => {
  await apiLogin(page.request, "minhanh@example.com");
  await page.goto(startup);
  const facts = page.getByRole("complementary", { name: "Thông tin chính" });
  await expect(facts.getByRole("heading", { name: "Thông tin chính" })).toBeVisible();
  for (const label of ["Hạn đăng ký", "Hình thức", "Quy mô đội", "Lệ phí"]) {
    await expect(facts.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(facts.getByText("Miễn phí", { exact: true })).toBeVisible();
  await expect(page.locator("header").getByRole("list", { name: "Danh mục cuộc thi" }).getByText("Kinh doanh")).toBeVisible();

  const panel = page.getByRole("region", { name: "Điều kiện tham gia" });
  await expect(panel.getByText("Bạn đáp ứng điều kiện tham gia", { exact: true })).toBeVisible();
  await expect(panel.getByRole("listitem").filter({ hasText: "Tư cách sinh viên" }).getByText("Đạt", { exact: true })).toBeVisible();
  const basis = panel.getByText(/Theo thông tin bạn khai báo/);
  await expect(basis).toBeHidden();
  const summary = panel.locator("summary");
  await summary.press("Enter");
  await expect(basis).toBeVisible();
  await expect(panel.getByText("Thuộc một trong các nhóm sau:")).toBeVisible();
  await expect(panel.getByText(/^Cựu học viên/)).toBeVisible();
  const axe = await new AxeBuilder({ page }).include("section[aria-labelledby='eligibility'], aside[aria-label='Thông tin chính']")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test("profile gaps, exclusions and team conditions are visible without opening details", async ({ page, request }) => {
  await apiLogin(request, "admin@example.com");
  await apiLogin(page.request, "minhanh@example.com");
  const c = await api<CompetitionDetail>(request, "GET", `/api${startup}`);
  const endpoint = `/api/admin/competitions/${c.id}`;
  try {
    await api(request, "PATCH", endpoint, { eligibility_rules: [
      ...c.eligibility_rules,
      { kind: "age_range", params: { min: 18, max: 25 } },
      { kind: "other", params: { scope: "team" }, raw_text: "Đội phải có ít nhất hai thành viên." },
      { kind: "other", params: { exclusion: true }, raw_text: "Thành viên ban tổ chức không được dự thi." },
    ] });
    await page.goto(startup);
    const panel = page.getByRole("region", { name: "Điều kiện tham gia" });
    await expect(panel.getByText("Chưa xác định đủ điều kiện", { exact: true })).toBeVisible();
    await expect(panel.getByRole("link", { name: "Thêm ngày sinh vào hồ sơ" })).toHaveAttribute("href", "/settings");
    await expect(panel.getByText("Đội phải có ít nhất hai thành viên.")).toBeVisible();
    await expect(panel.getByText("Thành viên ban tổ chức không được dự thi.")).toBeVisible();
    await api(request, "PATCH", endpoint, { eligibility_rules: [
      { kind: "student_status", params: { levels: ["high_school"] }, raw_text: "Chỉ dành cho học sinh trung học." },
    ] });
    await page.reload();
    await expect(panel.getByText("Bạn không đáp ứng điều kiện tham gia", { exact: true })).toBeVisible();
    await expect(panel.getByText("Yêu cầu: Học sinh trung học.")).toBeVisible();
  } finally {
    await api(request, "PATCH", endpoint, { eligibility_rules: c.eligibility_rules });
  }
});

test("submission details stay scoped to their round and out of the timeline", async ({ page }) => {
  await page.goto("/competitions/co-hoi-nhan-2-000-000-vnd-tai-cuoc-thi-viet-doc-mot-cuon-sach-hay-hieu-mot-net-van-hoa-do-2026");
  const timeline = page.getByRole("region", { name: "Thời gian" });
  await expect(timeline.getByText("Hạn nhận bài", { exact: true })).toBeVisible();
  await expect(timeline.getByText(/Đã qua|10 MB|tải tệp bài viết/)).toHaveCount(0);
  const submission = page.getByRole("region", { name: "Yêu cầu bài thi" });
  const overview = page.getByRole("region", { name: "Tổng quan" });
  await expect(overview.getByRole("heading", { name: "Yêu cầu bài thi", level: 3 })).toBeVisible();
  await expect(overview.getByRole("heading", { name: "Giải thưởng", level: 3 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Yêu cầu bài thi", exact: true })).toHaveCount(1);
  await expect(submission.getByRole("heading", { name: "Hạn nhận bài" })).toBeVisible();
  await expect(submission.getByText(/tải tệp bài viết/)).toBeVisible();
  await expect(submission.getByRole("link", { name: "Mở biểu mẫu hoặc hướng dẫn nộp bài" })).toHaveAttribute("href", /docs\.google\.com\/forms/);
  await expect(page.getByRole("link", { name: "Đăng ký với ban tổ chức" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Giải thưởng" }).getByLabel("Cơ cấu giải thưởng")).toBeVisible();

  await page.goto("/competitions/registration-for-the-asian-hackathon-for-green-future-2026");
  await expect(timeline.getByText("Online Training Phase", { exact: true })).toBeVisible();
  await expect(timeline.getByText(/Concept proposal|Đã qua|Sắp tới/)).toHaveCount(0);
  await expect(submission.getByRole("heading", { name: "Registration & Preliminary" })).toBeVisible();
  await expect(submission.getByText(/Concept proposal/)).toHaveCount(1);
  await expect(submission.getByRole("heading", { name: "Online Training Phase" })).toHaveCount(0);
});

test("short prize descriptions and a total remain visible without an introduction", async ({ page, request }) => {
  await apiLogin(request, "admin@example.com");
  const c = await api<CompetitionDetail>(request, "GET", `/api${startup}`);
  const endpoint = `/api/admin/competitions/${c.id}`;
  try {
    await api(request, "PATCH", endpoint, { overview: null, prize_text: "Một máy tính bảng cho đội thắng cuộc.", prize_breakdown: null });
    await page.goto(startup);
    const overview = page.getByRole("region", { name: "Tổng quan" });
    await expect(overview.getByText("Một máy tính bảng cho đội thắng cuộc.")).toBeVisible();
    await expect(overview.getByRole("region", { name: "Yêu cầu bài thi" })).toHaveCount(0);
    await api(request, "PATCH", endpoint, { prize_text: null, prize_total_vnd: 5000000 });
    await page.reload();
    await expect(overview.getByText(/Tổng giá trị.*5.000.000/)).toBeVisible();
  } finally {
    await api(request, "PATCH", endpoint, { overview: c.overview, prize_text: c.prize_text,
      prize_total_vnd: c.prize_total_vnd, prize_breakdown: c.prize_breakdown ?? null });
  }
});
