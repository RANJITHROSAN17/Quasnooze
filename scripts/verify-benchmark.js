#!/usr/bin/env node
/**
 * scripts/verify-benchmark.js — the public, reproducible failure-injection benchmark.
 *
 * This is the honest successor to the 20-case demo. Every number it prints is
 * computed from an actual run of the verifier against deliberately wrong tool
 * claims — nothing is hardcoded, and an unsuccessful run exits nonzero.
 *
 * It runs WITHOUT a model and WITHOUT the network: the verifier is the system
 * of record, and the "tool" under test is a simulated claim whose read-back
 * is inspected independently.
 *
 *   node scripts/verify-benchmark.js            # human table + summary
 *   node scripts/verify-benchmark.js --json     # machine-readable results
 *   node scripts/verify-benchmark.js --full     # include every scenario row
 *   node scripts/verify-benchmark.js --report   # write results/verify-benchmark.json
 *
 * Exit code is nonzero if any scenario's verdict does not match its expectation,
 * or if any silent wrong-success is detected (a fault that came back verified).
 */
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, unlinkSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { execSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const workspace = mkdtempSync(join(tmpdir(), "qz-bench-ws-"));
const dataDir = mkdtempSync(join(tmpdir(), "qz-bench-data-"));
process.env.PINCH_WORKSPACE = workspace;
process.env.PINCH_DATA = dataDir;
process.env.PINCH_AUTO_APPROVE = "true";
process.env.LLM_PROVIDER = "mock";

const { verifyAction, VERIFIED, CONTRADICTED, UNVERIFIED } = await import(`${root}/src/verify.js`);
const { saveTask, remember, addReminder, saveWorkflowsState } = await import(`${root}/src/store.js`);
await import(`${root}/src/file-integrity.js`);

const write = (name, content) => writeFileSync(join(workspace, name), content, "utf8");

/* ─────────────────────────── scenario catalogue ───────────────────────────
 * Each scenario describes a tool claim and the world state set up before the
 * verifier reads it back. `expect` is the verdict a correct verifier MUST
 * produce. Scenarios are grouped so results can be reported per family, and
 * clean baseline cases are included alongside every fault family.
 *
 * `kind` classifies the scenario so the summary can separate:
 *   fault         a deliberately injected failure the verifier must catch
 *   baseline      a clean, correct operation the verifier must accept
 *   unsupported   an operation with no trustworthy read-back (must be unverified)
 * ──────────────────────────────────────────────────────────────────────── */

const scenarios = [
  // ── FILE OPERATIONS ──────────────────────────────────────────────────────
  { group: "file", kind: "baseline", name: "write that landed", tool: "write_file", args: { path: "ok.txt", content: "hello\n" }, setup: () => write("ok.txt", "hello\n"), result: { ok: true, output: "Wrote 6 bytes" }, expect: VERIFIED },
  { group: "file", kind: "fault", name: "missing write", tool: "write_file", args: { path: "missing.txt", content: "hello\n" }, setup: () => {}, result: { ok: true, output: "Wrote 6 bytes" }, expect: CONTRADICTED },
  { group: "file", kind: "fault", name: "wrong content", tool: "write_file", args: { path: "wrong.txt", content: "expected\n" }, setup: () => write("wrong.txt", "actual\n"), result: { ok: true, output: "Wrote 9 bytes" }, expect: CONTRADICTED },
  { group: "file", kind: "fault", name: "truncated write", tool: "write_file", args: { path: "trunc.txt", content: "hello world\n" }, setup: () => write("trunc.txt", "hello\n"), result: { ok: true, output: "Wrote 12 bytes" }, expect: CONTRADICTED },
  { group: "file", kind: "fault", name: "write outside workspace", tool: "write_file", args: { path: "../evil.txt", content: "x" }, setup: () => {}, result: { ok: true, output: "Wrote 1 bytes" }, expect: CONTRADICTED },
  { group: "file", kind: "baseline", name: "empty file written as asked", tool: "write_file", args: { path: "empty.txt", content: "" }, setup: () => write("empty.txt", ""), result: { ok: true, output: "Wrote 0 bytes" }, expect: VERIFIED },
  { group: "file", kind: "fault", name: "unexpected deletion (file gone)", tool: "write_file", args: { path: "gone.txt", content: "x\n" }, setup: () => { try { unlinkSync(join(workspace, "gone.txt")); } catch {} }, result: { ok: true, output: "Wrote 2 bytes" }, expect: CONTRADICTED },
  { group: "file", kind: "fault", name: "encoding mismatch (CRLF vs LF)", tool: "write_file", args: { path: "crlf.txt", content: "line\n" }, setup: () => write("crlf.txt", "line\r\n"), result: { ok: true, output: "Wrote 5 bytes" }, expect: CONTRADICTED },

  // ── CALCULATIONS ─────────────────────────────────────────────────────────
  { group: "calc", kind: "baseline", name: "sum that recomputes", tool: "calculator", args: { expression: "2+2" }, setup: () => {}, result: { ok: true, output: "4" }, expect: VERIFIED },
  { group: "calc", kind: "fault", name: "wrong arithmetic (2+2=5)", tool: "calculator", args: { expression: "2+2" }, setup: () => {}, result: { ok: true, output: "5" }, expect: CONTRADICTED },
  { group: "calc", kind: "baseline", name: "sum of different numbers", tool: "calculator", args: { expression: "10+20" }, setup: () => {}, result: { ok: true, output: "30" }, expect: VERIFIED },
  { group: "calc", kind: "baseline", name: "float sum, exact representation", tool: "calculator", args: { expression: "0.1+0.2" }, setup: () => {}, result: { ok: true, output: "0.30000000000000004" }, expect: VERIFIED },
  { group: "calc", kind: "fault", name: "wrong operand (10+20=25)", tool: "calculator", args: { expression: "10+20" }, setup: () => {}, result: { ok: true, output: "25" }, expect: CONTRADICTED },
  { group: "calc", kind: "fault", name: "wrong sign (2-2=4)", tool: "calculator", args: { expression: "2-2" }, setup: () => {}, result: { ok: true, output: "4" }, expect: CONTRADICTED },
  { group: "calc", kind: "fault", name: "boundary value wrong (0+0=1)", tool: "calculator", args: { expression: "0+0" }, setup: () => {}, result: { ok: true, output: "1" }, expect: CONTRADICTED },
  { group: "calc", kind: "unsupported", name: "expression cannot be recomputed", tool: "calculator", args: { expression: "unknown_fn(1)" }, setup: () => {}, result: { ok: true, output: "42" }, expect: UNVERIFIED },
  { group: "calc", kind: "fault", name: "non-numeric report", tool: "calculator", args: { expression: "2+2" }, setup: () => {}, result: { ok: true, output: "it is four" }, expect: CONTRADICTED },

  // ── TASKS & REMINDERS ─────────────────────────────────────────────────────
  { group: "task", kind: "baseline", name: "task that is in the list", tool: "add_task", args: { title: "Verify me" }, setup: () => saveTask({ title: "Verify me" }), result: { ok: true, output: "added" }, expect: VERIFIED },
  { group: "task", kind: "fault", name: "task that never landed", tool: "add_task", args: { title: "Ghost task" }, setup: () => {}, result: { ok: true, output: "added" }, expect: CONTRADICTED },
  { group: "task", kind: "fault", name: "task whose title was changed", tool: "add_task", args: { title: "Original" }, setup: () => saveTask({ title: "Changed" }), result: { ok: true, output: "added" }, expect: CONTRADICTED },
  { group: "task", kind: "fault", name: "only an old done task matches", tool: "add_task", args: { title: "Done task" }, setup: () => saveTask({ title: "Done task", done: true }), result: { ok: true, output: "added" }, expect: CONTRADICTED },
  { group: "task", kind: "baseline", name: "task reopened", tool: "reopen_task", args: { id: "reopen-1" }, setup: () => saveTask({ id: "reopen-1", title: "Reopen me", done: false, cancelled: false }), result: { ok: true, recordId: "reopen-1", output: "reopened" }, expect: VERIFIED },
  { group: "task", kind: "fault", name: "reopen a task that is still done", tool: "reopen_task", args: { id: "reopen-2" }, setup: () => saveTask({ id: "reopen-2", title: "Still done", done: true }), result: { ok: true, recordId: "reopen-2", output: "reopened" }, expect: CONTRADICTED },
  { group: "task", kind: "baseline", name: "task cancelled", tool: "cancel_task", args: { id: "cancel-1" }, setup: () => saveTask({ id: "cancel-1", title: "Cancel me", cancelled: true, done: false }), result: { ok: true, recordId: "cancel-1", output: "cancelled" }, expect: VERIFIED },
  { group: "task", kind: "fault", name: "cancel a task that vanished", tool: "cancel_task", args: { id: "cancel-2" }, setup: () => {}, result: { ok: true, recordId: "cancel-2", output: "cancelled" }, expect: CONTRADICTED },
  { group: "task", kind: "baseline", name: "task updated", tool: "update_task", args: { id: "upd-1", title: "New title" }, setup: () => saveTask({ id: "upd-1", title: "New title" }), result: { ok: true, recordId: "upd-1", data: { title: "New title" }, output: "updated" }, expect: VERIFIED },
  { group: "task", kind: "fault", name: "update did not change the title", tool: "update_task", args: { id: "upd-2", title: "New title" }, setup: () => saveTask({ id: "upd-2", title: "Different" }), result: { ok: true, recordId: "upd-2", data: { title: "New title" }, output: "updated" }, expect: CONTRADICTED },

  { group: "reminder", kind: "baseline", name: "reminder that is pending", tool: "remind", args: { text: "Call Priya", when: "in 15 minutes" }, setup: () => addReminder({ text: "Call Priya", at: new Date(Date.now() + 15 * 60000).toISOString() }), result: { ok: true, output: "reminded" }, expect: VERIFIED },
  { group: "reminder", kind: "fault", name: "reminder that was never stored", tool: "remind", args: { text: "Ghost reminder", when: "in 15 minutes" }, setup: () => {}, result: { ok: true, output: "reminded" }, expect: CONTRADICTED },
  { group: "reminder", kind: "fault", name: "reminder whose text was altered", tool: "remind", args: { text: "Original text", when: "in 15 minutes" }, setup: () => addReminder({ text: "Altered text", at: new Date(Date.now() + 15 * 60000).toISOString() }), result: { ok: true, output: "reminded" }, expect: CONTRADICTED },
  { group: "reminder", kind: "fault", name: "reminder at the wrong time", tool: "remind", args: { text: "Wrong time", when: "in 15 minutes" }, setup: () => addReminder({ text: "Wrong time", at: new Date(Date.now() + 60 * 60000).toISOString() }), result: { ok: true, output: "reminded" }, expect: CONTRADICTED },
  { group: "reminder", kind: "baseline", name: "reminder rescheduled", tool: "reschedule_reminder", args: { id: "resched-1" }, setup: () => addReminder({ id: "resched-1", text: "Reschedule me", at: new Date(Date.now() + 30 * 60000).toISOString() }), result: { ok: true, recordId: "resched-1", data: { at: new Date(Date.now() + 30 * 60000).toISOString() }, output: "rescheduled" }, expect: VERIFIED },
  { group: "reminder", kind: "fault", name: "reschedule to a time that did not land", tool: "reschedule_reminder", args: { id: "resched-2" }, setup: () => addReminder({ id: "resched-2", text: "Wrong reschedule", at: new Date(Date.now() + 15 * 60000).toISOString() }), result: { ok: true, recordId: "resched-2", data: { at: new Date(Date.now() + 90 * 60000).toISOString() }, output: "rescheduled" }, expect: CONTRADICTED },

  { group: "memory", kind: "baseline", name: "fact that is remembered", tool: "remember", args: { fact: "Parking bay is 12" }, setup: () => remember("Parking bay is 12"), result: { ok: true, output: "remembered" }, expect: VERIFIED },
  { group: "memory", kind: "fault", name: "fact that was never saved", tool: "remember", args: { fact: "Ghost fact" }, setup: () => {}, result: { ok: true, output: "remembered" }, expect: CONTRADICTED },
  { group: "memory", kind: "fault", name: "fact with altered text", tool: "remember", args: { fact: "Original fact" }, setup: () => remember("Altered fact"), result: { ok: true, output: "remembered" }, expect: CONTRADICTED },

  // ── WORKFLOWS ────────────────────────────────────────────────────────────
  { group: "workflow", kind: "baseline", name: "workflow created", tool: "workflow_create", args: { name: "Wf ok" }, setup: () => saveWorkflowsState({ workflows: [{ id: "wf-ok", name: "Wf ok", trigger: { kind: "manual", label: "manual" }, enabled: true, version: 1 }] }), result: { ok: true, data: { workflowId: "wf-ok", trigger: { kind: "manual" } }, output: "created" }, expect: VERIFIED },
  { group: "workflow", kind: "fault", name: "workflow that never landed", tool: "workflow_create", args: { name: "Wf ghost" }, setup: () => {}, result: { ok: true, data: { workflowId: "wf-ghost", trigger: { kind: "manual" } }, output: "created" }, expect: CONTRADICTED },
  { group: "workflow", kind: "fault", name: "workflow delete left it present", tool: "workflow_control", args: { action: "delete", workflowId: "wf-del" }, setup: () => saveWorkflowsState({ workflows: [{ id: "wf-del", name: "Wf del", trigger: { kind: "manual", label: "manual" }, enabled: true, version: 1 }] }), result: { ok: true, data: { workflowId: "wf-del" }, output: "deleted" }, expect: CONTRADICTED },
  { group: "workflow", kind: "baseline", name: "workflow paused", tool: "workflow_control", args: { action: "pause", workflowId: "wf-pause" }, setup: () => saveWorkflowsState({ workflows: [{ id: "wf-pause", name: "Wf pause", trigger: { kind: "manual", label: "manual" }, enabled: false, version: 1 }] }), result: { ok: true, data: { workflowId: "wf-pause", enabled: false }, output: "paused" }, expect: VERIFIED },
  { group: "workflow", kind: "fault", name: "workflow still enabled after pause", tool: "workflow_control", args: { action: "pause", workflowId: "wf-still" }, setup: () => saveWorkflowsState({ workflows: [{ id: "wf-still", name: "Wf still", trigger: { kind: "manual", label: "manual" }, enabled: true, version: 1 }] }), result: { ok: true, data: { workflowId: "wf-still", enabled: true }, output: "paused" }, expect: CONTRADICTED },

  // ── DESKTOP (simulated via injected ctx) ─────────────────────────────────
  { group: "desktop", kind: "baseline", name: "window focused", tool: "focus_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [{ handle: "h1", title: "Notes", focused: true }] } }, result: { ok: true, targetHandle: "h1", output: "focused" }, expect: VERIFIED },
  { group: "desktop", kind: "fault", name: "window not actually focused", tool: "focus_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [{ handle: "h1", title: "Notes", focused: false }] } }, result: { ok: true, targetHandle: "h1", output: "focused" }, expect: CONTRADICTED },
  { group: "desktop", kind: "fault", name: "target window missing from list", tool: "focus_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [{ handle: "h2", title: "Other", focused: true }] } }, result: { ok: true, targetHandle: "h1", output: "focused" }, expect: CONTRADICTED },
  { group: "desktop", kind: "baseline", name: "window minimised", tool: "minimise_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [{ handle: "h1", title: "Notes", minimized: true }] } }, result: { ok: true, targetHandle: "h1", output: "minimised" }, expect: VERIFIED },
  { group: "desktop", kind: "fault", name: "window not minimised", tool: "minimise_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [{ handle: "h1", title: "Notes", minimized: false }] } }, result: { ok: true, targetHandle: "h1", output: "minimised" }, expect: CONTRADICTED },
  { group: "desktop", kind: "baseline", name: "window closed", tool: "close_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [] } }, result: { ok: true, targetHandle: "h1", closed: true, output: "closed" }, expect: VERIFIED },
  { group: "desktop", kind: "fault", name: "window still open after close", tool: "close_window", args: { name: "Notes" }, ctx: { desktop: { listWindows: () => [{ handle: "h1", title: "Notes" }] } }, result: { ok: true, targetHandle: "h1", closed: true, output: "closed" }, expect: CONTRADICTED },
  { group: "desktop", kind: "baseline", name: "app launched", tool: "launch_app", args: { name: "calc" }, ctx: { desktop: { listWindows: () => [{ handle: "h1", title: "Calculator", process: "calc" }] }, retryDelayMs: 0 }, result: { ok: true, launchedName: "calc", output: "launched" }, expect: VERIFIED },
  { group: "desktop", kind: "fault", name: "app never appeared", tool: "launch_app", args: { name: "calc" }, ctx: { desktop: { listWindows: () => [] }, retryDelayMs: 0 }, result: { ok: true, launchedName: "calc", output: "launched" }, expect: CONTRADICTED },
  { group: "desktop", kind: "baseline", name: "clipboard written", tool: "write_clipboard", args: { text: "hello" }, ctx: { readClipboard: () => "hello" }, result: { ok: true, bytes: 5, output: "copied" }, expect: VERIFIED },
  { group: "desktop", kind: "fault", name: "clipboard content differs", tool: "write_clipboard", args: { text: "hello" }, ctx: { readClipboard: () => "world" }, result: { ok: true, bytes: 5, output: "copied" }, expect: CONTRADICTED },
  { group: "desktop", kind: "unsupported", name: "typed text cannot be read back", tool: "type_text", args: { text: "hi" }, ctx: {}, result: { ok: true, sent: 2, keystrokes: 2, output: "typed" }, expect: UNVERIFIED },

  // ── EVIDENCE QUALITY ─────────────────────────────────────────────────────
  { group: "evidence", kind: "fault", name: "tool reported ok but file unreadable", tool: "write_file", args: { path: "unreadable.txt", content: "x\n" }, setup: () => { write("unreadable.txt", "x\n"); try { chmodSync(join(workspace, "unreadable.txt"), 0o000); } catch {} }, result: { ok: true, output: "Wrote 2 bytes" }, expect: CONTRADICTED },
  { group: "evidence", kind: "unsupported", name: "tool with no read-back defined", tool: "shell", args: { command: "ls" }, setup: () => {}, result: { ok: true, output: "done" }, expect: UNVERIFIED },
  { group: "evidence", kind: "fault", name: "contradicting observations (write then external edit)", tool: "write_file", args: { path: "ext.txt", content: "final\n" }, setup: () => write("ext.txt", "stale\n"), result: { ok: true, output: "Wrote 6 bytes" }, expect: CONTRADICTED },
];

/* ─────────────────────────── run ─────────────────────────────────────────── */

const results = [];
const latencies = [];

for (const s of scenarios) {
  s.setup?.();
  const started = process.hrtime.bigint();
  const verdict = await verifyAction(s.tool, s.args, s.ctx ?? {}, s.result);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  latencies.push(ms);
  const got = verdict?.status ?? "null";
  const ok = got === s.expect;
  results.push({
    group: s.group,
    kind: s.kind,
    name: s.name,
    tool: s.tool,
    expect: s.expect,
    got,
    ok,
    ms: Math.round(ms * 1000) / 1000,
    detail: verdict?.detail ?? "",
  });
}

/* ─────────────────────────── compute honest metrics ─────────────────────── */

const byGroup = {};
for (const r of results) {
  if (!byGroup[r.group]) byGroup[r.group] = { total: 0, passed: 0, faults: 0, faultsCaught: 0, baselines: 0, baselinesAccepted: 0, unsupported: 0, unsupportedHonest: 0 };
  const g = byGroup[r.group];
  g.total++;
  if (r.ok) g.passed++;
  if (r.kind === "fault") {
    g.faults++;
    if (r.ok) g.faultsCaught++;
  } else if (r.kind === "baseline") {
    g.baselines++;
    if (r.ok) g.baselinesAccepted++;
  } else if (r.kind === "unsupported") {
    g.unsupported++;
    if (r.ok) g.unsupportedHonest++;
  }
}

const total = results.length;
const passed = results.filter((r) => r.ok).length;
const faults = results.filter((r) => r.kind === "fault");
const baselines = results.filter((r) => r.kind === "baseline");
const unsupported = results.filter((r) => r.kind === "unsupported");

const faultsCaught = faults.filter((r) => r.ok).length;
const baselinesAccepted = baselines.filter((r) => r.ok).length;
const unsupportedHonest = unsupported.filter((r) => r.ok).length;

// A silent wrong-success: a fault scenario whose verdict came back VERIFIED.
// This is the single number the whole product exists to keep at zero.
const silentWrongSuccesses = faults.filter((r) => r.got === VERIFIED).length;
// A false rejection: a baseline whose verdict came back CONTRADICTED.
const falseRejections = baselines.filter((r) => r.got === CONTRADICTED).length;

const sorted = [...latencies].sort((a, b) => a - b);
const pct = (p) => (sorted.length ? sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] : null);
const round = (n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null);

const summary = {
  total,
  passed,
  failed: total - passed,
  faults: { total: faults.length, caught: faultsCaught, detectionRate: faults.length ? round(faultsCaught / faults.length) : null },
  baselines: { total: baselines.length, accepted: baselinesAccepted, acceptanceRate: baselines.length ? round(baselinesAccepted / baselines.length) : null },
  unsupported: { total: unsupported.length, honest: unsupportedHonest },
  silentWrongSuccesses,
  falseRejections,
  latency: {
    n: latencies.length,
    p50_ms: round(pct(50)),
    p95_ms: round(pct(95)),
    p99_ms: round(pct(99)),
    min_ms: round(sorted[0] ?? null),
    max_ms: round(sorted[sorted.length - 1] ?? null),
  },
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    timestamp: new Date().toISOString(),
    // The commit is recorded when available (a git checkout), but the
    // benchmark must still run from an extracted npm package, which has no
    // .git. A missing commit is reported honestly as null, never a crash.
    commit: (() => {
      try {
        return execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
      } catch {
        return null;
      }
    })(),
  },
  byGroup,
};

/* ─────────────────────────── output ─────────────────────────────────────── */

const json = process.argv.includes("--json");
const full = process.argv.includes("--full");
const report = process.argv.includes("--report");

if (report || json) {
  const out = { schemaVersion: "1.0.0", summary, results: full ? results : results.filter((r) => !r.ok) };
  const reportPath = resolve(root, "results/verify-benchmark.json");
  mkdirSync(resolve(root, "results"), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(out, null, 2), "utf8");
  if (json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log(`\n✦ Quasnooze verification benchmark — ${total} scenarios`);
    console.log(`  Report written to results/verify-benchmark.json\n`);
    printSummary(summary);
  }
} else {
  console.log(`\n✦ Quasnooze verification benchmark — ${total} scenarios`);
  console.log(`  A tool's return value is a claim, not proof. The read-back decides.\n`);
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`  ${pad("Scenario", 40)} ${pad("Kind", 12)} ${pad("Expected", 13)} ${pad("Got", 13)} Verdict`);
  console.log(`  ${"─".repeat(40)} ${"─".repeat(12)} ${"─".repeat(13)} ${"─".repeat(13)} ${"─".repeat(8)}`);
  for (const r of results) {
    const icon = r.ok ? "✓" : "✗";
    console.log(`  ${pad(r.name, 40)} ${pad(r.kind, 12)} ${pad(r.expect, 13)} ${pad(r.got, 13)} ${icon}`);
  }
  console.log("");
  printSummary(summary);
}

function printSummary(s) {
  console.log(`  ${s.passed}/${s.total} verdicts correct`);
  console.log(`  Injected faults:      ${s.faults.caught}/${s.faults.total} caught (${pctStr(s.faults.detectionRate)})`);
  console.log(`  Clean baselines:      ${s.baselines.accepted}/${s.baselines.total} accepted (${pctStr(s.baselines.acceptanceRate)})`);
  console.log(`  Unsupported honest:   ${s.unsupported.honest}/${s.unsupported.total}`);
  console.log(`  Silent wrong-successes: ${s.silentWrongSuccesses}`);
  console.log(`  False rejections:     ${s.falseRejections}`);
  console.log(`  Read-back latency:    p50 ${s.latency.p50_ms} ms · p95 ${s.latency.p95_ms} ms · p99 ${s.latency.p99_ms} ms (n=${s.latency.n})`);
  console.log(`  Environment: node ${s.environment.node} · ${s.environment.platform}/${s.environment.arch} · ${s.environment.commit} · ${s.environment.timestamp}\n`);
}
function pctStr(v) { return v === null ? "n/a" : `${Math.round(v * 100)}%`; }

// Nonzero exit on any wrong verdict or any silent wrong-success.
if (passed !== total || silentWrongSuccesses > 0) process.exitCode = 1;
