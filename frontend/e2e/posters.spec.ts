import fs from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { api, apiLogin } from "./helpers";

const HOST = "https://qa-posters.example/";
const DIR = path.join(__dirname, "fixtures", "posters");

type Admin = { id: string; slug: string; image_record: { url: string | null } | null };

test("a cleared poster shows whole on the card and opens from the header; broken images keep the layout", async ({ page, browser }) => {
  await apiLogin(page.request, "admin@example.com");
  const list = await api<{ items: { id: string; slug: string }[] }>(page.request, "GET", "/api/competitions?page_size=50&status=all");
  // Only a competition with no image record at all, so removing the test poster restores it exactly.
  let target: Admin | null = null;
  for (const c of list.items) {
    const rec = await api<Admin>(page.request, "GET", `/api/admin/competitions/${c.id}`);
    if (!rec.image_record?.url) {
      target = { ...rec, slug: c.slug, id: c.id };
      break;
    }
  }
  test.skip(!target, "every competition has an image record; nothing safe to use");
  const set = (file: string) =>
    api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, {
      image: { url: HOST + file, alt: "Ảnh thử nghiệm", rights: "permission_granted", source_url: HOST + "README" },
    });
  try {
    await set("portrait-dark.svg");
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    await ctx.route(HOST + "**", (route) => {
      const file = path.join(DIR, route.request().url().slice(HOST.length));
      return fs.existsSync(file) ? route.fulfill({ contentType: "image/svg+xml", body: fs.readFileSync(file) }) : route.fulfill({ status: 404, body: "" });
    });
    const p = await ctx.newPage();
    await p.goto(`/competitions/${target!.slug}`);
    const toggle = p.getByRole("button", { name: "Xem poster" }).first();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(p.locator("#poster-panel")).toHaveAttribute("inert", "");
    await expect(p.locator("#poster-panel img")).toHaveCount(0);
    await toggle.click();
    await expect(p.getByRole("button", { name: "Thu gọn poster" }).first()).toHaveAttribute("aria-expanded", "true");
    await expect(p.getByRole("figure", { name: "Poster cuộc thi" }).getByRole("img", { name: "Ảnh thử nghiệm" })).toBeVisible();
    // Reduced motion: the panel opens without a transition.
    // (globals.css shortens every transition to 0.01 ms under prefers-reduced-motion)
    expect(parseFloat(await p.locator("#poster-panel").evaluate((el) => getComputedStyle(el).transitionDuration))).toBeLessThan(0.01);
    await p.keyboard.press("Escape");
    await expect(p.getByRole("button", { name: "Xem poster" }).first()).toHaveAttribute("aria-expanded", "false");
    // The main actions stay right under the title, above the poster panel.
    await expect(p.getByRole("button", { name: /Theo dõi/ })).toBeInViewport();

    // A broken image leaves its frame in place: the card's height does not change.
    await set("portrait-dark.svg");
    await p.goto(`/?q=${encodeURIComponent(target!.slug.split("-").slice(0, 3).join(" "))}&status=all`);
    const card = p.locator("article", { has: p.locator(`a[href="/competitions/${target!.slug}"]`) });
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByRole("img", { name: "Ảnh thử nghiệm" })).toBeVisible();
    const before = (await card.boundingBox())?.height;
    await set("missing.svg");
    const failedImage = p.waitForResponse((r) => r.url() === HOST + "missing.svg" && r.status() === 404);
    await p.reload();
    await card.scrollIntoViewIfNeeded();
    await failedImage;
    await expect(card.getByRole("img", { name: "Ảnh thử nghiệm" })).toHaveCount(0);
    await expect(card.getByText("Ảnh chưa tải được")).toBeVisible();
    const after = (await card.boundingBox())?.height;
    if (before && after) expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
    await ctx.close();
  } finally {
    await api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, { image: null });
  }
});
