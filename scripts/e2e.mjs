#!/usr/bin/env node
// Run the Playwright suite against an isolated, reproducible stack:
//
//   npm run e2e                        rebuild the e2e database, build the web app, run every test
//   npm run e2e -- --no-build          reuse the last web build (frontend/.next-e2e)
//   npm run e2e -- -- --grep chat      anything after a second "--" goes to Playwright
//   npm run e2e -- --perf --out f.json  same stack, but run scripts/perf.mjs (page and API measurements) instead;
//                                      --latency 400 adds 400 ms to every API request (a distant database)
//                                      --no-posters hides source previews in the e2e copy (a before/after baseline)
//
// The database `conexus_e2e` is recreated on every run from the development database's competition corpus
// (pg_dump on the same local server), with every account and every user-generated row removed, then seeded
// with the dev fixtures. The development database and its demo data are never written to.
// The API (8020), a worker with the scheduler off, and a production build of the web app (3020) run with no LLM
// provider, no SMTP, no GitHub credentials and rate limits off, whatever backend/.env says.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.join(root, "backend");
const frontendDir = path.join(root, "frontend");
const isWin = process.platform === "win32";
const API_PORT = process.env.CONEXUS_E2E_API_PORT || "8020";
const WEB_PORT = process.env.CONEXUS_E2E_WEB_PORT || "3020";
const DB = "conexus_e2e";
const DIST = ".next-e2e";

const sep = process.argv.indexOf("--", 2);
const ownArgs = sep === -1 ? process.argv.slice(2) : process.argv.slice(2, sep);
const playwrightArgs = sep === -1 ? [] : process.argv.slice(sep + 1);
const noBuild = ownArgs.includes("--no-build");
const perf = ownArgs.includes("--perf");
const outIdx = ownArgs.indexOf("--out");
const perfOut = outIdx === -1 ? null : path.resolve(ownArgs[outIdx + 1]);
const latIdx = ownArgs.indexOf("--latency");
const addedLatency = latIdx === -1 ? "" : ownArgs[latIdx + 1]; // ms added to every API request (perf mode only)
// Perf only: hide source previews in the e2e copy, to measure the pages as they were before previews were shown
// (same build, data and conditions). Never touches the development database.
const noPosters = perf && ownArgs.includes("--no-posters");

const say = (m) => console.log(`[e2e] ${m}`);
function fail(m) {
  console.error(`[e2e] ${m}`);
  shutdown(1);
}

const python = [path.join(backendDir, ".venv", isWin ? "Scripts/python.exe" : "bin/python")];
const pyEnv = { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts, env: { ...process.env, ...(opts.env ?? {}) } });
  if (r.status !== 0) fail(`${[cmd, ...args].join(" ").slice(0, 160)} failed:\n${(r.stderr || r.stdout || "").slice(-2000)}`);
  return r.stdout;
}
const psql = (db, sql) =>
  run("docker", ["compose", "exec", "-T", "db", "psql", "-U", "conexus", "-d", db, "-v", "ON_ERROR_STOP=1", "-qAt", "-c", sql], { cwd: root });

// ------------------------------------------------------------------------------------------- database
// The e2e URL is derived from the configured development URL (same server, other database). It is passed to the
// child processes only and never printed.
const devUrl = run(python[0], ["-c", "from conexus.config import get_settings; print(get_settings().database_url)"], {
  cwd: backendDir,
  env: pyEnv,
}).trim();
const host = devUrl.split("@").pop().split("/")[0].replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
if (!["127.0.0.1", "localhost", "::1"].includes(host)) fail(`refusing to create ${DB} on non-local host ${host}`);
const e2eUrl = devUrl.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const devDb = devUrl.split("/").pop().split("?")[0];

say(`recreating ${DB} from the ${devDb} competition corpus…`);
psql("postgres", `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
psql("postgres", `CREATE DATABASE ${DB}`);
run("docker", ["compose", "exec", "-T", "db", "sh", "-c",
  `pg_dump -U conexus --no-owner --no-privileges -d ${devDb} | psql -q -v ON_ERROR_STOP=1 -U conexus -d ${DB} >/dev/null`], { cwd: root });
// Remove every account (personal rows cascade, as in account deletion) and everything users or jobs produced.
psql(DB, [
  "DELETE FROM team_messages", "DELETE FROM teams", "DELETE FROM users",
  "DELETE FROM jobs", "DELETE FROM email_outbox", "DELETE FROM audit_events", "DELETE FROM rate_limit_buckets",
].join("; "));
const e2eEnv = {
  ...pyEnv,
  CONEXUS_DATABASE_URL: e2eUrl,
  CONEXUS_ENV: "development",
  CONEXUS_LLM_PROVIDER: "none",
  CONEXUS_LLM_FALLBACK_PROVIDER: "none",
  CONEXUS_SMTP_HOST: "",
  CONEXUS_GITHUB_TOKEN: "",
  CONEXUS_GITHUB_OAUTH_CLIENT_ID: "",
  CONEXUS_GITHUB_OAUTH_CLIENT_SECRET: "",
  CONEXUS_GOOGLE_OAUTH_CLIENT_ID: "",
  CONEXUS_GOOGLE_OAUTH_CLIENT_SECRET: "",
  CONEXUS_RATE_LIMITS_ENABLED: "false",
  CONEXUS_SCHEDULER_ENABLED: "false",
  CONEXUS_PUBLIC_WEB_URL: `http://localhost:${WEB_PORT}`,
  ...(perf ? { CONEXUS_SERVER_TIMING: "true", CONEXUS_PERF_ADDED_LATENCY_MS: addedLatency } : {}),
};
run(python[0], ["-m", "alembic", "upgrade", "head"], { cwd: backendDir, env: e2eEnv });
run(python[0], ["-m", "conexus.cli", "seed"], { cwd: backendDir, env: e2eEnv });
run(python[0], ["-m", "conexus.cli", "dev-fixtures"], { cwd: backendDir, env: e2eEnv });
// Fixed competitions for tests that need a given shape of data (team size, eligibility groups, submission rounds),
// independent of what the local crawl found. Only ever written to the e2e database (the script checks).
// E2E_DROP_COMPETITIONS=<slug>,… removes those from this copy first (to check a corpus without them).
say(run(python[0], [path.join(frontendDir, "e2e", "fixtures", "competitions.py")], { cwd: backendDir, env: e2eEnv }).trim());
if (noPosters) {
  psql(DB, "UPDATE competitions SET image_rights = 'unreviewed', image_rights_basis = NULL WHERE image_rights = 'source_preview'");
  say("source previews hidden (--no-posters)");
}
say(`${psql(DB, "SELECT count(*) FROM competitions WHERE publication_state = 'published'").trim()} published competitions, ` +
  `${psql(DB, "SELECT count(*) FROM users").trim()} fixture accounts`);

// ------------------------------------------------------------------------------------------- processes
const children = new Map();
let stopping = false;
const apiLog = perf ? path.join(os.tmpdir(), `conexus-perf-api-${process.pid}.log`) : null;
function start(name, cmd, args, opts) {
  const child = spawn(cmd, args, { ...opts, env: { ...process.env, ...opts.env }, windowsHide: true, detached: !isWin });
  children.set(name, child);
  for (const s of [child.stdout, child.stderr]) {
    createInterface({ input: s }).on("line", (l) => {
      if (name === "api" && apiLog) fs.appendFileSync(apiLog, `${l}
`);
      if (process.env.E2E_VERBOSE || /Traceback|Error|error/.test(l)) console.log(`[${name}] ${l}`);
    });
  }
  child.on("exit", (code) => {
    children.delete(name);
    if (!stopping) fail(`${name} exited (code ${code})`);
  });
}
function shutdown(code) {
  stopping = true;
  for (const c of children.values()) {
    if (isWin) spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
    else try { process.kill(-c.pid, "SIGTERM"); } catch { /* gone */ }
  }
  process.exit(code);
}
process.on("SIGINT", () => shutdown(130));

const waitFor = (child) => new Promise((resolve) => child.on("exit", (status) => resolve({ status })));
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect({ host: "127.0.0.1", port: Number(port) });
  s.once("connect", () => (s.destroy(), resolve(true)));
  s.once("error", () => resolve(false));
});
for (const p of [API_PORT, WEB_PORT]) if (await portOpen(p)) fail(`port ${p} is in use`);

const webEnv = { CONEXUS_API_INTERNAL_URL: `http://127.0.0.1:${API_PORT}`, CONEXUS_NEXT_DIST_DIR: DIST, NO_COLOR: "1" };
if (!noBuild) {
  say("building the web app (production build)…");
  run(isWin ? "npx.cmd" : "npx", ["next", "build"], { cwd: frontendDir, env: webEnv, shell: isWin });
}
start("api", python[0], ["-m", "uvicorn", "conexus.main:app", "--host", "127.0.0.1", "--port", API_PORT, "--no-proxy-headers"], { cwd: backendDir, env: e2eEnv });
start("worker", python[0], ["-m", "conexus.worker"], { cwd: backendDir, env: e2eEnv });
start("web", `npx next start -p ${WEB_PORT} --hostname 127.0.0.1`, [], { cwd: frontendDir, env: webEnv, shell: true });

const until = Date.now() + 120_000;
for (const url of [`http://127.0.0.1:${API_PORT}/readyz`, `http://127.0.0.1:${WEB_PORT}/`]) {
  for (;;) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(10_000) })).status < 500) break;
    } catch { /* not up yet */ }
    if (Date.now() > until) fail(`${url} did not answer`);
    await new Promise((r) => setTimeout(r, 700));
  }
}
if (perf) {
  say("stack ready; measuring");
  // Asynchronous, so this process keeps draining the API's output (and writing the access log) meanwhile.
  const r = await waitFor(spawn(process.execPath, [path.join(root, "scripts", "perf.mjs")], {
    cwd: frontendDir,
    stdio: "inherit",
    env: {
      ...process.env,
      PERF_WEB: `http://localhost:${WEB_PORT}`,
      PERF_API: `http://127.0.0.1:${API_PORT}`,
      PERF_API_LOG: apiLog,
      PERF_OUT: perfOut ?? "",
      PW_CHANNEL: process.env.PW_CHANNEL ?? (isWin ? "msedge" : ""),
    },
  }));
  fs.rmSync(apiLog, { force: true });
  shutdown(r.status ?? 1);
}
say("stack ready; running Playwright");
const pw = await waitFor(spawn(isWin ? "npx.cmd" : "npx", ["playwright", "test", ...playwrightArgs], {
  cwd: frontendDir,
  stdio: "inherit",
  shell: isWin,
  env: { ...process.env, E2E_BASE_URL: `http://localhost:${WEB_PORT}`, PW_CHANNEL: process.env.PW_CHANNEL ?? (isWin ? "msedge" : "") },
}));
shutdown(pw.status ?? 1);
