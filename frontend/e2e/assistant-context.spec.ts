import { expect, type Page, test } from "@playwright/test";

import { login } from "./helpers";

// Every request the page makes to our API, so a flow can say exactly what it cost.
function count(page: Page) {
  const seen: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) seen.push(u.pathname);
  });
  return { of: (part: string) => seen.filter((p) => p.includes(part)).length, all: seen };
}

const launcher = (page: Page) => page.locator("button.launcher");
const hint = (page: Page) => page.locator("[data-ask-hint]");

async function carryTo(page: Page, x: number, y: number) {
  const b = (await launcher(page).boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 20 });
}

test("put down on a competition the assistant says how it fits the student, with one request and no model; elsewhere it goes to its edge", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "giabao@example.com");
  await page.goto("/");
  const card = page.locator("article[data-ask]").filter({ hasText: /Đang mở|Sắp hết hạn/ }).first();
  const name = (await card.getByRole("heading").textContent())!.trim();
  await card.scrollIntoViewIfNeeded();
  const c = (await card.boundingBox())!;
  const calls = count(page);

  // Carried across the page: what it can be put down on is marked, and nothing is requested, wherever it goes.
  await carryTo(page, c.x + c.width / 2, c.y + 120);
  await expect(page.locator(".ask-ring")).toBeVisible();
  await expect(launcher(page).locator(".buddy")).toHaveAttribute("data-mood", "curious");
  await expect(launcher(page).locator("[data-launcher-tip]")).toContainText("Thả ra để xem");
  await page.mouse.move(c.x + c.width / 2, c.y + 180, { steps: 30 });
  expect(calls.of("/glance") + calls.of("/assistant/chat")).toBe(0);

  await page.mouse.up();
  await expect(hint(page)).toContainText(name);
  await expect(hint(page)).toContainText(/đủ điều kiện|chưa đáp ứng|Chưa chắc/i);
  await expect(page.locator(".ask-ring")).toHaveCount(0);
  expect(calls.of("/glance")).toBe(1);
  expect(calls.of("/assistant/chat")).toBe(0);
  // Whole on the screen, beside the character and not over it.
  const h = (await hint(page).boundingBox())!;
  const l = (await launcher(page).boundingBox())!;
  expect(h.x >= 0 && h.y >= 0 && h.x + h.width <= 1440 && h.y + h.height <= 900).toBe(true);
  expect(h.x >= l.x + l.width || h.x + h.width <= l.x).toBe(true);

  // Escape sends it home; the same card again asks our API nothing more.
  await page.keyboard.press("Escape");
  await expect(hint(page)).toBeHidden();
  await expect.poll(async () => Math.round(1440 - (await launcher(page).boundingBox())!.x - l.width)).toBe(16);
  await carryTo(page, c.x + c.width / 2, c.y + 120);
  await expect(page.locator(".ask-ring")).toBeVisible();
  await page.mouse.up();
  await expect(hint(page)).toContainText(/đủ điều kiện|chưa đáp ứng|Chưa chắc/i);
  expect(calls.of("/glance")).toBe(1);

  // A question is asked only when it is pressed, about that competition.
  const chat = page.waitForRequest("**/api/assistant/chat");
  await hint(page).getByRole("button", { name: "Xét kỹ điều kiện" }).click();
  expect((await chat).postDataJSON().context).toMatchObject({ kind: "competition" });
  const panel = page.getByRole("dialog", { name: "Trợ lý CoNexus" });
  await expect(panel).toContainText(name);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  // Thrown over the cards to the edge, it just rests there.
  await carryTo(page, 60, 500);
  await page.mouse.up();
  await expect(launcher(page)).toHaveAttribute("data-side", "left");
  await expect(hint(page)).toHaveCount(0);
});

test("without dragging: arrow keys point, Enter asks, Escape stops; the panel's button lets a press choose", async ({ page }) => {
  await page.goto("/");
  await launcher(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".ask-ring")).toBeVisible();
  const first = await launcher(page).locator("[data-launcher-tip]").textContent();
  await page.keyboard.press("ArrowRight");
  await expect(launcher(page).locator("[data-launcher-tip]")).not.toHaveText(first!);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ask-ring")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(hint(page)).toBeVisible();
  await expect(hint(page).getByRole("button", { name: "Đóng" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(hint(page)).toHaveCount(0);
  await expect(launcher(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "Trợ lý CoNexus" }).getByRole("button", { name: "Chỉ vào một mục trên trang để hỏi" }).click();
  const card = page.locator("article[data-ask]").first();
  const name = (await card.getByRole("heading").textContent())!.trim();
  await card.click();
  await expect(hint(page)).toContainText(name);
  await expect(page).toHaveURL(/\/$/); // chosen, not opened
  // It closes with a press elsewhere, and what was pressed still works.
  await page.getByRole("heading", { level: 1 }).click();
  await expect(hint(page)).toHaveCount(0);
});

test("a role, a skill and a filter say what they know about the student without a model", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "giabao@example.com");
  const calls = count(page);
  await page.goto("/me/skills");
  const node = page.locator(".react-flow__node-skill [data-ask]").first();
  await expect(node).toBeVisible();
  await page.waitForTimeout(800); // the map's entrance
  const n = (await node.boundingBox())!;
  await carryTo(page, n.x + n.width / 2, n.y + n.height / 2);
  await expect(page.locator(".ask-ring")).toBeVisible();
  await page.mouse.up();
  await expect(hint(page)).toContainText(/Dùng trong|Chưa gắn với dự án nào/);
  expect(calls.of("/assistant/chat")).toBe(0);
  // Another page: what it told about is gone, and it is back on its edge.
  await page.getByRole("link", { name: "Cuộc thi", exact: true }).first().click();
  await expect(hint(page)).toHaveCount(0);
});
