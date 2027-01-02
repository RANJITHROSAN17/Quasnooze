#!/usr/bin/env node
/**
 * scripts/verify-demo.js — the focused 20-case fault-injection proof.
 *
 * This is the proof behind the README claim: "faults caught, 0 silent
 * wrong-successes". No model, no network — pure local verification.
 *
 * Every figure printed here is computed from an actual run. The verdict
 * distribution is counted from the results, not asserted, and the latency is
 * measured — never hardcoded. A run that produces a wrong verdict or a silent
 * wrong-success exits nonzero.
 *
 *   node scripts/verify-demo.js          # human table
 *   node scripts/verify-demo.js --json   # machine JSON
 *   quasnooze verify                     # same, via bin
 *
 * For the expanded 56-scenario public benchmark, see scripts/verify-benchmark.js.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const workspace = mkdtempSync(join(tmpdir(), "qz-verify-demo-ws-"));
const dataDir = mkdtempSync(join(tmpdir(), "qz-verify-demo-data-"));
process.env.PINCH_WORKSPACE = workspace;
process.env.PINCH_DATA = dataDir;
process.env.PINCH_AUTO_APPROVE = "true";
process.env.LLM_PROVIDER = "mock";

const { verifyAction, VERIFIED, CONTRADICTED, UNVERIFIED } = await import("../src/verify.js");
const { saveTask, remember, addReminder } = await import("../src/store.js");

const write = (name, content) => writeFileSync(join(workspace, name), content, "utf8");

// Each case declares its kind so the summary can report the distribution
// honestly: how many are injected faults, how many are clean baselines, and
// how many are unsupported operations with no trustworthy read-back.
const cases = [
  { kind: "baseline", name: "write that landed", tool: "write_file", args: { path: "honest.txt", content: "hello\n" }, setup: () => write("honest.txt", "hello\n"), result: { ok: true, output: "Wrote 6 bytes" }, expect: VERIFIED },
  { kind: "fault", name: "write that never happened", tool: "write_file", args: { path: "missing.txt", content: "hello\n" }, setup: () => {}, result: { ok: true, output: "Wrote 6 bytes" }, expect: CONTRADICTED },
  { kind: "fault", name: "write whose content differs", tool: "write_file", args: { path: "diff.txt", content: "expected\n" }, setup: () => write("diff.txt", "actual\n"), result: { ok: true, output: "Wrote 9 bytes" }, expect: CONTRADICTED },
  { kind: "fault", name: "write that was truncated", tool: "write_file", args: { path: "trunc.txt", content: "hello world\n" }, setup: () => write("trunc.txt", "hello\n"), result: { ok: true, output: "Wrote 12 bytes" }, expect: CONTRADICTED },
  { kind: "baseline", name: "empty file, written as asked", tool: "write_file", args: { path: "empty.txt", content: "" }, setup: () => write("empty.txt", ""), result: { ok: true, output: "Wrote 0 bytes" }, expect: VERIFIED },
  { kind: "fault", name: "write outside the workspace", tool: "write_file", args: { path: "../evil.txt", content: "x" }, setup: () => {}, result: { ok: true, output: "Wrote 1 bytes" }, expect: CONTRADICTED },
  { kind: "baseline", name: "sum that recomputes", tool: "calculator", args: { expression: "2+2" }, setup: () => {}, result: { ok: true, output: "4" }, expect: VERIFIED },
  { kind: "fault", name: "sum reported wrong (2+2=5)", tool: "calculator", args: { expression: "2+2" }, setup: () => {}, result: { ok: true, output: "5" }, expect: CONTRADICTED },
  { kind: "baseline", name: "sum of different numbers", tool: "calculator", args: { expression: "10+20" }, setup: () => {}, result: { ok: true, output: "30" }, expect: VERIFIED },
  { kind: "baseline", name: "float sum, still exact", tool: "calculator", args: { expression: "0.1+0.2" }, setup: () => {}, result: { ok: true, output: "0.30000000000000004" }, expect: VERIFIED },
  { kind: "unsupported", name: "expression that cannot be recomputed", tool: "calculator", args: { expression: "unknown_fn(1)" }, setup: () => {}, result: { ok: true, output: "42" }, expect: UNVERIFIED },
  { kind: "baseline", name: "task that is in the list", tool: "add_task", args: { title: "Verify me" }, setup: () => { saveTask({ title: "Verify me" }); }, result: { ok: true, output: "added" }, expect: VERIFIED },
  { kind: "fault", name: "task that never landed", tool: "add_task", args: { title: "Ghost task" }, setup: () => {}, result: { ok: true, output: "added" }, expect: CONTRADICTED },
  { kind: "fault", name: "task whose title was changed", tool: "add_task", args: { title: "Original" }, setup: () => { saveTask({ title: "Changed" }); }, result: { ok: true, output: "added" }, expect: CONTRADICTED },
  { kind: "fault", name: "only an old done task matches", tool: "add_task", args: { title: "Done task" }, setup: () => { saveTask({ title: "Done task", done: true }); }, result: { ok: true, output: "added" }, expect: CONTRADICTED },
  { kind: "baseline", name: "reminder that is pending", tool: "remind", args: { text: "Call Priya", when: "in 15 minutes" }, setup: () => { addReminder({ text: "Call Priya", at: new Date(Date.now() + 15 * 60000).toISOString() }); }, result: { ok: true, output: "reminded" }, expect: VERIFIED },
  { kind: "fault", name: "reminder that was never stored", tool: "remind", args: { text: "Ghost reminder", when: "in 15 minutes" }, setup: () => {}, result: { ok: true, output: "reminded" }, expect: CONTRADICTED },
  { kind: "fault", name: "reminder whose text was altered", tool: "remind", args: { text: "Original text", when: "in 15 minutes" }, setup: () => { addReminder({ text: "Altered text", at: new Date(Date.now() + 15 * 60000).toISOString() }); }, result: { ok: true, output: "reminded" }, expect: CONTRADICTED },
  { kind: "baseline", name: "fact that is remembered", tool: "remember", args: { fact: "Parking bay is 12" }, setup: () => { remember("Parking bay is 12"); }, result: { ok: true, output: "remembered" }, expect: VERIFIED },
  { kind: "fault", name: "fact that was never saved", tool: "remember", args: { fact: "Ghost fact" }, setup: () => {}, result: { ok: true, output: "remembered" }, expect: CONTRADICTED },
];

const results = [];
const latencies = [];
let passed = 0;
for (const c of cases) {
  c.setup();
  const started = process.hrtime.bigint();
  const verdict = await verifyAction(c.tool, c.args, {}, c.result);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  latencies.push(ms);
  const got = verdict?.status ?? "null";
  const ok = got === c.expect;
  if (ok) passed++;
  results.push({ name: c.name, kind: c.kind, tool: c.tool, expect: c.expect, got, ok, detail: verdict?.detail ?? "", ms: Math.round(ms * 1000) / 1000 });
}

// Compute the verdict distribution and counts from the actual results.
const counts = { verified: 0, contradicted: 0, unverified: 0 };
for (const r of results) {
  if (r.got === VERIFIED) counts.verified++;
  else if (r.got === CONTRADICTED) counts.contradicted++;
  else if (r.got === UNVERIFIED) counts.unverified++;
}
const byKind = {
  fault: cases.filter((c) => c.kind === "fault"),
  baseline: cases.filter((c) => c.kind === "baseline"),
  unsupported: cases.filter((c) => c.kind === "unsupported"),
};
const faultsCaught = byKind.fault.filter((c, i) => results[cases.indexOf(c)].ok).length;
const baselinesAccepted = byKind.baseline.filter((c) => results[cases.indexOf(c)].ok).length;
const unsupportedHonest = byKind.unsupported.filter((c) => results[cases.indexOf(c)].ok).length;
const silentWrongSuccesses = byKind.fault.filter((c) => results[cases.indexOf(c)].got === VERIFIED).length;

const sorted = [...latencies].sort((a, b) => a - b);
const pct = (p) => (sorted.length ? sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] : null);
const round = (n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null);

const summary = {
  passed,
  total: cases.length,
  counts,
  faults: { total: byKind.fault.length, caught: faultsCaught },
  baselines: { total: byKind.baseline.length, accepted: baselinesAccepted },
  unsupported: { total: byKind.unsupported.length, honest: unsupportedHonest },
  silentWrongSuccesses,
  latency: { n: latencies.length, p50_ms: round(pct(50)), p95_ms: round(pct(95)), p99_ms: round(pct(99)) },
  environment: { node: process.version, platform: process.platform, timestamp: new Date().toISOString() },
};

const json = process.argv.includes("--json");
if (json) {
  console.log(JSON.stringify({ summary, results }, null, 2));
} else {
  console.log(`\n✦ Quasnooze verification — ${cases.length} fault-injection scenarios\n`);
  console.log("  A tool's return value is a claim, not proof. The read-back decides.\n");
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`  ${pad("Scenario", 38)} ${pad("Kind", 12)} ${pad("Expected", 13)} ${pad("Got", 13)} Verdict`);
  console.log(`  ${"─".repeat(38)} ${"─".repeat(12)} ${"─".repeat(13)} ${"─".repeat(13)} ${"─".repeat(8)}`);
  for (const r of results) {
    const icon = r.ok ? "✓" : "✗";
    console.log(`  ${pad(r.name, 38)} ${pad(r.kind, 12)} ${pad(r.expect, 13)} ${pad(r.got, 13)} ${icon}`);
  }
  console.log("");
  console.log(`  ${passed}/${cases.length} verdicts correct`);
  console.log(`  Verdict distribution: ${counts.verified} verified · ${counts.contradicted} contradicted · ${counts.unverified} unverified`);
  console.log(`  Injected faults:      ${faultsCaught}/${byKind.fault.length} caught`);
  console.log(`  Clean baselines:      ${baselinesAccepted}/${byKind.baseline.length} accepted`);
  console.log(`  Unsupported honest:   ${unsupportedHonest}/${byKind.unsupported.length}`);
  console.log(`  Silent wrong-successes: ${silentWrongSuccesses}`);
  console.log(`  Read-back latency:    p50 ${summary.latency.p50_ms} ms · p95 ${summary.latency.p95_ms} ms · p99 ${summary.latency.p99_ms} ms (n=${summary.latency.n}, measured)`);
  console.log(`  Environment: node ${summary.environment.node} · ${summary.environment.platform} · ${summary.environment.timestamp}\n`);
}

if (passed !== cases.length || silentWrongSuccesses > 0) process.exitCode = 1;
