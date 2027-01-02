/**
 * cost.js — what the turns actually cost, priced locally.
 *
 * Two reasons this is here and not in a dashboard:
 *
 *   1. The honest one. A local model costs nothing to run, and "free" is a
 *      feature. But the moment someone points Quasnooze at a paid provider, the
 *      absence of a number is the problem — you cannot decide to stop spending
 *      money you are not measuring.
 *   2. The measurement problem. A price table is a fact with an expiry date.
 *      Prices change, a table rots, and a number presented without its date is
 *      a guess wearing a currency symbol. So every report carries the date the
 *      table was checked, and a model that is not in the table reports
 *      "unknown" — never 0, which would read as free.
 *
 * Tokens come from the existing telemetry log (data/telemetry.ndjson): one
 * NDJSON line per turn, already written, already local. Nothing new is measured;
 * this only puts a price on what was already counted.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";

/** The date these numbers were read. Anything older than a quarter is a warning. */
export const PRICE_TABLE_DATE = "2026-11-01";

/**
 * USD per 1,000,000 tokens, { in, out }.
 *
 * Only the models this product can actually be pointed at. A model absent from
 * this table is reported as unknown rather than guessed — an invented price is
 * worse than no price, because it gets budgeted against.
 */
export const PRICES = Object.freeze({
  "gpt-4o": { in: 2.5, out: 10 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4.1": { in: 2, out: 8 },
  "gpt-4.1-mini": { in: 0.4, out: 1.6 },
  "gpt-4.1-nano": { in: 0.1, out: 0.4 },
  "o3-mini": { in: 1.1, out: 4.4 },
  "claude-3-5-haiku": { in: 0.8, out: 4 },
  "claude-sonnet-4": { in: 3, out: 15 },
  "claude-sonnet-4-5": { in: 3, out: 15 },
  "claude-opus-4": { in: 15, out: 75 },
  "deepseek-chat": { in: 0.27, out: 1.1 },
  "gemini-1.5-flash": { in: 0.075, out: 0.3 },
  "gemini-2.0-flash": { in: 0.1, out: 0.4 },
  "gemini-2.5-flash": { in: 0.3, out: 2.5 },
});

/** A local model runs on your own hardware: no per-token price exists. */
export const LOCAL_PROVIDERS = new Set(["ollama", "mock", "llama.cpp", "llamacpp", "lmstudio"]);

export function priceFor({ provider, model }) {
  if (LOCAL_PROVIDERS.has(String(provider || "").toLowerCase())) {
    return { known: true, local: true, in: 0, out: 0, model: model || provider };
  }
  const key = String(model || "").toLowerCase();
  const exact = PRICES[key];
  if (exact) return { known: true, local: false, ...exact, model: key };
  // Prefix match, longest first: "gpt-4o-mini-2024-07-18" is a gpt-4o-mini.
  const candidates = Object.keys(PRICES)
    .filter((k) => key.startsWith(k))
    .sort((a, b) => b.length - a.length);
  if (candidates.length) return { known: true, local: false, ...PRICES[candidates[0]], model: candidates[0] };
  return { known: false, local: false, model: key || "(unnamed)" };
}

/**
 * Telemetry records total tokens per turn, not the input/output split — the
 * providers do not all report it the same way and inventing a split would fake
 * precision. So cost is reported as a range: everything at the input price to
 * everything at the output price. The real number is inside it, and saying so is
 * more useful than a confident middle.
 */
export function costOfTurn(turn) {
  const price = priceFor(turn);
  const tokens = Number(turn.tokens) || 0;
  if (!price.known) return { state: "unknown", tokens, price };
  if (price.local) return { state: "local", tokens, price, low: 0, high: 0 };
  const per = 1_000_000;
  return {
    state: "priced",
    tokens,
    price,
    low: (tokens * price.in) / per,
    high: (tokens * price.out) / per,
  };
}

function readTurns() {
  const file = join(config.dataDir, "telemetry.ndjson");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((r) => r && r.kind === "turn");
}

/**
 * @param {object} [opts]
 * @param {number} [opts.days] window, default 30
 * @param {Date}   [opts.now]
 */
export function costSummary({ days = 30, now = new Date() } = {}) {
  const since = now.getTime() - days * 86_400_000;
  const turns = readTurns().filter((t) => {
    const ts = Date.parse(t.ts || t.at || "");
    return Number.isFinite(ts) ? ts >= since : true; // no timestamp = count it, do not hide it
  });

  const byModel = new Map();
  let unknownTokens = 0;
  let unknownTurns = 0;
  let localTurns = 0;
  let low = 0;
  let high = 0;
  let tokens = 0;

  for (const turn of turns) {
    const c = costOfTurn(turn);
    tokens += c.tokens;
    const key = c.price.model || "(unnamed)";
    const row = byModel.get(key) || { model: key, state: c.state, turns: 0, tokens: 0, low: 0, high: 0 };
    row.turns += 1;
    row.tokens += c.tokens;
    if (c.state === "priced") {
      row.low += c.low;
      row.high += c.high;
      low += c.low;
      high += c.high;
    } else if (c.state === "local") {
      localTurns += 1;
    } else {
      unknownTurns += 1;
      unknownTokens += c.tokens;
    }
    byModel.set(key, row);
  }

  return {
    days,
    since: new Date(since).toISOString(),
    turns: turns.length,
    tokens,
    localTurns,
    unknownTurns,
    unknownTokens,
    low: Number(low.toFixed(4)),
    high: Number(high.toFixed(4)),
    priceTableDate: PRICE_TABLE_DATE,
    models: [...byModel.values()].sort((a, b) => b.tokens - a.tokens),
  };
}

const usd = (n) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;

/** The text `quasnooze cost` prints. */
export function costReport({ days = 30, json = false } = {}) {
  const s = costSummary({ days });
  if (json) return JSON.stringify(s, null, 2);

  if (!s.turns) {
    return `No turns recorded in ${days} days.\nTelemetry is written per turn to data/telemetry.ndjson; run something first.`;
  }

  const lines = [
    "",
    `  last ${days} days · ${s.turns} turns · ${s.tokens.toLocaleString()} tokens`,
    "",
  ];

  for (const m of s.models) {
    const cost =
      m.state === "priced"
        ? `${usd(m.low)}–${usd(m.high)}`
        : m.state === "local"
          ? "free (runs on your hardware)"
          : "unknown model — not in the price table";
    lines.push(`  ${m.model.padEnd(24)} ${String(m.turns).padStart(5)} turns  ${String(m.tokens).padStart(10)} tokens  ${cost}`);
  }

  lines.push("");
  if (s.low || s.high) {
    lines.push(`  Spent      ${usd(s.low)}–${usd(s.high)}   (range: all-input to all-output pricing)`);
    lines.push(`  Because    telemetry records total tokens per turn, not the input/output split.`);
  }
  if (s.localTurns) lines.push(`  Local      ${s.localTurns} turns on a model you host — no per-token cost exists`);
  if (s.unknownTurns) {
    lines.push(`  Unknown    ${s.unknownTurns} turns (${s.unknownTokens.toLocaleString()} tokens) on a model not in the table`);
    lines.push(`             Prices are a fact with an expiry date; nothing is guessed to fill the gap.`);
  }
  lines.push(`  Priced as  ${s.priceTableDate} — set your provider's current prices in src/cost.js if they moved.`);
  lines.push("");
  return lines.join("\n");
}

/* ───────────────────────────── the cost ledger ──────────────────────────── */

/**
 * The per-turn ledger: one priced row per turn, newest first. This is the
 * "what did that cost?" view — tokens, model, latency, and an honest spend
 * range (all-input to all-output pricing; the real number is inside it).
 * Everything is computed from the local telemetry log. Zero network bytes.
 */
export function costLedger({ limit = 100 } = {}) {
  const rows = readTurns()
    .slice(-Math.max(1, limit))
    .map((t) => {
      const c = costOfTurn(t);
      return {
        ts: t.ts || t.at || null,
        model: c.price.model,
        provider: t.provider || null,
        tokens: c.tokens,
        latencyMs: Number(t.ms) || null,
        firstTextMs: Number(t.firstTextMs) || null,
        state: c.state,
        ...(c.state === "priced" ? { low: c.low, high: c.high } : c.state === "local" ? { low: 0, high: 0 } : {}),
      };
    });
  const total = rows.reduce(
    (acc, r) => ({
      tokens: acc.tokens + (r.tokens || 0),
      low: acc.low + (r.low || 0),
      high: acc.high + (r.high || 0),
    }),
    { tokens: 0, low: 0, high: 0 },
  );
  return { rows, total, priceTableDate: PRICE_TABLE_DATE };
}

/** Today's spend in USD, summed from the local ledger. `high` takes the
 *  all-output ceiling (the conservative number for a spend cap). */
export function todaySpendUsd({ high = true, now = new Date() } = {}) {
  const today = now.toISOString().slice(0, 10);
  return readTurns()
    .filter((t) => String(t.ts || t.at || "").slice(0, 10) === today)
    .reduce((sum, t) => {
      const c = costOfTurn(t);
      if (c.state !== "priced") return sum;
      return sum + (high ? c.high : c.low);
    }, 0);
}

/**
 * The spend-cap view for the control plane (src/control/gateway.js): the cap
 * is computed from the same local ledger the panel shows, so it survives
 * restarts and cannot be argued with — the number on screen is the number
 * enforced. Over the cap, gateway.route() refuses priced cloud backends.
 */
export function spendState({ limitUsd = 5, now = new Date() } = {}) {
  const spentUsd = todaySpendUsd({ high: true, now });
  return {
    limitUsd: Number(limitUsd),
    spentUsd: Number(spentUsd.toFixed(6)),
    overCap: spentUsd >= Number(limitUsd),
    day: now.toISOString().slice(0, 10),
    priceTableDate: PRICE_TABLE_DATE,
  };
}

/* ───────────────────────────── plan usage (#534) ────────────────────────── */

/**
 * The user's own plan, declared by them — never fetched from a provider.
 *
 * A subscription's allowance lives in the vendor's account portal, and
 * scraping it (or calling a private usage API with the user's key) would
 * be exactly the kind of surprise network call Quasnooze refuses to make.
 * Instead the owner declares their plan once — name, token/request limits,
 * USD budget, reset day — and this module compares the SAME local
 * telemetry ledger the cost views already read against those limits.
 * Zero network bytes; the numbers are only as honest as the declaration,
 * and the report says so.
 *
 * Env: PLAN_NAME, PLAN_TOKEN_LIMIT, PLAN_REQUEST_LIMIT, PLAN_BUDGET_USD,
 * PLAN_RESET_DAY (1–28, the day of month the allowance renews; default 1).
 * A limit of 0/empty means "not declared" and reports as unknown, never 0%.
 */
export function parsePlan(env = process.env) {
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const resetDayRaw = Number(env.PLAN_RESET_DAY);
  const resetDay = Number.isInteger(resetDayRaw) && resetDayRaw >= 1 && resetDayRaw <= 28 ? resetDayRaw : 1;
  return Object.freeze({
    name: String(env.PLAN_NAME || "").trim() || null,
    tokenLimit: num(env.PLAN_TOKEN_LIMIT),
    requestLimit: num(env.PLAN_REQUEST_LIMIT),
    budgetUsd: num(env.PLAN_BUDGET_USD || env.SPEND_CAP_USD),
    resetDay,
  });
}

/**
 * The current plan period [start, end) for a reset day. Pure and testable:
 * the period containing `now` starts on the most recent resetDay.
 */
export function planPeriodFor(resetDay, now = new Date()) {
  const day = Number.isInteger(resetDay) && resetDay >= 1 && resetDay <= 28 ? resetDay : 1;
  const start = new Date(now.getFullYear(), now.getMonth(), day);
  if (now < start) start.setMonth(start.getMonth() - 1);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, day);
  return { start, end };
}

function pctOf(used, limit) {
  if (limit == null) return null;
  return Math.min(999.9, Math.round((used / limit) * 1000) / 10);
}

/**
 * Usage vs. the declared plan, computed entirely from the local ledger.
 * `spend` uses the all-output ceiling (the conservative number), matching
 * spendState. Undeclared limits report null usage — never a fake 0%.
 */
export function planUsage({ env = process.env, now = new Date(), turns = null } = {}) {
  const plan = parsePlan(env);
  const period = planPeriodFor(plan.resetDay, now);
  const all = turns ?? readTurns();
  const inPeriod = all.filter((t) => {
    const ts = Date.parse(t.ts || t.at || "");
    return Number.isFinite(ts) ? ts >= period.start.getTime() && ts < period.end.getTime() : String(t.ts || t.at || "").slice(0, 10) >= period.start.toISOString().slice(0, 10);
  });
  let tokens = 0;
  let requests = 0;
  let spendLow = 0;
  let spendHigh = 0;
  for (const t of inPeriod) {
    const c = costOfTurn(t);
    tokens += c.tokens;
    requests += 1;
    if (c.state === "priced") { spendLow += c.low; spendHigh += c.high; }
  }
  const declared = plan.tokenLimit != null || plan.requestLimit != null || plan.budgetUsd != null;
  return {
    plan: plan.name,
    configured: declared,
    period: { start: period.start.toISOString(), end: period.end.toISOString(), resetDay: plan.resetDay },
    requests,
    tokens,
    spendUsd: { low: Number(spendLow.toFixed(4)), high: Number(spendHigh.toFixed(4)) },
    limits: { tokens: plan.tokenLimit, requests: plan.requestLimit, budgetUsd: plan.budgetUsd },
    usage: {
      tokensPct: pctOf(tokens, plan.tokenLimit),
      requestsPct: pctOf(requests, plan.requestLimit),
      budgetPct: pctOf(spendHigh, plan.budgetUsd),
    },
    priceTableDate: PRICE_TABLE_DATE,
    note: declared
      ? "Compared against the plan you declared locally; Quasnooze never asks the provider for your allowance."
      : "No plan limits declared — set PLAN_TOKEN_LIMIT / PLAN_REQUEST_LIMIT / PLAN_BUDGET_USD in .env to track against your subscription. Nothing is fetched from the provider.",
  };
}

/** The text `quasnooze usage` prints. */
export function usageReport({ env = process.env, now = new Date(), json = false } = {}) {
  const u = planUsage({ env, now });
  if (json) return JSON.stringify(u, null, 2);
  const lines = [
    "",
    `  plan        ${u.plan || "(not declared)"}`,
    `  period      ${u.period.start.slice(0, 10)} → ${u.period.end.slice(0, 10)} (resets on day ${u.period.resetDay})`,
    `  turns       ${u.requests} · ${u.tokens.toLocaleString()} tokens · $${u.spendUsd.low.toFixed(2)}–$${u.spendUsd.high.toFixed(2)} (priced locally)`,
    "",
  ];
  const row = (label, used, limit, pct) => {
    lines.push(limit == null
      ? `  ${label.padEnd(10)} ${used} used · no limit declared`
      : `  ${label.padEnd(10)} ${used} / ${limit.toLocaleString()} (${pct.toFixed(1)}%)`);
  };
  row("tokens", u.tokens.toLocaleString(), u.limits.tokens, u.usage.tokensPct);
  row("requests", u.requests, u.limits.requests, u.usage.requestsPct);
  row("budget", `$${u.spendUsd.high.toFixed(2)} (ceiling)`, u.limits.budgetUsd, u.usage.budgetPct);
  lines.push("", `  ${u.note}`, `  Priced as  ${u.priceTableDate} — see src/cost.js.`, "");
  return lines.join("\n");
}
