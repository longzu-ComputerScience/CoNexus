#!/usr/bin/env node
// Start the local CoNexus stack in one terminal: Postgres (docker compose), migrations, API, worker and web.
//
//   npm run dev:all                      everything
//   npm run dev:all -- --no-worker       without the job worker / scheduler (no background crawling)
//   npm run dev:all -- --reload          API restarts on code changes (uvicorn --reload)
//   node scripts/dev-all.mjs --only=api  a subset: any of api, worker, web
//   --no-db                              do not start the Postgres container (use your own database)
//
// Ports come from CONEXUS_WEB_PORT (3010), CONEXUS_API_PORT (8010) and CONEXUS_DB_PORT (5433). Ctrl+C stops
// everything; if one service exits, the others are stopped too. No dependencies: Node.js 20+ only.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.join(root, "backend");
const frontendDir = path.join(root, "frontend");
const isWin = process.platform === "win32";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const onlyArg = argv.find((a) => a.startsWith("--only="));
const services = onlyArg
  ? onlyArg.slice("--only=".length).split(",").map((s) => s.trim()).filter(Boolean)
  : ["api", "worker", "web"].filter((s) => !(s === "worker" && flag("no-worker")));
for (const s of services) if (!["api", "worker", "web"].includes(s)) fail(`unknown service "${s}" (use api, worker, web)`);

const API_PORT = process.env.CONEXUS_API_PORT || "8010";
const WEB_PORT = process.env.CONEXUS_WEB_PORT || "3010";
const DB_PORT = process.env.CONEXUS_DB_PORT || "5433";

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const TAGS = { db: "34", api: "36", worker: "35", web: "32", dev: "33" };
const tag = (name) => paint(TAGS[name] ?? "37", `[${name}]`.padEnd(8));
const say = (msg) => console.log(`${tag("dev")} ${msg}`);

function fail(msg) {
  console.error(`${tag("dev")} ${paint("31", msg)}`);
  process.exit(1);
}

// ------------------------------------------------------------------------------------------- prerequisites
function pythonCommand() {
  const venvPython = path.join(backendDir, ".venv", isWin ? "Scripts/python.exe" : "bin/python");
  if (existsSync(venvPython)) return [venvPython];
  if (spawnSync("uv", ["--version"], { stdio: "ignore" }).status === 0) return ["uv", "run", "python"];
  fail("backend environment not found. Run once: cd backend && uv sync --extra embeddings");
}

function portOpen(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port: Number(port) });
    sock.setTimeout(800);
    sock.once("connect", () => (sock.destroy(), resolve(true)));
    sock.once("timeout", () => (sock.destroy(), resolve(false)));
    sock.once("error", () => resolve(false));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------- processes
const children = new Map(); // name -> ChildProcess
let shuttingDown = false;

function pipe(name, stream) {
  createInterface({ input: stream }).on("line", (line) => console.log(`${tag(name)} ${line}`));
}

function start(name, cmd, args, { cwd, env = {}, shell = false }) {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    shell,
    // POSIX: own process group so the whole tree can be signalled; Windows uses taskkill /T instead.
    detached: !isWin,
    windowsHide: true,
  });
  children.set(name, child);
  pipe(name, child.stdout);
  pipe(name, child.stderr);
  child.on("exit", (code, signal) => {
    children.delete(name);
    if (shuttingDown) return;
    say(paint("31", `${name} exited (${signal ?? `code ${code}`}); stopping the other services`));
    shutdown(Number.isInteger(code) && code > 0 && code < 256 ? code : 1);
  });
  return child;
}

function killTree(child) {
  if (child.exitCode !== null) return;
  if (isWin) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  say("stopping…");
  for (const child of children.values()) killTree(child);
  const deadline = Date.now() + 5000;
  while (children.size && Date.now() < deadline) await sleep(100);
  if (!isWin) for (const child of children.values()) try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

// ------------------------------------------------------------------------------------------- run
const needsBackend = services.includes("api") || services.includes("worker");
const python = needsBackend ? pythonCommand() : null;
if (services.includes("web") && !existsSync(path.join(frontendDir, "node_modules", "next"))) {
  fail("frontend dependencies missing. Run once: cd frontend && npm ci");
}
for (const [name, port] of [["api", API_PORT], ["web", WEB_PORT]]) {
  if (services.includes(name) && (await portOpen(port))) {
    fail(`port ${port} for ${name} is already in use. Stop that process or set CONEXUS_${name.toUpperCase()}_PORT.`);
  }
}

if (needsBackend) {
  if (!flag("no-db") && !(await portOpen(DB_PORT))) {
    say(`starting Postgres (docker compose, port ${DB_PORT})…`);
    const up = spawnSync("docker", ["compose", "up", "-d", "db"], { cwd: root, stdio: "inherit" });
    if (up.status !== 0) fail("could not start the database container. Is Docker running? (or pass --no-db)");
  }
  // Retry: the container accepts connections a moment before Postgres is ready.
  say("applying database migrations…");
  let migrated = false;
  for (let attempt = 1; attempt <= 20 && !migrated; attempt++) {
    const r = spawnSync(python[0], [...python.slice(1), "-m", "alembic", "upgrade", "head"], {
      cwd: backendDir,
      encoding: "utf8",
      env: { ...process.env, PYTHONUTF8: "1" },
    });
    migrated = r.status === 0;
    if (!migrated) {
      if (attempt === 20) {
        process.stderr.write(r.stderr ?? "");
        fail("migrations failed (see the error above). Check CONEXUS_DATABASE_URL in backend/.env.");
      }
      await sleep(1500);
    }
  }
}

const pyEnv = { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" };
if (services.includes("api")) {
  const reload = flag("reload") ? ["--reload"] : [];
  start("api", python[0], [...python.slice(1), "-m", "uvicorn", "conexus.main:app", "--host", "127.0.0.1",
    "--port", API_PORT, "--no-proxy-headers", ...reload], { cwd: backendDir, env: pyEnv });
}
if (services.includes("worker")) {
  start("worker", python[0], [...python.slice(1), "-m", "conexus.worker"], { cwd: backendDir, env: pyEnv });
}
if (services.includes("web")) {
  // npm is a .cmd shim on Windows, so it needs a shell; the command is a fixed string (no user input).
  start("web", `npm run dev -- -p ${WEB_PORT}`, [], {
    cwd: frontendDir,
    shell: true,
    // Next.js enables colour whenever FORCE_COLOR exists, whatever its value, so use NO_COLOR to turn it off.
    env: { ...(color ? { FORCE_COLOR: "1" } : { NO_COLOR: "1" }), CONEXUS_API_INTERNAL_URL: `http://127.0.0.1:${API_PORT}` },
  });
}

// Announce when everything answers.
const checks = [];
if (services.includes("api")) checks.push(["API", `http://127.0.0.1:${API_PORT}/readyz`]);
if (services.includes("web")) checks.push(["web", `http://127.0.0.1:${WEB_PORT}/`]);
const pending = new Set(checks.map(([n]) => n));
const startedAt = Date.now();
while (pending.size && !shuttingDown && Date.now() - startedAt < 180_000) {
  for (const [name, url] of checks) {
    if (!pending.has(name)) continue;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (res.status < 500) pending.delete(name);
    } catch {
      /* not up yet */
    }
  }
  if (pending.size) await sleep(1000);
}
if (!shuttingDown) {
  if (pending.size) say(paint("31", `still waiting for: ${[...pending].join(", ")} (see the logs above)`));
  else {
    const lines = [];
    if (services.includes("web")) lines.push(`web      http://localhost:${WEB_PORT}`);
    if (services.includes("api")) lines.push(`API docs http://localhost:${API_PORT}/api/docs`);
    if (services.includes("worker")) lines.push("worker   running (job queue + scheduler)");
    say(paint("1", "CoNexus is ready") + "\n" + lines.map((l) => `${" ".repeat(9)}${l}`).join("\n") +
      `\n${" ".repeat(9)}Ctrl+C stops everything.`);
  }
}
