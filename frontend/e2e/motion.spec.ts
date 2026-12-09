import { expect, test } from "@playwright/test";

import { api, apiLogin } from "./helpers";

const startup = "/competitions/startup-challenge-2027";

test("watching shows at once, and goes back with the error when the server refuses", async ({ page }) => {
  await apiLogin(page.request, "minhanh@example.com");
  await api(page.request, "DELETE", "/api/competitions/startup-challenge-2027/watch").catch(() => undefined);
  await page.goto(startup);
  const watch = page.getByRole("button", { name: /theo dõi/i });
  await expect(watch).toHaveAttribute("aria-pressed", "false");

  // A slow server that then refuses: the press shows before any answer, and is undone when the refusal arrives.
  let release!: () => void;
  const answered = new Promise<void>((r) => (release = r));
  await page.route("**/api/competitions/startup-challenge-2027/watch", async (route) => {
    await answered;
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable", message: "Máy chủ đang bận." } }) });
  });
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "true", { timeout: 200 });
  await expect(watch).toBeEnabled(); // no spinner taking the button away; a second press is ignored until the answer
  release();
  await expect(watch).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Máy chủ đang bận.")).toBeVisible();
  await page.unroute("**/api/competitions/startup-challenge-2027/watch");

  // A real answer keeps the new state.
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Bạn sẽ nhận nhắc hạn")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /theo dõi/i })).toHaveAttribute("aria-pressed", "true");
  await api(page.request, "DELETE", "/api/competitions/startup-challenge-2027/watch");
});
