// Lab Core Web Vitals for key pages of a production build (`npm run build` + standalone server).
//
//   node scripts/web-vitals.mjs http://127.0.0.1:3011 [out.json]
//
// LAB numbers on one machine, not field data: LCP and CLS from PerformanceObserver; INP is approximated by the
// slowest Event Timing entry for one scripted interaction per page; TBT sums long-task time beyond 50 ms.
// Profiles: desktop (no throttling) and mobile (Pixel 7 viewport, 4x CPU slowdown, ~1.6 Mbps / 150 ms RTT).
import { writeFileSync } from "node:fs";
import { chromium, devices } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:3011";
const outPath = process.argv[3];
const RUNS = 3;

const api = await (await fetch(`${base}/api/competitions?status=all`)).json();
const slug = api.items[0].slug;
const pages = [
  {
    name: "discovery",
    path: "/",
    // Phones keep the filters behind a "Bộ lọc" toggle.
    interact: async (p) => {
      const toggle = p.getByRole("button", { name: "Bộ lọc" });
      if (await toggle.isVisible()) await toggle.click();
      await p.getByRole("button", { name: "Miễn phí" }).click();
    },
  },
  { name: "search", path: "/?q=cu%E1%BB%99c%20thi%20kh%E1%BB%9Fi%20nghi%E1%BB%87p", interact: null },
  { name: "competition hub", path: `/competitions/${slug}`, interact: async (p) => p.getByRole("button", { name: /^Nguồn của trường/ }).first().click() },
  { name: "data sources", path: "/about/data", interact: null },
  { name: "login", path: "/login", interact: async (p) => p.getByLabel("Email").fill("someone@example.com") },
];

const observe = () => {
  window.__v = { lcp: 0, cls: 0, tbt: 0, inp: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.tbt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.inp = Math.max(window.__v.inp, e.duration); }).observe({ type: "event", buffered: true, durationThreshold: 16 });
};

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const results = [];
for (const profile of ["desktop", "mobile"]) {
  for (const pg of pages) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const ctx = await browser.newContext(profile === "mobile" ? { ...devices["Pixel 7"] } : { viewport: { width: 1366, height: 860 } });
      const page = await ctx.newPage();
      await page.addInitScript(observe);
      if (profile === "mobile") {
        const cdp = await ctx.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
      }
      await page.goto(base + pg.path, { waitUntil: "networkidle" });
      if (pg.interact) { await pg.interact(page); await page.waitForTimeout(400); }
      // LCP is final once the user interacts or the page is hidden; read it after the interaction.
      runs.push(await page.evaluate(() => window.__v));
      await ctx.close();
    }
    const r = { profile, page: pg.name, lcp_ms: Math.round(median(runs.map((x) => x.lcp))), cls: +median(runs.map((x) => x.cls)).toFixed(3), tbt_ms: Math.round(median(runs.map((x) => x.tbt))), inp_ms: pg.interact ? Math.round(median(runs.map((x) => x.inp))) : null };
    results.push(r);
    console.log(`${profile.padEnd(8)} ${pg.name.padEnd(16)} LCP ${String(r.lcp_ms).padStart(5)} ms  CLS ${r.cls.toFixed(3)}  TBT ${String(r.tbt_ms).padStart(4)} ms  INP~ ${r.inp_ms ?? "-"} ms`);
  }
}
await browser.close();
if (outPath) writeFileSync(outPath, JSON.stringify({ base, runs_per_page: RUNS, results }, null, 2));
