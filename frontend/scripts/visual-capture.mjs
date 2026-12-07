// Full-page screenshots of competition detail pages for visual review (before/after a UI change).
//
//   node scripts/visual-capture.mjs <base-url> <out-dir> <slug> [slug...]
//
// Each slug is captured on desktop (1280 wide) and mobile (Pixel 7), light and dark colour scheme, anonymous and
// signed in as the dev fixture student (python -m conexus.cli dev-fixtures). Read-only: it only opens pages, plus
// one login. CAPTURE_BROWSER_CHANNEL=msedge uses the installed Edge instead of Playwright's Chromium.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices } from "@playwright/test";

const [base, outDir, ...slugs] = process.argv.slice(2);
if (!base || !outDir || slugs.length === 0) {
  console.error("usage: node scripts/visual-capture.mjs <base-url> <out-dir> <slug> [slug...]");
  process.exit(2);
}
const EMAIL = process.env.CAPTURE_EMAIL ?? "minhanh@example.com";
const PASSWORD = process.env.CAPTURE_PASSWORD ?? "conexus-dev-2026";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: process.env.CAPTURE_BROWSER_CHANNEL || undefined });
const viewports = {
  desktop: { viewport: { width: 1280, height: 900 } },
  mobile: devices["Pixel 7"],
};
// One login for the whole run (the API rate-limits logins); every signed-in context reuses its cookies.
const session = await (async () => {
  const ctx = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Mật khẩu").fill(PASSWORD);
  const done = page.waitForResponse((r) => r.url().includes("/api/auth/login"));
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  const res = await done;
  if (!res.ok()) throw new Error(`login failed: ${res.status()} ${await res.text()}`);
  const state = await ctx.storageState();
  await ctx.close();
  return state;
})();
const written = [];
for (const signedIn of [false, true]) {
  for (const [device, opts] of Object.entries(viewports)) {
    for (const scheme of ["light", "dark"]) {
      const ctx = await browser.newContext({
        ...opts,
        colorScheme: scheme,
        baseURL: base,
        locale: "vi-VN",
        storageState: signedIn ? session : undefined,
      });
      const page = await ctx.newPage();
      for (const slug of slugs) {
        await page.goto(`/competitions/${slug}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(400);
        const file = join(outDir, `${slug}.${device}.${scheme}.${signedIn ? "signed-in" : "anon"}.png`);
        await page.screenshot({ path: file, fullPage: true });
        written.push(file);
      }
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`${written.length} screenshots in ${outDir}`);
