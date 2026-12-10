import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import type { CompetitionDetail } from "../src/lib/types";
import { api, apiLogin, staffLogin } from "./helpers";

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

  const panel = page.getByRole("region", { name: "Điều kiện tham gia" });
  await expect(panel.getByText("Bạn đủ điều kiện tham gia", { exact: true })).toBeVisible();
  // One line says which group and on what basis; the conditions themselves wait behind one disclosure.
  await expect(panel.getByText(/^Nhóm sinh viên.*theo thông tin bạn khai báo\.$/)).toBeVisible();
  const condition = panel.getByRole("listitem").filter({ hasText: "Tư cách sinh viên" });
  await expect(condition).toBeHidden();
  await panel.locator("summary").press("Enter");
  await expect(condition.getByText("Đạt", { exact: true })).toBeVisible();
  await expect(panel.locator("details")).toHaveCount(1);
  const axe = await new AxeBuilder({ page }).include("section[aria-labelledby='eligibility'], aside[aria-label='Thông tin chính']")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test("an open condition keeps the verdict at 'not enough information' with the profile action in view", async ({ page, request }) => {
  await staffLogin(request, "admin@example.com");
  await apiLogin(page.request, "minhanh@example.com");
  const c = await api<CompetitionDetail>(request, "GET", `/api${startup}`);
  const endpoint = `/api/admin/competitions/${c.id}`;
  // A real profile gap for the profile action: no study year (restored at the end).
  const { study_year } = await api<{ study_year: number | null }>(page.request, "GET", "/api/me/profile");
  expect(study_year).not.toBeNull();
  await api(page.request, "PATCH", "/api/me/profile", { study_year: null });
  try {
    await api(request, "PATCH", endpoint, { eligibility_rules: [
      ...c.eligibility_rules,
      { kind: "study_year_range", params: { min: 1, max: 4 } },
      // The profile does not ask for a date of birth, so an age limit is the student's own check, never a profile gap.
      { kind: "age_range", params: { min: 18, max: 25 } },
      { kind: "other", params: { scope: "team" }, raw_text: "Đội phải có ít nhất hai thành viên." },
      { kind: "other", params: { exclusion: true }, raw_text: "Thành viên ban tổ chức không được dự thi." },
    ] });
    await page.goto(startup);
    const panel = page.getByRole("region", { name: "Điều kiện tham gia" });
    await expect(panel.getByText("Chưa đủ thông tin để kết luận", { exact: true })).toBeVisible();
    await expect(panel.getByText(/^Hồ sơ chưa có năm học\./)).toBeVisible();
    await expect(panel.getByRole("link", { name: "Cập nhật hồ sơ" })).toHaveAttribute("href", "/settings");
    const team = panel.getByText("Đội phải có ít nhất hai thành viên.");
    await expect(team).toBeHidden();
    await panel.getByText("Xem chi tiết điều kiện").click();
    await expect(panel.getByRole("link", { name: "Thêm năm học vào hồ sơ" })).toHaveAttribute("href", "/settings");
    await expect(panel.getByRole("link", { name: /ngày sinh/ })).toHaveCount(0);
    await expect(panel.getByText("Độ tuổi 18–25", { exact: false })).toBeVisible();
    await expect(team).toBeVisible();
    await expect(panel.getByText("Thành viên ban tổ chức không được dự thi.", { exact: false })).toBeVisible();
    await expect(panel.getByText("Cần tự xác nhận", { exact: true })).toBeVisible();
    await api(page.request, "PATCH", "/api/me/profile", { study_year });
    await api(request, "PATCH", endpoint, { eligibility_rules: [
      { kind: "student_status", params: { levels: ["high_school"] }, raw_text: "Chỉ dành cho học sinh trung học." },
    ] });
    await page.reload();
    await expect(panel.getByText("Bạn không đủ điều kiện tham gia", { exact: true })).toBeVisible();
    await expect(panel.getByText("Yêu cầu: Học sinh trung học.", { exact: true })).toBeVisible();
  } finally {
    await api(request, "PATCH", endpoint, { eligibility_rules: c.eligibility_rules });
    await api(page.request, "PATCH", "/api/me/profile", { study_year });
  }
});

test("submission details stay scoped to their round and out of the timeline", async ({ page }) => {
  await page.goto("/competitions/co-hoi-nhan-2-000-000-vnd-tai-cuoc-thi-viet-doc-mot-cuon-sach-hay-hieu-mot-net-van-hoa-do-2026");
  const timeline = page.getByRole("region", { name: "Thời gian" });
  await expect(timeline.getByText("Hạn nhận bài", { exact: true })).toBeVisible();
  await expect(timeline.getByText(/Đã qua|10 MB|tải tệp bài viết/)).toHaveCount(0);
  const submission = page.getByRole("region", { name: "Yêu cầu bài thi" });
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
