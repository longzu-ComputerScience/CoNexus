import fs from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { api, staffLogin } from "./helpers";

const HOST = "https://qa-posters.example/";
const DIR = path.join(__dirname, "fixtures", "posters");

type Admin = { id: string; slug: string; image_record: { url: string | null } | null };

test("a cleared poster shows whole on the card and opens from the header; broken images keep the layout", async ({ page, browser }) => {
  await staffLogin(page.request, "admin@example.com");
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
    const stage = p.locator("#poster-stage");
    const toggle = p.getByRole("button", { name: "Xem poster" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Compact: the band above the title holds the poster, and nothing large is requested until it is opened.
    await expect(stage.getByRole("img", { name: "Ảnh thử nghiệm" })).toHaveCount(0);
    const title = p.getByRole("heading", { level: 1 });
    const compact = (await stage.boundingBox())!;
    const titleTop = (await title.boundingBox())!.y;
    await toggle.click();
    // One control in both states: focus stays on it while its name and state change.
    const collapse = p.getByRole("button", { name: "Thu gọn poster" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await expect(collapse).toBeFocused();
    await expect(stage.getByRole("img", { name: "Ảnh thử nghiệm" })).toBeVisible();
    // The poster opens in the header, above the title: the band grows and the title moves down by as much.
    const open = (await stage.boundingBox())!;
    expect(open.y).toBeCloseTo(compact.y, 0);
    expect(open.height).toBeGreaterThan(compact.height + 150);
    expect((await title.boundingBox())!.y - titleTop).toBeCloseTo(open.height - compact.height, 0);
    await expect(stage.getByRole("link", { name: "Mở ảnh gốc" })).toBeVisible();
    // Reduced motion: the poster fades in without growing (globals.css keeps colour and opacity transitions only).
    const moving = await stage.locator("figure").evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(moving).not.toMatch(/scale|translate|transform|all/);
    await p.keyboard.press("Escape");
    await expect(p.getByRole("button", { name: "Xem poster" })).toHaveAttribute("aria-expanded", "false");
    await expect(p.getByRole("button", { name: "Xem poster" })).toBeFocused();
    expect((await stage.boundingBox())!.height).toBeCloseTo(compact.height, 0);
    // The main actions stay right under the title.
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
    const after = (await card.boundingBox())?.height;
    if (before && after) expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
    await ctx.close();
  } finally {
    await api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, { image: null });
  }
});

/** For every visible text in the header's text area, the lowest contrast over any poster: the translucent surface
 *  composited over a black and over a white pixel, unless the text sits on its own opaque background. */
async function worstHeaderContrast(p: import("@playwright/test").Page) {
  return p.evaluate(() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return { rgb: [r, g, b], a: a / 255 };
    };
    const lum = (c: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const ratio = (x: number[], y: number[]) => {
      const [hi, lo] = [lum(x), lum(y)].sort((m, n) => n - m);
      return (hi + 0.05) / (lo + 0.05);
    };
    const out: { text: string; ratio: number; need: number }[] = [];
    for (const zone of document.querySelectorAll<HTMLElement>("[data-poster-text]")) {
      const z = rgba(getComputedStyle(zone).backgroundColor);
      const over = (k: number) => z.rgb.map((v) => v * z.a + k * (1 - z.a));
      const walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const el = node.parentElement!;
        if (!node.textContent?.trim() || !el.checkVisibility() || el.closest(".sr-only")) continue;
        let bgs = [over(0), over(255)];
        for (let e: HTMLElement | null = el; e && e !== zone; e = e.parentElement) {
          const c = rgba(getComputedStyle(e).backgroundColor);
          if (c.a === 1) { bgs = [c.rgb]; break; }
        }
        const style = getComputedStyle(el);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        out.push({ text: node.textContent.trim().slice(0, 40), ratio: Math.min(...bgs.map((bg) => ratio(rgba(style.color).rgb, bg))), need: large ? 3 : 4.5 });
      }
    }
    return out;
  });
}

test("header text keeps WCAG AA contrast over any poster, in light and dark", async ({ page, browser }) => {
  await staffLogin(page.request, "admin@example.com");
  const list = await api<{ items: { id: string; slug: string }[] }>(page.request, "GET", "/api/competitions?page_size=50&status=all");
  let target: Admin | null = null;
  for (const c of list.items) {
    const rec = await api<Admin>(page.request, "GET", `/api/admin/competitions/${c.id}`);
    if (!rec.image_record?.url) {
      target = { ...rec, slug: c.slug, id: c.id };
      break;
    }
  }
  test.skip(!target, "every competition has an image record; nothing safe to use");
  try {
    await api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, {
      image: { url: HOST + "portrait-busy.svg", alt: "Ảnh thử nghiệm", rights: "permission_granted", source_url: HOST + "README" },
    });
    for (const colorScheme of ["light", "dark"] as const) {
      const ctx = await browser.newContext({ colorScheme });
      await ctx.route(HOST + "**", (route) =>
        route.fulfill({ contentType: "image/svg+xml", body: fs.readFileSync(path.join(DIR, route.request().url().slice(HOST.length))) }),
      );
      const p = await ctx.newPage();
      await p.goto(`/competitions/${target!.slug}`);
      await p.getByRole("button", { name: "Xem poster" }).click();
      const texts = await worstHeaderContrast(p);
      expect(texts.length).toBeGreaterThan(3);
      const failing = texts.filter((t) => t.ratio < t.need);
      expect(failing, `${colorScheme}: ${JSON.stringify(failing)}`).toEqual([]);
      await ctx.close();
    }
  } finally {
    await api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, { image: null });
  }
});

test("a card's poster moves into the competition header, and not under reduced motion", async ({ page, browser }) => {
  await staffLogin(page.request, "admin@example.com");
  const list = await api<{ items: { id: string; slug: string }[] }>(page.request, "GET", "/api/competitions?page_size=50&status=all");
  let target: Admin | null = null;
  for (const c of list.items) {
    const rec = await api<Admin>(page.request, "GET", `/api/admin/competitions/${c.id}`);
    if (!rec.image_record?.url) {
      target = { ...rec, slug: c.slug, id: c.id };
      break;
    }
  }
  test.skip(!target, "every competition has an image record; nothing safe to use");
  try {
    await api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, {
      image: { url: HOST + "landscape-light.svg", alt: "Ảnh thử nghiệm", rights: "permission_granted", source_url: HOST + "README" },
    });
    for (const reducedMotion of ["no-preference", "reduce"] as const) {
      const ctx = await browser.newContext({ reducedMotion });
      await ctx.route(HOST + "**", (route) =>
        route.fulfill({ contentType: "image/svg+xml", body: fs.readFileSync(path.join(DIR, route.request().url().slice(HOST.length))) }),
      );
      // Record each view transition and how long its poster group animates.
      await ctx.addInitScript(() => {
        const w = window as unknown as { __vt: string[] };
        w.__vt = [];
        const start = document.startViewTransition?.bind(document);
        if (!start) return;
        document.startViewTransition = ((arg: Parameters<typeof start>[0]) => {
          const t = start(arg);
          t.ready.then(() => {
            const groups = document.getAnimations().filter((a) => String((a.effect as KeyframeEffect)?.pseudoElement).startsWith("::view-transition-group(poster-"));
            w.__vt.push(groups.map((a) => `${a.effect?.getTiming().duration}`).join(",") || "no-poster-animation");
          }).catch(() => w.__vt.push("skipped"));
          return t;
        }) as typeof document.startViewTransition;
      });
      const p = await ctx.newPage();
      await p.goto(`/?q=${encodeURIComponent(target!.slug.split("-").slice(0, 3).join(" "))}&status=all`);
      const link = p.locator(`article a.card-link[href="/competitions/${target!.slug}"]`);
      await link.hover(); // intent: the page is prefetched, so it renders in the same commit and the poster can move
      await p.waitForTimeout(400);
      await link.click();
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
      await p.waitForTimeout(500);
      const vt = await p.evaluate(() => (window as unknown as { __vt: string[] }).__vt);
      if (reducedMotion === "reduce") expect(vt.every((v) => v === "no-poster-animation" || v === "0" || v === "skipped")).toBe(true);
      else expect(vt).toContain("280");
      // Whatever the motion, focus is not lost to the transition and the header control works.
      await p.getByRole("button", { name: "Xem poster" }).click();
      await expect(p.getByRole("button", { name: "Thu gọn poster" })).toBeFocused();
      await ctx.close();
    }
  } finally {
    await api(page.request, "PATCH", `/api/admin/competitions/${target!.id}`, { image: null });
  }
});
