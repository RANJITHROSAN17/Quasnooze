/**
 * The first-run journey, as tested behaviour:
 *
 *   download → install → `quasnooze doctor`/`setup` → first boot → updates
 *
 * These tests pin the seams a new user actually hits: doctor without a
 * config must report the environment (not bail in two lines), hints must
 * name the command valid for the install shape, a busy panel port must
 * produce an actionable sentence instead of raw EADDRINUSE, an unsupported
 * Node must refuse to boot with the reason, and `quasnooze update` must
 * check without ever installing anything itself. Fetch and ports are
 * injected/stubbed; the two spawn tests use temp homes and a version shim,
 * never the developer's real config.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setupCommandHint, startCommandHint, isSourceCheckout } from "../src/state-paths.js";
import { friendlyStartupError } from "../src/runtime.js";
import { compareVersions, checkForUpdate, upgradeCommandFor } from "../scripts/update-check.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function runNode(args, { env = {}, timeoutMs = 20_000, cwd = ROOT } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

/* ───────────────────────── install-shape hints ──────────────────────────── */

test("hints name the command valid for the install shape", () => {
  const clone = { stateHome: "/repo" };
  const packaged = { stateHome: "/home/u/.local/state/quasnooze" };
  assert.equal(isSourceCheckout(clone, "/repo"), true);
  assert.equal(isSourceCheckout(packaged, "/repo"), false);
  assert.equal(setupCommandHint(clone, "/repo"), "npm run setup");
  assert.equal(setupCommandHint(packaged, "/repo"), "quasnooze setup");
  assert.equal(startCommandHint(clone, "/repo"), "npm start");
  assert.equal(startCommandHint(packaged, "/repo"), "quasnooze");
});

/* ─────────────────────────── startup errors ─────────────────────────────── */

test("a busy panel port explains itself instead of printing raw EADDRINUSE", () => {
  const err = Object.assign(new Error("listen EADDRINUSE: address already in use 127.0.0.1:7777"), { code: "EADDRINUSE" });
  const message = friendlyStartupError(err, { port: 7777, host: "127.0.0.1" });
  assert.match(message, /Port 7777 is already in use/);
  assert.match(message, /Another Quasnooze is probably already running/);
  assert.match(message, /PORT=7778/);
  assert.doesNotMatch(message, /EADDRINUSE/);

  const denied = friendlyStartupError(Object.assign(new Error("listen EACCES"), { code: "EACCES" }), { port: 80, host: "127.0.0.1" });
  assert.match(denied, /permission denied/);
  assert.match(denied, /PORT=8080/);

  // Unknown errors pass through untouched — no invented advice.
  assert.equal(friendlyStartupError(new Error("boom"), { port: 7777 }), "boom");
});

/* ───────────────────────────── update check ─────────────────────────────── */

test("version compare is numeric, not lexicographic", () => {
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.9.9", "1.10.0"), -1);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("v2.0.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
});

const stubFetch = (body, { ok = true, status = 200 } = {}) => async () => ({
  ok,
  status,
  json: async () => body,
});

test("update check reports available, current, unreachable and malformed — and names the right upgrade command", async () => {
  const available = await checkForUpdate({ current: "1.0.0", gitPresent: false, fetchImpl: stubFetch({ version: "1.1.0" }) });
  assert.equal(available.status, "update-available");
  assert.equal(available.latest, "1.1.0");
  assert.equal(available.upgradeCommand, "npm install -g quasnooze@latest");

  const current = await checkForUpdate({ current: "1.1.0", gitPresent: true, fetchImpl: stubFetch({ version: "1.1.0" }) });
  assert.equal(current.status, "up-to-date");
  assert.equal(current.upgradeCommand, "git pull && npm install");

  const down = await checkForUpdate({ current: "1.0.0", fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.equal(down.status, "unreachable");
  assert.match(down.reason, /ECONNREFUSED/);

  const http500 = await checkForUpdate({ current: "1.0.0", fetchImpl: stubFetch({}, { ok: false, status: 500 }) });
  assert.equal(http500.status, "unreachable");
  assert.match(http500.reason, /HTTP 500/);

  const malformed = await checkForUpdate({ current: "1.0.0", fetchImpl: stubFetch({ name: "no-version-here" }) });
  assert.equal(malformed.status, "bad-response");

  assert.equal(upgradeCommandFor({ gitPresent: true }), "git pull && npm install");
  assert.equal(upgradeCommandFor({ gitPresent: false }), "npm install -g quasnooze@latest");
});

/* ─────────────── doctor without .env: environment, not a bail ───────────── */

test("doctor with no config yet reports Node, port, brain and paths — and exits non-zero", async () => {
  const home = mkdtempSync(join(tmpdir(), "quasnooze-journey-"));
  try {
    // Run from a copied, package-shaped tree (no .git, fresh HOME): the
    // doctor must not depend on the developer checkout's own data/ or .env,
    // and the package shape is the one whose hints were wrong before.
    const pkg = join(home, "pkg");
    mkdirSync(join(pkg, "scripts"), { recursive: true });
    cpSync(join(ROOT, "src"), join(pkg, "src"), { recursive: true });
    cpSync(join(ROOT, "scripts", "setup.js"), join(pkg, "scripts", "setup.js"));
    cpSync(join(ROOT, "package.json"), join(pkg, "package.json"));
    const { code, out } = await runNode(["scripts/setup.js", "--check"], {
      cwd: pkg,
      env: {
        HOME: home,
        PORT: "17977",
        OLLAMA_URL: "http://127.0.0.1:17934",
      },
    });
    assert.equal(code, 1, "an unconfigured install is not a passing doctor");
    assert.match(out, /node: v\d+/);
    assert.match(out, /panel port 17977:/);
    assert.match(out, /brain \(Ollama\):/);
    assert.match(out, /config file \(once setup runs\):/);
    assert.match(out, /data folder:/);
    // Package shape (state home outside the repo) must name the binary command.
    assert.match(out, /quasnooze setup/);
    assert.doesNotMatch(out, /npm run setup/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

/* ─────────────────── boot refusal on unsupported Node ───────────────────── */

/** Copy a package-shaped tree (no .git) so state resolves under a temp HOME. */
function copyPackageTree(home, scripts) {
  const pkg = join(home, "pkg");
  mkdirSync(join(pkg, "scripts"), { recursive: true });
  cpSync(join(ROOT, "src"), join(pkg, "src"), { recursive: true });
  for (const s of scripts) cpSync(join(ROOT, "scripts", s), join(pkg, "scripts", s));
  cpSync(join(ROOT, "package.json"), join(pkg, "package.json"));
  return pkg;
}

test("setup cut off by EOF exits non-zero and says nothing was written", async () => {
  const home = mkdtempSync(join(tmpdir(), "quasnooze-journey-eof-"));
  try {
    const pkg = copyPackageTree(home, ["setup.js"]);
    const { code, out } = await runNode(["scripts/setup.js"], { cwd: pkg, env: { HOME: home } });
    assert.equal(code, 1, "an unfinished setup must not look like success to scripts");
    assert.match(out, /nothing was written/);
    assert.match(out, /quasnooze setup/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("migrate-state explains the refusal instead of dead-ending", async () => {
  const home = mkdtempSync(join(tmpdir(), "quasnooze-journey-migrate-"));
  try {
    const pkg = copyPackageTree(home, ["migrate-state.js"]);
    // Destination (the package state home) already exists. Pin it explicitly:
    // on Windows the resolver ignores HOME and uses LOCALAPPDATA instead.
    const stateHome = join(home, ".local", "state", "quasnooze");
    mkdirSync(stateHome, { recursive: true });
    const { code, out } = await runNode(["scripts/migrate-state.js"], { cwd: pkg, env: { HOME: home, QUASNOOZE_STATE_HOME: stateHome } });
    assert.equal(code, 1);
    assert.match(out, /Migration destination already exists; refusing to merge/);
    assert.match(out, /nothing to migrate/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("booting on a below-minimum Node refuses with the reason and exit 1", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quasnooze-node-shim-"));
  try {
    const shim = join(dir, "node20.cjs");
    writeFileSync(shim, 'Object.defineProperty(process, "version", { value: "v20.11.0" });\n');
    // Clone shape (no PINCH_STATE_HOME): the refusal fires before any state
    // is touched, and the legacy-state guard is inapplicable by construction.
    const { code, out } = await runNode(["--require", shim, "src/index.js"], {
      env: { HOME: dir },
      timeoutMs: 15_000,
    });
    assert.equal(code, 1);
    assert.match(out, /cannot start on this Node/);
    assert.match(out, /Node 20|needs Node 22/);
    assert.doesNotMatch(out, /web panel:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
