import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  resolveCliPreset, promptFromMessages, detectCli, runCliTurn, parseNpmLauncher, resolveWindowsCli,
} from "../src/cli-provider.js";
import { resolveProvider, providerCatalogue, providerPreset } from "../src/providers.js";

const WINDOWS = process.platform === "win32";

function installCli(dir, name, source) {
  const script = join(dir, `${name}.js`);
  writeFileSync(script, source);
  const bin = join(dir, name);
  if (WINDOWS) {
    writeFileSync(`${bin}.cmd`, npmLauncher(`"%_prog%"  "%dp0%\\${name}.js" %*`));
  } else {
    writeFileSync(bin, `#!/bin/sh\nexec node "${script}" "$@"\n`);
    chmodSync(bin, 0o755);
  }
  return bin;
}

function npmLauncher(run) {
  return [
    "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"',
    "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ${run}`, "",
  ].join("\r\n");
}

/** Fake CLI: echoes its stdin back with a marker; `--version` prints a version. */
function fakeCliScript() {
  return `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (d) => { input += d; });
process.stdin.on("end", () => {
  if (process.argv.includes("--version")) { console.log("fake-cli 9.9.9"); return; }
  process.stdout.write("FAKE-CLI-ANSWER\\n" + input);
});
`;
}

function makeFakeCli(dir) {
  return installCli(dir, "fake-cli", fakeCliScript());
}

test("cli presets resolve to transport cli with the right binary/argv", () => {
  assert.equal(resolveCliPreset("claude-code").binary, "claude");
  assert.deepEqual(resolveCliPreset("claude-code").args, ["-p"]);
  assert.deepEqual(resolveCliPreset("codex").args, ["exec", "-"]);
  assert.equal(resolveCliPreset("gemini-cli").binary, "gemini");
  assert.equal(resolveCliPreset("nope"), null);
});

test("env overrides replace binary and argv", () => {
  const p = resolveCliPreset("claude-code", { QUASNOOZE_CLI_BINARY: "/opt/claude", QUASNOOZE_CLI_ARGS: "-p --model sonnet" });
  assert.equal(p.binary, "/opt/claude");
  assert.deepEqual(p.args, ["-p", "--model", "sonnet"]);
});

test("prompt flattening keeps roles and ends awaiting the assistant", () => {
  const prompt = promptFromMessages([
    { role: "system", content: "Be brief." },
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Hi!" },
  ]);
  assert.match(prompt, /System: Be brief\./);
  assert.match(prompt, /User: Hello/);
  assert.match(prompt, /Assistant: Hi!/);
  assert.ok(prompt.endsWith("Assistant:"));
});

test("resolveProvider: claude-code is transport cli, no key, no endpoint", () => {
  const r = resolveProvider("claude-code", {});
  assert.equal(r.transport, "cli");
  assert.equal(r.preset, "claude-code");
  assert.equal(r.key, "");
  assert.equal(r.baseUrl, "");
  assert.equal(r.cliPreset.binary, "claude");
  assert.equal(providerCatalogue({}, "").find((c) => c.id === "codex").transport, "cli");
  assert.equal(providerPreset("codex").transport, "cli");
});

test("a fake CLI answers a turn over stdin; the prompt never touches argv", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = makeFakeCli(dir);
  const out = await runCliTurn({
    presetId: "claude-code",
    binary: bin,
    args: ["-p"],
    prompt: promptFromMessages([{ role: "user", content: "hello quasnooze" }]),
  });
  assert.match(out.content, /FAKE-CLI-ANSWER/);
  assert.match(out.content, /hello quasnooze/);
  assert.equal(out.provider, "cli");
});

test("detectCli finds the fake binary and reports its version", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = makeFakeCli(dir);
  const found = await detectCli(bin);
  assert.equal(found.found, true);
  assert.equal(found.version, "fake-cli 9.9.9");
});

test("a missing binary fails with the install hint, not a stack trace", async () => {
  await assert.rejects(
    runCliTurn({ presetId: "claude-code", binary: "/nonexistent/definitely-not-here", args: ["-p"], prompt: "hi" }),
    (err) => err.code === "CLI_NOT_FOUND" && /Install Claude Code/.test(err.message),
  );
  const missing = await detectCli("/nonexistent/definitely-not-here");
  assert.equal(missing.found, false);
});

test("a CLI that exits non-zero surfaces its stderr tail", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = installCli(dir, "crash-cli", 'console.error("boom: not signed in"); process.exitCode = 3;\n');
  await assert.rejects(
    runCliTurn({ presetId: "codex", binary: bin, args: ["exec", "-"], prompt: "hi" }),
    (err) => err.code === "CLI_EXIT" && /not signed in/.test(err.message),
  );
});

test("a hanging CLI hits the timeout instead of hanging the turn", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = installCli(dir, "hang-cli", "setTimeout(() => {}, 30_000);\n");
  const started = Date.now();
  await assert.rejects(
    runCliTurn({ presetId: "gemini-cli", binary: bin, args: ["-p"], prompt: "hi", timeoutMs: 300 }),
    (err) => err.code === "CLI_TIMEOUT",
  );
  assert.ok(Date.now() - started < 5_000, "timeout fired promptly");
});

// The spawn goes through node:child_process with shell:false; pin that the
// prompt is delivered on stdin by checking a real child saw it there.
test("the prompt travels on stdin, never argv", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = installCli(dir, "argv-cli", "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
  const out = await runCliTurn({
    presetId: "claude-code", binary: bin, args: ["-p"],
    prompt: "SECRET-PROMPT-TEXT",
  });
  assert.deepEqual(JSON.parse(out.content), ["-p"]);
  assert.doesNotMatch(out.content, /SECRET-PROMPT-TEXT/);
});

// brain.setModel accepts the cli selection only for the configured preset.
test("brain gates cli selection to the configured preset", async () => {
  const { brain } = await import("../src/brain.js");
  await assert.rejects(brain.setModel({ provider: "cli", model: "codex" }), /only supports the configured/);
  const active = await brain.setModel({ provider: "cli", model: "cli" }).catch((e) => e);
  assert.match(String(active.message || active), /only supports the configured|Cli|cli/);
});

test("npm launchers are read for their target and node flags", () => {
  assert.deepEqual(
    parseNpmLauncher(npmLauncher('"%_prog%"  "%dp0%\\node_modules\\codex\\bin\\codex.js" %*')),
    { target: "node_modules\\codex\\bin\\codex.js", flags: [] },
  );
  assert.deepEqual(
    parseNpmLauncher(npmLauncher('"%_prog%" --no-warnings=DEP0040 "%dp0%\\gemini.js" %*')).flags,
    ["--no-warnings=DEP0040"],
  );
  assert.deepEqual(
    parseNpmLauncher('@ECHO off\r\n"%dp0%\\node_modules\\claude\\claude.exe"   %*\r\n'),
    { target: "node_modules\\claude\\claude.exe", flags: [] },
  );
  assert.equal(parseNpmLauncher("@echo off\r\npowershell -File tool.ps1 %*\r\n"), null);
});

test("special characters reach a Windows CLI as plain arguments", { skip: !WINDOWS && "Windows only" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn cli & "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = installCli(dir, "argv-cli", "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
  const args = ["-p", "a & echo pwned", "%PATH%", 'say "hi"', "^|<>"];
  const out = await runCliTurn({ presetId: "claude-code", binary: bin, args, prompt: "hi" });
  assert.deepEqual(JSON.parse(out.content), args);
});

test("Windows lookup follows PATH and ignores the current folder", { skip: !WINDOWS && "Windows only" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  installCli(dir, "on-path", "");
  const found = resolveWindowsCli("on-path", ["-p"], dir);
  assert.deepEqual(found.args, [join(dir, "on-path.js"), "-p"]);
  assert.match(found.file, /node\.exe$/i);
  assert.deepEqual(resolveWindowsCli("on-path", ["-p"], ".;"), { file: "on-path", args: ["-p"] });
});

test("a batch file that isn't an npm launcher is refused with a fix", { skip: !WINDOWS && "Windows only" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "custom.cmd");
  writeFileSync(bin, "@echo off\r\npowershell -File tool.ps1 %*\r\n");
  await assert.rejects(
    runCliTurn({ presetId: "cursor-cli", binary: bin, args: [], prompt: "hi" }),
    (err) => err.code === "CLI_BATCH_FILE" && /QUASNOOZE_CLI_BINARY/.test(err.message),
  );
  assert.match((await detectCli(bin)).reason, /batch file/);
});

test("a launcher left behind by an uninstall counts as not installed", { skip: !WINDOWS && "Windows only" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = installCli(dir, "gone-cli", "");
  rmSync(join(dir, "gone-cli.js"));
  await assert.rejects(
    runCliTurn({ presetId: "codex", binary: bin, args: [], prompt: "hi" }),
    (err) => err.code === "CLI_NOT_FOUND" && /Install Codex/.test(err.message),
  );
});

test("a timed-out Windows CLI takes its child process with it", { skip: !WINDOWS && "Windows only" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const pidFile = join(dir, "pid");
  const bin = installCli(dir, "parent-cli", `
const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"]);
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
setTimeout(() => {}, 30000);
`);
  await assert.rejects(
    runCliTurn({ presetId: "codex", binary: bin, args: [], prompt: "hi", timeoutMs: 2_000 }),
    (err) => err.code === "CLI_TIMEOUT",
  );
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 50 && alive(); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(), false);
});
