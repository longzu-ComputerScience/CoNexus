import { expect, test } from "@playwright/test";

import { login } from "./helpers";

test("a Facebook link asks for the post's text and stays with it for the moderator", async ({ page }) => {
  await login(page, "giabao@example.com");
  await page.goto("/submit");
  const post = "https://www.facebook.com/clb.example/posts/1";
  await page.getByLabel("Liên kết tới thông báo").fill(post);
  await expect(page.getByText("CoNexus không tự đọc Facebook")).toBeVisible();
  await page.getByLabel("Nội dung thông báo").fill(
    "Cuộc thi lập trình dành cho sinh viên toàn quốc, hạn đăng ký 30/01/2027, đội từ 2 đến 4 người, nộp bài trực tuyến.",
  );
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/submissions") && r.method() === "POST");
  await page.getByRole("button", { name: "Gửi", exact: true }).click();
  expect((await sent).postDataJSON()).toMatchObject({ posted_at: post });
  await expect(page.getByRole("heading", { name: "Bạn đã gửi" })).toBeVisible();
});
