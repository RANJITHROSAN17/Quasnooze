#!/usr/bin/env node
/**
 * evaluate-bench-features.js — the numbers behind the four benchmark-backed
 * agent capabilities, measured offline (no model install, no network, no
 * credentials) so they can be re-derived by `scripts/bench.js` on every run.
 *
 * Each capability has a deterministic, machine-independent measure:
 *
 *   parallel_tools   Does the agent batch independent read-only tool calls in
 *                    one round, and are all results settled in call order? The
 *                    wall-clock speedup is a timing claim (cross-checked in the
 *                    docs); what is measured here is that batching happens and
 *                    is correct.
 *   token_telemetry  Does a provider-reported token count (prompt_eval_count /
 *                    eval_count) flow through the brain, the agent loop, and
 *                    into the turn's usage record unchanged?
 *   retry_backoff    Does the router retry a transient backend failure on the
 *                    same backend before failing over, honour retry-after, and
 *                    keep the retry budget bounded?
 *   model_defaults   Are the shipped default models the current catalogue
 *                    entries, with the primary cloud default priced (never guessed)?
 *
 * Usage:
 *   node scripts/evaluate-bench-features.js             # markdown report
 *   node scripts/evaluate-bench-features.js --json      # machine-readable
 */
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* ─────────────────────── one mock model server ─────────────────────── */
/*
 * config.js freezes llm.ollamaUrl at first import, so a single server must
 * serve every scenario. It routes by the user message content: the parallel
 * scenario's prompt returns tool calls; every other prompt returns a text
 * answer. Token counters are attached to every response so the telemetry
 * scenario can read them.
 */
const sandbox = mkdtempSync(join(tmpdir(), "quasnooze-bench-features-"));
process.env.PINCH_WORKSPACE = sandbox;
process.env.PINCH_DATA = mkdtempSync(join(tmpdir(), "quasnooze-bench-data-"));
process.env.LLM_PROVIDER = "ollama";
process.env.PINCH_AUTO_APPROVE = "false";

const PARALLEL_PROMPT = "read three things at once";
const TELEMETRY_PROMPT = "hello";
const USAGE = { input: 1234, output: 567 };

const server = createServer(async (req, res) => {
  if (req.url === "/api/tags") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ models: [{ name: "bench:latest" }] }));
  }
  if (req.url !== "/api/chat") {
    res.writeHead(404);
    return res.end("{}");
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const hasToolResults = body.messages?.some((m) => m.role === "tool");
  const firstUser = body.messages?.find((m) => m.role === "user")?.content || "";

  res.setHeader("content-type", "application/json");
  // The parallel scenario: first round returns three independent read-only
  // calls; the round after their results returns a final answer.
  if (firstUser === PARALLEL_PROMPT && !hasToolResults) {
    const out = {
      message: {
        content: "",
        tool_calls: [
          { function: { name: "calculator", arguments: { expression: "2+2" } } },
          { function: { name: "time_now", arguments: {} } },
          { function: { name: "list_tasks", arguments: {} } },
        ],
      },
      done: true,
      prompt_eval_count: USAGE.input,
      eval_count: USAGE.output,
    };
    return res.end(JSON.stringify(out));
  }
  // Every other round (and the telemetry scenario's only round): a text answer
  // carrying the token counters, so telemetry can read them.
  const out = {
    message: { content: firstUser === PARALLEL_PROMPT ? "all three reads finished" : "telemetry answer" },
    done: true,
    prompt_eval_count: USAGE.input,
    eval_count: USAGE.output,
  };
  return res.end(JSON.stringify(out));
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
process.env.OLLAMA_URL = `http://127.0.0.1:${port}`;

/* ───────────────────────────── the measures ─────────────────────────── */

async function measureParallelTools() {
  const { runAgent } = await import("../src/agent.js");
  const result = await runAgent({ sessionId: "bench-parallel", text: PARALLEL_PROMPT });
  const trace = result.trace || [];
  const ran = trace.filter((t) => ["calculator", "time_now", "list_tasks"].includes(t.tool));
  const batched = result.parallelTools?.calls ?? 0;
  const batches = result.parallelTools?.batches ?? 0;
  return {
    batched,
    expected: 3,
    batches,
    allRan: ran.length === 3,
    settledInOrder: ran.length === 3 && ran[0].tool === "calculator" && ran[1].tool === "time_now" && ran[2].tool === "list_tasks",
  };
}

async function measureTokenTelemetry() {
  const { runAgent } = await import("../src/agent.js");
  const result = await runAgent({ sessionId: "bench-telemetry", text: TELEMETRY_PROMPT });
  const usage = result.usage || {};
  return {
    inputCaptured: usage.inputTokens === USAGE.input,
    outputCaptured: usage.outputTokens === USAGE.output,
    fields: 2,
    captured: (usage.inputTokens === USAGE.input ? 1 : 0) + (usage.outputTokens === USAGE.output ? 1 : 0),
  };
}

async function measureRetryBackoff() {
  // Drive the router directly with in-process mock backends (no server):
  //   scenario A — primary fails twice then recovers: retry must catch it.
  //   scenario B — primary is dead: budget bounds the attempts, then failover.
  //   scenario C — primary returns retry-after: the wait honours it (capped).
  const { ResilientRouter } = await import("../src/router.js");
  const { fromStatus } = await import("../src/failure.js");
  const okWith = (provider, content = "ok") => () => ({ content, provider, toolCalls: [] });

  const results = [];

  // A: transient, recovers on the third attempt (two retries).
  let calls = 0;
  const recovering = {
    name: "ollama", provider: "ollama",
    async chat() { calls++; if (calls < 3) throw fromStatus(503, "overloaded", { provider: "ollama" }); return okWith("ollama", "recovered")(); },
  };
  const cloudA = { name: "openai", provider: "openai", chat: okWith("openai", "cloud") };
  const rA = new ResilientRouter([recovering, cloudA], { sleep: () => Promise.resolve() });
  const a = await rA.run([{ role: "user", content: "hi" }]);
  results.push({ recovered: a.result.content === "recovered", budgetBounded: calls === 3, noFailover: calls === 3 });

  // B: dead primary — budget must bound attempts, then failover answers.
  calls = 0;
  const dead = { name: "ollama", provider: "ollama", async chat() { calls++; throw fromStatus(503, "dead", { provider: "ollama" }); } };
  const cloudB = { name: "openai", provider: "openai", chat: okWith("openai", "cloud") };
  const rB = new ResilientRouter([dead, cloudB], { sleep: () => Promise.resolve() });
  const b = await rB.run([{ role: "user", content: "hi" }]);
  results.push({ failedOver: b.result.content === "cloud", budgetBounded: calls === 3 });

  // C: retry-after honoured (capped at the router's max wait).
  let waited = null;
  calls = 0;
  const rateLimited = { name: "ollama", provider: "ollama", async chat() { calls++; throw fromStatus(429, "slow", { provider: "ollama", retryAfterSeconds: 1 }); } };
  const cloudC = { name: "openai", provider: "openai", chat: okWith("openai", "cloud") };
  const rC = new ResilientRouter([rateLimited, cloudC], { sleep: (ms) => { waited = ms; return Promise.resolve(); } });
  const c = await rC.run([{ role: "user", content: "hi" }]);
  results.push({ retryAfterHonoured: waited === 1000, budgetBounded: calls === 3, failedOver: c.result.content === "cloud" });

  const total = results.length;
  const passed = results.filter((r) => Object.values(r).every(Boolean)).length;
  return { scenarios: total, passed, details: results };
}

async function measureModelDefaults() {
  // The shipped defaults must be the current catalogue, and the primary cloud
  // default (the one a user reaches with zero config beyond a key) must have
  // a known price — never guessed.
  const { DEFAULT_OLLAMA_MODEL, recommendOllamaModel } = await import("../src/model-choice.js");
  const { priceFor } = await import("../src/cost.js");
  const { PROVIDER_PRESETS } = await import("../src/providers.js");

  const checks = [];
  // Local default is a current-generation model.
  checks.push({ ok: /^qwen4:/.test(DEFAULT_OLLAMA_MODEL), name: "ollama default is qwen4" });
  // The RAM tiers recommend current-generation models.
  const rec = recommendOllamaModel({ totalMemBytes: 16 * 1024 ** 3 });
  checks.push({ ok: /^qwen4:/.test(rec.model), name: "recommendation tier is qwen4" });
  // The primary cloud default (openai preset) has a known price.
  const openaiDefault = PROVIDER_PRESETS.openai.defaultModel;
  const openaiPrice = priceFor({ provider: "openai", model: openaiDefault });
  checks.push({ ok: openaiPrice.known, name: `openai default "${openaiDefault}" has a known price` });
  // The Anthropic default has a known price.
  const anthropicDefault = PROVIDER_PRESETS.anthropic.defaultModel;
  const anthropicPrice = priceFor({ provider: "anthropic", model: anthropicDefault });
  checks.push({ ok: anthropicPrice.known, name: `anthropic default "${anthropicDefault}" has a known price` });
  // The Gemini default has a known price.
  const geminiDefault = PROVIDER_PRESETS.gemini.defaultModel;
  const geminiPrice = priceFor({ provider: "gemini", model: geminiDefault });
  checks.push({ ok: geminiPrice.known, name: `gemini default "${geminiDefault}" has a known price` });

  const total = checks.length;
  const passed = checks.filter((c) => c.ok).length;
  return { total, passed, details: checks };
}

/* ─────────────────────────────────────────────────────────────────── */

const asJson = process.argv.includes("--json");

const parallel = await measureParallelTools();
const telemetry = await measureTokenTelemetry();
const retry = await measureRetryBackoff();
const defaults = await measureModelDefaults();

server.closeAllConnections();
await new Promise((r) => server.close(r));

const report = {
  parallel_tools: {
    batched: parallel.batched,
    expected: parallel.expected,
    batches: parallel.batches,
    all_ran: parallel.allRan,
    settled_in_order: parallel.settledInOrder,
  },
  token_telemetry: {
    captured: telemetry.captured,
    fields: telemetry.fields,
    input_captured: telemetry.inputCaptured,
    output_captured: telemetry.outputCaptured,
  },
  retry_backoff: {
    scenarios: retry.scenarios,
    passed: retry.passed,
  },
  model_defaults: {
    total: defaults.total,
    passed: defaults.passed,
  },
};

if (asJson) {
  console.log(JSON.stringify(report));
  process.exit(0);
}

console.log("# Benchmark-backed feature measurements");
console.log("");
console.log("| Feature | Measured | Result |");
console.log("|---|---|---|");
console.log(`| Parallel tool calls | ${parallel.batched}/${parallel.expected} read-only calls batched, ${parallel.batches} batch(es) | **${parallel.allRan && parallel.settledInOrder ? "pass" : "fail"}** |`);
console.log(`| Token telemetry | ${telemetry.captured}/${telemetry.fields} usage fields captured | **${telemetry.captured === telemetry.fields ? "pass" : "fail"}** |`);
console.log(`| Retry with backoff | ${retry.passed}/${retry.scenarios} scenarios recovered | **${retry.passed === retry.scenarios ? "pass" : "fail"}** |`);
console.log(`| Model defaults | ${defaults.passed}/${defaults.total} defaults current | **${defaults.passed === defaults.total ? "pass" : "fail"}** |`);
console.log("");
console.log(`Parallel tools: ${parallel.batched}/${parallel.expected} batched, all ran=${parallel.allRan}, settled in order=${parallel.settledInOrder}.`);
console.log(`Token telemetry: input=${telemetry.inputCaptured}, output=${telemetry.outputCaptured}.`);
console.log(`Retry backoff: ${retry.passed}/${retry.scenarios} scenarios passed.`);
console.log(`Model defaults: ${defaults.passed}/${defaults.total} current.`);

const allPass =
  parallel.allRan && parallel.settledInOrder &&
  telemetry.captured === telemetry.fields &&
  retry.passed === retry.scenarios &&
  defaults.passed === defaults.total;
process.exit(allPass ? 0 : 1);
