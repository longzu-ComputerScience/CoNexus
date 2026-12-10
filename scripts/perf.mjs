#!/usr/bin/env node
// Page and API measurements for the competition pages. Run through `npm run e2e -- --perf [--out file.json]`,
// which starts the isolated stack (production web build, API with CONEXUS_SERVER_TIMING) and sets:
//   PERF_WEB, PERF_API  base URLs;  PERF_API_LOG  the API access log (to count API calls per page render).
// Numbers are lab measurements on one machine: compare runs with each other, not with field data.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "frontend", "package.json"));
const { chromium } = require("@playwright/test");

const WEB = process.env.PERF_WEB;
const API = process.env.PERF_API;
const LOG = process.env.PERF_API_LOG;
const RUNS = Number(process.env.PERF_RUNS || 20);
const H = { "X-Requested-With": "conexus", "content-type": "application/json" };

const q = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const stat = (xs) => ({ p50: +q(xs, 50).toFixed(1), p95: +q(xs, 95).toFixed(1), n: xs.length });
const now = () => performance.now();

async function login(email) {
  const r = await fetch(`${API}/api/auth/login`, { method: "POST", headers: H, body: JSON.stringify({ email, password: "conexus-dev-2026" }) });
  if (!r.ok) throw new Error(`login ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

const list = await (await fetch(`${API}/api/competitions?page_size=50`)).json();
const slugs = list.items.slice(0, 5).map((c) => c.slug);
const cookie = await login("ngochan@example.com");
const out = { measured_at: new Date().toISOString(), runs: RUNS, slugs };

// --- API calls made by one server render of a detail page (metadata + page), read from the access log
async function apiCallsPerRender(slug, headers = {}) {
  const before = fs.readFileSync(LOG, "utf8").length;
  await (await fetch(`${WEB}/competitions/${slug}`, { headers })).text();
  await new Promise((r) => setTimeout(r, 300));
  const added = fs.readFileSync(LOG, "utf8").slice(before);
  return (added.match(/perf GET \/api\/\S+/g) ?? []).map((l) => l.slice(9));
}
out.api_calls_per_render = {
  anonymous: await apiCallsPerRender(slugs[1]),
  signed_in: await apiCallsPerRender(slugs[2], { cookie }),
};

// --- API: latency, SQL statements, payload
async function apiStats(headers) {
  const lat = [], queries = [], bytes = [];
  for (let i = 0; i < RUNS; i++) {
    const slug = slugs[i % slugs.length];
    const t = now();
    const r = await fetch(`${API}/api/competitions/${slug}`, { headers });
    const body = await r.arrayBuffer();
    lat.push(now() - t);
    queries.push(Number(r.headers.get("x-query-count")));
    bytes.push(body.byteLength);
  }
  return { latency_ms: stat(lat), sql_statements: stat(queries), payload_bytes: stat(bytes) };
}
out.api_detail = { anonymous: await apiStats({}), signed_in: await apiStats({ cookie }) };

// --- Signed-in reads behind the personal pages: latency, SQL statements, payload (fixture student)
async function endpointStats(path, headers) {
  const lat = [], queries = [], bytes = [];
  for (let i = 0; i < RUNS; i++) {
    const t = now();
    const r = await fetch(`${API}${path}`, { headers });
    const body = await r.arrayBuffer();
    lat.push(now() - t);
    if (!r.ok) throw new Error(`${path} ${r.status}`);
    queries.push(Number(r.headers.get("x-query-count")));
    bytes.push(body.byteLength);
  }
  return { latency_ms: stat(lat), sql_statements: stat(queries), payload_bytes: stat(bytes) };
}
out.api_signed_in = {};
for (const p of ["/api/auth/me", "/api/me/teams", "/api/me/applications", "/api/me/interests", "/api/me/skills", "/api/me/graph", "/api/me/projects", "/api/me/profile/suggestions", "/api/me/notifications?limit=20"]) {
  out.api_signed_in[p] = await endpointStats(p, { cookie });
}

// --- Server render: time to first byte and full HTML, anonymous and signed in
async function ssrStats(headers) {
  const ttfb = [], total = [], bytes = [];
  for (let i = 0; i < RUNS; i++) {
    const t = now();
    const r = await fetch(`${WEB}/competitions/${slugs[i % slugs.length]}`, { headers });
    ttfb.push(now() - t);
    const html = await r.arrayBuffer();
    total.push(now() - t);
    bytes.push(html.byteLength);
  }
  return { ttfb_ms: stat(ttfb), html_ms: stat(total), html_bytes: stat(bytes) };
}
out.ssr_detail = { anonymous: await ssrStats({}), signed_in: await ssrStats({ cookie }) };

// --- Browser: cold load vitals and client-side navigation from the list
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const VITALS = () => {
  window.__v = { lcp: 0, cls: 0, inp: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.inp = Math.max(window.__v.inp, e.duration); }).observe({ type: "event", buffered: true, durationThreshold: 16 });
};
async function coldLoads(signedIn) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  if (signedIn) await ctx.addCookies(cookie.split("; ").map((c) => { const [name, value] = c.split("="); return { name, value, url: WEB }; }));
  const lcp = [], cls = [], ttfb = [], js = [];
  for (let i = 0; i < Math.min(RUNS, 10); i++) {
    const page = await ctx.newPage();
    await page.addInitScript(VITALS);
    await page.goto(`${WEB}/competitions/${slugs[i % slugs.length]}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const scripts = performance.getEntriesByType("resource").filter((e) => e.initiatorType === "script" || e.name.endsWith(".js"));
      return { ...window.__v, ttfb: nav.responseStart, js: scripts.reduce((a, e) => a + (e.encodedBodySize || 0), 0) };
    });
    lcp.push(r.lcp); cls.push(r.cls); ttfb.push(r.ttfb); js.push(r.js);
    await page.close();
  }
  await ctx.close();
  return { lcp_ms: stat(lcp), cls: { p50: +q(cls, 50).toFixed(3), p95: +q(cls, 95).toFixed(3) }, nav_ttfb_ms: stat(ttfb), js_bytes_compressed: stat(js) };
}
out.browser_cold = { anonymous: await coldLoads(false), signed_in: await coldLoads(true) };

// Personal pages and Discover, cold, signed in: when the page's data has arrived (last /api/ response), vitals,
// script bytes and request counts. Shows what each page costs to open and what code every page carries.
async function personalCold(route) {
  const ready = [], lcp = [], cls = [], js = [], apiN = [], longTasks = [];
  for (let i = 0; i < Math.min(RUNS, 8); i++) {
    // A new context each time: an empty cache, so script bytes are what a first visit downloads.
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    await ctx.addCookies(cookie.split("; ").map((c) => { const [name, value] = c.split("="); return { name, value, url: WEB }; }));
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__v = { lcp: 0, cls: 0, long: 0 };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.long += e.duration - 50; }).observe({ type: "longtask", buffered: true });
    });
    await page.goto(`${WEB}${route}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const res = performance.getEntriesByType("resource");
      const api = res.filter((e) => { const p = new URL(e.name).pathname; return p.startsWith("/api/") && !p.includes("/poster/"); });
      const scripts = res.filter((e) => e.initiatorType === "script" || e.name.endsWith(".js"));
      return { ...window.__v, ready: api.reduce((a, e) => Math.max(a, e.responseEnd), 0), apiN: api.length, js: scripts.reduce((a, e) => a + (e.encodedBodySize || 0), 0) };
    });
    ready.push(r.ready); lcp.push(r.lcp); cls.push(r.cls); js.push(r.js); apiN.push(r.apiN); longTasks.push(r.long);
    await ctx.close();
  }
  return {
    data_ready_ms: stat(ready), lcp_ms: stat(lcp), cls: { p50: +q(cls, 50).toFixed(3), p95: +q(cls, 95).toFixed(3) },
    js_bytes_compressed: stat(js), api_requests: stat(apiN), long_task_ms_over_50: stat(longTasks),
  };
}
out.personal_cold = {};
for (const route of ["/", "/me/teams", "/me/skills", "/me/invitations", "/assistant"]) out.personal_cold[route] = await personalCold(route);

// Discover, cold, anonymous, on a laptop and a phone viewport: vitals, image bytes and request counts (posters are
// the images on this page; cards load the small copy only).
async function discoverCold(viewport, dpr) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  const lcp = [], cls = [], imgBytes = [], imgCount = [], requests = [], lcpIsImage = [];
  for (let i = 0; i < Math.min(RUNS, 10); i++) {
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__v = { lcp: 0, cls: 0, lcpEl: "" };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__v.lcp = e.startTime; window.__v.lcpEl = e.element?.tagName ?? ""; } }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(`${WEB}/`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const res = performance.getEntriesByType("resource");
      const imgs = res.filter((e) => e.initiatorType === "img");
      return { ...window.__v, img: imgs.reduce((a, e) => a + (e.encodedBodySize || 0), 0), imgN: imgs.length, n: res.length + 1 };
    });
    lcp.push(r.lcp); cls.push(r.cls); imgBytes.push(r.img); imgCount.push(r.imgN); requests.push(r.n); lcpIsImage.push(r.lcpEl === "IMG" ? 1 : 0);
    await page.close();
  }
  await ctx.close();
  return {
    lcp_ms: stat(lcp), cls: { p50: +q(cls, 50).toFixed(3), p95: +q(cls, 95).toFixed(3) },
    image_bytes: stat(imgBytes), image_requests: stat(imgCount), requests: stat(requests),
    lcp_element_is_image_share: +(lcpIsImage.reduce((a, b) => a + b, 0) / lcpIsImage.length).toFixed(2),
  };
}
out.discover_cold = {
  laptop: await discoverCold({ width: 1366, height: 860 }, 1),
  phone: await discoverCold({ width: 390, height: 844 }, 3),
};

// Client navigation: click a card on the list; time to the first visible change (URL or loading state) and to the
// detail heading. Then the largest event duration of a click on the page (an INP proxy).
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const feedback = [], heading = [], inp = [];
  let navCalls = [];
  for (let i = 0; i < Math.min(RUNS, 10); i++) {
    const page = await ctx.newPage();
    await page.addInitScript(VITALS);
    await page.goto(`${WEB}/`, { waitUntil: "networkidle" });
    const link = page.locator('a[href^="/competitions/"]').nth(i % 5);
    const href = await link.getAttribute("href");
    const logBefore = fs.readFileSync(LOG, "utf8").length;
    const t = await page.evaluate(() => performance.now());
    const clickWall = Date.now();
    await link.click();
    const fb = await page.evaluate(async (href) => {
      const t0 = performance.now();
      for (;;) {
        if (location.pathname === href || document.querySelector('[aria-busy="true"], [data-loading]')) return performance.now();
        await new Promise((r) => requestAnimationFrame(r));
        if (performance.now() - t0 > 15000) return performance.now();
      }
    }, decodeURI(href));
    // The real page, not a loading skeleton: the key facts exist only once the data has arrived.
    await page.locator('[aria-label="Thông tin chính"]').waitFor();
    const h = await page.evaluate(() => performance.now());
    feedback.push(fb - t); heading.push(h - t);
    if (i === 0) {
      await page.waitForTimeout(1500); // let the API's last log lines reach the file
      // Each API log line carries its completion time; relative to the click it shows where the wait is.
      const lines = fs.readFileSync(LOG, "utf8").slice(logBefore).split("\n").filter((l) => l.includes("perf GET /api/"));
      navCalls = lines.map((l) => {
        const [, d, ms] = l.match(/^(\S+ \S+),(\d{3})/) ?? [];
        const done = d ? new Date(`${d.replace(" ", "T")}.${ms}`).getTime() - clickWall : null;
        return { path: l.split("perf GET ")[1].split(" ")[0], completed_ms_after_click: done };
      });
    }
    await page.evaluate(() => { window.__v.inp = 0; });
    const tab = page.getByRole("tab").first();
    if (await tab.count()) { await tab.click(); await page.waitForTimeout(200); inp.push(await page.evaluate(() => window.__v.inp)); }
    await page.close();
  }
  await ctx.close();
  out.client_navigation = { api_calls_first_click: navCalls, to_feedback_ms: stat(feedback), to_content_ms: stat(heading), tab_click_event_ms: inp.length ? stat(inp) : null };
}

// The same click after the pointer has rested on the card for 300 ms, as it does before most real clicks (a
// Playwright click alone moves and presses at once). Shows what work done on hover saves after the click.
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const heading = [];
  for (let i = 0; i < Math.min(RUNS, 10); i++) {
    const page = await ctx.newPage();
    await page.goto(`${WEB}/`, { waitUntil: "networkidle" });
    const link = page.locator('a[href^="/competitions/"]').nth(i % 5);
    await link.hover();
    await page.waitForTimeout(300);
    const t = await page.evaluate(() => performance.now());
    await link.click();
    await page.locator('[aria-label="Thông tin chính"]').waitFor();
    heading.push((await page.evaluate(() => performance.now())) - t);
    await page.close();
  }
  await ctx.close();
  out.client_navigation_after_hover = { to_content_ms: stat(heading) };
}
await browser.close();

console.log(JSON.stringify(out, null, 2));
if (process.env.PERF_OUT) fs.writeFileSync(process.env.PERF_OUT, JSON.stringify(out, null, 2));
