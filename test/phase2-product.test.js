import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recommendOllamaModel } from "../src/model-choice.js";
import { computeThroughput, percentile } from "../scripts/benchmark-real.js";
import { searchDocuments } from "../src/documents.js";

test("recommendOllamaModel picks hardware-aware models and warns on low disk", () => {
  const small = recommendOllamaModel({ totalMemBytes: 4 * 1024 ** 3 });
  assert.equal(small.model, "qwen4:1.7b");
  assert.equal(small.tier, "compact");
  assert.match(small.fallbackCommand, /ollama pull qwen4:1\.7b/);

  const mid = recommendOllamaModel({ totalMemBytes: 8 * 1024 ** 3 });
  assert.equal(mid.model, "qwen4:8b");
  assert.equal(mid.tier, "balanced");

  const large = recommendOllamaModel({ totalMemBytes: 16 * 1024 ** 3 });
  assert.equal(large.model, "qwen4:32b");
  assert.equal(large.tier, "capable");

  const lowDisk = recommendOllamaModel({ totalMemBytes: 8 * 1024 ** 3, freeDiskBytes: 2 * 1024 ** 3 });
  assert.match(lowDisk.diskWarning || "", /Low free disk space/i);
});

test("computeThroughput separates prompt processing (TTFT) from generation time", () => {
  const metrics = computeThroughput({
    text: "one two three four five six seven eight nine ten",
    totalMs: 2500,
    ttftMs: 2000,
    promptEvalCount: 120,
    promptEvalDurationNs: 2000e6,
    evalCount: 25,
    evalDurationNs: 500e6,
  });
  assert.equal(metrics.promptEvalMs, 2000);
  assert.equal(metrics.generationMs, 500);
  // 25 tokens / 0.5 s = 50 tok/s (NOT 25 / 2.5 s = 10 tok/s!)
  assert.equal(metrics.tokensPerSec, 50);
  // 10 words / 0.5 s = 20 words/s (NOT 10 / 2.5 s = 4 words/s!)
  assert.equal(metrics.wordsPerSec, 20);
  assert.equal(percentile([10, 50, 20, 40, 30], 50), 30);
  assert.equal(percentile([10, 50, 20, 40, 30], 95), 50);
});

test("benchmark-real --fixture validates harness and never pretends to be real-model evidence", () => {
  const r = spawnSync(process.execPath, ["scripts/benchmark-real.js", "--fixture", "--json"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.mode, "fixture");
  assert.equal(parsed.status, "PASS");
  assert.match(parsed.notice, /NOT real Ollama model evidence/i);
  assert.equal(parsed.summary.falseCompletionClaims, 0);
  assert.equal(parsed.summary.toolAccuracy, 1);
});

test("benchmark-real returns BLOCKED (exit 2) when Ollama is unreachable", () => {
  const r = spawnSync(
    process.execPath,
    ["scripts/benchmark-real.js", "--url", "http://127.0.0.1:1", "--json"],
    { encoding: "utf8" }
  );
  assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stdout}`);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.status, "BLOCKED");
  assert.match(parsed.reason, /No real-model numbers fabricated/i);
});

test("Workflow 1 (Private Document Intelligence): search, hash freshness, missing-info refusal, symlink skip", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quasnooze-wf1-"));
  const outside = mkdtempSync(join(tmpdir(), "quasnooze-wf1-out-"));
  try {
    const policy = join(dir, "travel-policy.md");
    const secret = join(outside, "secret.md");
    writeFileSync(policy, "Invoice reimbursement limit is INR 14500 per trip. Submit receipts within seven days.");
    writeFileSync(secret, "SECRET_TOKEN_XYZ reimbursement policy");
    symlinkSync(secret, join(dir, "escape.md"));

    const resolvePath = (p) => p;
    const first = await searchDocuments({ path: dir, query: "reimbursement limit INR 14500", resolvePath });
    assert.equal(first.hits.length, 1);
    assert.equal(first.indexed, 1);
    assert.equal(first.hits[0].path.endsWith("travel-policy.md"), true);
    assert.ok(first.skipped >= 1, "symlink should be skipped");

    // Unchanged re-search hits cache instead of re-indexing
    const cached = await searchDocuments({ path: dir, query: "reimbursement limit INR 14500", resolvePath });
    assert.equal(cached.reused, 1);
    assert.equal(cached.indexed, 0);

    // Missing-information coverage gate prevents fabricated/irrelevant citation
    const miss = await searchDocuments({ path: dir, query: "quantum teleportation reimbursement policy warranty", resolvePath });
    assert.equal(miss.hits.length, 0);

    // Edit file and confirm cache invalidation via content hash (even with identical size/mtime)
    writeFileSync(policy, "Invoice reimbursement limit is INR 24500 per trip. Submit receipts within seven days.");
    const second = await searchDocuments({ path: dir, query: "reimbursement limit INR 24500", resolvePath });
    assert.equal(second.hits.length, 1);
    assert.equal(second.indexed, 1);
    assert.equal(second.reused, 0);
    assert.match(second.hits[0].text, /24500/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("UI hygiene guards: desktop button types, browser locale clock, index drawer ARIA & tasks/reminders", () => {
  const deckHtml = readFileSync("public/desktop.html", "utf8");
  const deckJs = readFileSync("public/desktop.js", "utf8");
  const indexHtml = readFileSync("public/index.html", "utf8");

  assert.doesNotMatch(deckJs, /toLocaleString\(['"]en-IN['"]/, "clock should respect user locale");
  assert.match(deckHtml, /id="settingsNav"[^>]*type="button"|type="button"[^>]*id="settingsNav"/);
  assert.match(deckHtml, /id="nativeHelp"[^>]*type="button"|type="button"[^>]*id="nativeHelp"/);
  assert.match(deckHtml, /id="saveModel"[^>]*type="button"|type="button"[^>]*id="saveModel"/);

  assert.match(indexHtml, /id="tasksView"/);
  assert.match(indexHtml, /id="remindersView"/);
  assert.match(indexHtml, /aria-label="Memory, tasks and status"/);
  assert.match(indexHtml, /aria-label="Send message"/);
  assert.match(indexHtml, /loadTasksAndReminders\(\)/);
});

test("desktop UI mock contract stays aligned with desktop.js and server.js ({ text } payload)", () => {
  const deckJs = readFileSync("public/desktop.js", "utf8");
  const serverJs = readFileSync("src/server.js", "utf8");
  const uiScript = readFileSync("scripts/check-desktop-ui.cjs", "utf8");

  assert.match(deckJs, /api\('\/api\/desktop',\s*\{\s*text\s*\}\)/, "desktop.js must POST { text }");
  assert.match(serverJs, /Object\.hasOwn\(body,\s*"text"\)/, "server.js must handle { text }");
  assert.match(uiScript, /Object\.hasOwn\(body,\s*'text'\)/, "check-desktop-ui.cjs mock must handle { text } (regression for PR #259 timeout)");
  assert.doesNotMatch(uiScript, /if\s*\(\s*body\.command\s*\)/, "check-desktop-ui.cjs must not check stale body.command key");
  assert.match(uiScript, /ollama:\s*\{\s*ok:\s*false,\s*models:\s*\[\]/, "check-desktop-ui.cjs /api/models mock must match real server shape");
  assert.match(uiScript, /\/api\/session\//, "check-desktop-ui.cjs must match singular /api/session/ route");
});

test("memory drawer displays fact source and valid saved date via textContent", () => {
  const indexHtml = readFileSync("public/index.html", "utf8");
  const loadStart = indexHtml.indexOf("async function loadMemory()");
  assert.ok(loadStart >= 0, "loadMemory() must exist");
  const loadBlock = indexHtml.slice(loadStart, indexHtml.indexOf("catch {}", loadStart));
  assert.match(loadBlock, /\bf\.source\b/, "loadMemory() must read f.source");
  assert.match(loadBlock, /\bf\.at\b/, "loadMemory() must read f.at");
  assert.match(loadBlock, /memory\.source/, "loadMemory() must use memory.source i18n key");
  assert.match(loadBlock, /memory\.sourceNotRecorded/, "loadMemory() must use memory.sourceNotRecorded i18n key");
  assert.match(loadBlock, /memory\.saved/, "loadMemory() must use memory.saved i18n key");
  assert.match(loadBlock, /Number\.isNaN\([^)]*getTime\(\)\)/, "loadMemory() must guard invalid f.at dates");
  assert.doesNotMatch(loadBlock, /toLocaleString\(['"]en-IN['"]/, "saved date must respect user locale");
  assert.doesNotMatch(loadBlock, /innerHTML/, "memory drawer must not use innerHTML");
});

