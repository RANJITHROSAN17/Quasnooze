/**
 * benchmarks-svg.js — dual-theme (GitHub light/dark) benchmark cards for the
 * README, generated from the committed bench baseline so the graphic can
 * never drift from the numbers the freshness guard enforces.
 *
 *   node scripts/benchmarks-svg.js           regenerate assets/benchmarks-{dark,light}.svg
 *   node scripts/benchmarks-svg.js --check   fail if the committed cards are stale
 *
 * Source of truth: test-fixtures/bench/v1/baseline.json (the same file
 * scripts/bench.js and test/bench.test.js measure against). The one row not
 * stored in the baseline is verified execution: its 20-fault corpus is proven
 * by test/verify.test.js (see scripts/bench.js), so the count is pinned here
 * as a constant and guarded by that test.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const BASELINE_PATH = join(ROOT, "test-fixtures", "bench", "v1", "baseline.json");

export const BENCHMARK_SVG_PATHS = Object.freeze({
  dark: join(ROOT, "assets", "benchmarks-dark.svg"),
  light: join(ROOT, "assets", "benchmarks-light.svg"),
});

// Proven by test/verify.test.js: 20 injected faults, 20/20 verdicts, 0 silent
// wrong-successes. Not stored in baseline.json (see scripts/bench.js).
const VERIFIED_FAULTS = 20;

const THEMES = Object.freeze({
  dark: Object.freeze({
    bg: "#0d1117",
    border: "#30363d",
    title: "#f0f6fc",
    subtitle: "#8b949e",
    label: "#c9d1d9",
    track: "#21262d",
    accentText: "#58a6ff",
    subText: "#8b949e",
    footer: "#8b949e",
  }),
  light: Object.freeze({
    bg: "#ffffff",
    border: "#d0d7de",
    title: "#1f2328",
    subtitle: "#656d76",
    label: "#1f2328",
    track: "#eaeef2",
    accentText: "#0969da",
    subText: "#656d76",
    footer: "#656d76",
  }),
});

const FONT_STACK = `-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif`;
const MONO_STACK = `ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace`;
// Attribute-safe copies (the stacks contain double quotes).
const FONT_ATTR = FONT_STACK.replaceAll('"', "&quot;");
const MONO_ATTR = MONO_STACK.replaceAll('"', "&quot;");

const escapeXml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function needNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`benchmarks-svg: baseline is missing numeric field ${name} — re-run \`npm run bench\` first.`);
  }
  return value;
}

const formatPct = (fraction) => {
  const pct = fraction * 100;
  return pct >= 99.95 ? "100%" : `${pct.toFixed(1)}%`;
};

/** Ordered card rows derived from the baseline (single source of truth). */
export function buildBenchmarkRows(baseline) {
  const fast = baseline?.fast_path || {};
  const conv = baseline?.conversation || {};
  const ret = baseline?.retrieval || {};
  const speech = baseline?.speech || {};
  const feat = baseline?.features || {};
  const matched = needNumber(fast.matched, "fast_path.matched");
  const positives = needNumber(fast.positives, "fast_path.positives");
  const wrongRoutes = needNumber(fast.wrong_routes, "fast_path.wrong_routes");
  const negatives = needNumber(fast.negatives, "fast_path.negatives");
  const convPassed = needNumber(conv.passed, "conversation.passed");
  const convGated = needNumber(conv.gated, "conversation.gated");
  const recall1 = needNumber(ret.recall_at_1, "retrieval.recall_at_1");
  const recall5 = needNumber(ret.recall_at_5, "retrieval.recall_at_5");
  const mrr5 = needNumber(ret.mrr_at_5, "retrieval.mrr_at_5");
  const clean = needNumber(speech.clean, "speech.clean");
  const accented = needNumber(speech.accented, "speech.accented");
  const noisy = needNumber(speech.noisy, "speech.noisy");
  const numbersNames = needNumber(speech.numbers_names, "speech.numbers_names");
  needNumber(speech.utterances, "speech.utterances");
  const ptBatched = needNumber(feat.parallel_tools_batched, "features.parallel_tools_batched");
  const ptExpected = needNumber(feat.parallel_tools_expected, "features.parallel_tools_expected");
  const ptBatches = needNumber(feat.parallel_tools_batches, "features.parallel_tools_batches");
  const teleCaptured = needNumber(feat.telemetry_captured, "features.telemetry_captured");
  const teleFields = needNumber(feat.telemetry_fields, "features.telemetry_fields");
  const retryPassed = needNumber(feat.retry_passed, "features.retry_passed");
  const retryScenarios = needNumber(feat.retry_scenarios, "features.retry_scenarios");
  const defPassed = needNumber(feat.defaults_passed, "features.defaults_passed");
  const defTotal = needNumber(feat.defaults_total, "features.defaults_total");

  return [
    {
      label: "Fast-path routing — deterministic intents matched",
      pct: positives ? (matched / positives) * 100 : 100,
      value: `${matched}/${positives}`,
      sub: `· ${wrongRoutes}/${negatives} wrong`,
      gradient: "gradient_cyan",
    },
    {
      label: "Conversation bench — deterministically gated turns",
      pct: convGated ? (convPassed / convGated) * 100 : 100,
      value: `${convPassed}/${convGated}`,
      sub: "",
      gradient: "gradient_indigo",
    },
    {
      label: "Verified execution — fault-injection verdicts correct",
      pct: 100,
      value: `${VERIFIED_FAULTS}/${VERIFIED_FAULTS}`,
      sub: "· 0 silent failures",
      gradient: "gradient_purple",
    },
    {
      label: "Retrieval — Recall@1 / Recall@5 · MRR@5",
      pct: recall5 * 100,
      value: `${recall1.toFixed(2)} / ${recall5.toFixed(2)}`,
      sub: `· MRR@5 ${mrr5.toFixed(2)}`,
      gradient: "gradient_cyan",
    },
    {
      label: "Speech commands — clean (synthetic text, no mic)",
      pct: clean * 100,
      value: formatPct(clean),
      sub: "",
      gradient: "gradient_indigo",
    },
    {
      label: "Speech commands — accented (synthetic text, no mic)",
      pct: accented * 100,
      value: formatPct(accented),
      sub: "",
      gradient: "gradient_amber",
    },
    {
      label: "Speech commands — noisy (synthetic text, no mic)",
      pct: noisy * 100,
      value: formatPct(noisy),
      sub: "",
      gradient: "gradient_amber",
    },
    {
      label: "Speech commands — numbers & names (synthetic text, no mic)",
      pct: numbersNames * 100,
      value: formatPct(numbersNames),
      sub: "· weakest",
      gradient: "gradient_amber",
    },
    {
      label: "Parallel tool calls — independent read-only batched",
      pct: ptExpected ? (ptBatched / ptExpected) * 100 : 100,
      value: `${ptBatched}/${ptExpected}`,
      sub: `· ${ptBatches} batch(es)`,
      gradient: "gradient_green",
    },
    {
      label: "Token telemetry — provider-reported usage captured",
      pct: teleFields ? (teleCaptured / teleFields) * 100 : 100,
      value: `${teleCaptured}/${teleFields}`,
      sub: "· fields",
      gradient: "gradient_green",
    },
    {
      label: "Retry with backoff — transient failures recovered",
      pct: retryScenarios ? (retryPassed / retryScenarios) * 100 : 100,
      value: `${retryPassed}/${retryScenarios}`,
      sub: "· scenarios",
      gradient: "gradient_green",
    },
    {
      label: "Model defaults — current catalogue entries",
      pct: defTotal ? (defPassed / defTotal) * 100 : 100,
      value: `${defPassed}/${defTotal}`,
      sub: "· shipped defaults",
      gradient: "gradient_green",
    },
  ];
}

export function renderBenchmarksSvg(themeName, baseline) {
  const palette = THEMES[themeName];
  if (!palette) throw new Error(`benchmarks-svg: unknown theme "${themeName}" (expected dark|light).`);
  const rows = buildBenchmarkRows(baseline);
  const utterances = needNumber(baseline?.speech?.utterances, "speech.utterances");

  const width = 860;
  const paddingX = 28;
  const startY = 92;
  const rowHeight = 54;
  const barWidth = 610;
  const barHeight = 12;
  const totalHeight = startY + rows.length * rowHeight + 42;
  const textX = paddingX + barWidth + 16;

  const rowsSvg = rows
    .map((item, i) => {
      const y = startY + i * rowHeight;
      const fillWidth = item.pct > 0 ? Math.max(8, Math.round((item.pct / 100) * barWidth * 10) / 10) : 0;
      // Presentation attributes (not a <style> block) so the card survives
      // every SVG sanitizer/proxy exactly as generated.
      return [
        `<g transform="translate(0, ${y})">`,
        `  <text x="${paddingX}" y="0" font-family="${FONT_ATTR}" font-size="13" font-weight="500" fill="${palette.label}">${escapeXml(item.label)}</text>`,
        `  <rect x="${paddingX}" y="10" width="${barWidth}" height="${barHeight}" rx="6" fill="${palette.track}" />`,
        `  <rect x="${paddingX}" y="10" width="${fillWidth}" height="${barHeight}" rx="6" fill="url(#${item.gradient})" />`,
        `  <text x="${textX}" y="20" font-family="${MONO_ATTR}" font-size="12.5" font-weight="600"><tspan fill="${palette.accentText}">${escapeXml(item.value)}</tspan><tspan fill="${palette.subText}" font-weight="500"> ${escapeXml(item.sub)}</tspan></text>`,
        `</g>`,
      ].join("\n");
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalHeight}" viewBox="0 0 ${width} ${totalHeight}" role="img" aria-label="Quasnooze measured benchmark results">
  <title>Quasnooze — measured, reproducible results</title>
  <desc>Offline synthetic corpora shipped in this repo. Speech evaluated on synthetic text (${utterances} utterances), not a physical microphone.</desc>
  <defs>
    <linearGradient id="gradient_cyan" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#06b6d4" />
      <stop offset="100%" stop-color="#3b82f6" />
    </linearGradient>
    <linearGradient id="gradient_indigo" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#3b82f6" />
      <stop offset="100%" stop-color="#8b5cf6" />
    </linearGradient>
    <linearGradient id="gradient_purple" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d946ef" />
      <stop offset="100%" stop-color="#8b5cf6" />
    </linearGradient>
    <linearGradient id="gradient_amber" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#f59e0b" />
      <stop offset="100%" stop-color="#fbbf24" />
    </linearGradient>
    <linearGradient id="gradient_green" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#10b981" />
      <stop offset="100%" stop-color="#22c55e" />
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${totalHeight - 1}" rx="12" fill="${palette.bg}" stroke="${palette.border}" />
  <text x="${paddingX}" y="36" font-family="${FONT_ATTR}" font-size="18" font-weight="700" fill="${palette.title}">Quasnooze — measured, reproducible results</text>
  <text x="${paddingX}" y="56" font-family="${FONT_ATTR}" font-size="12" fill="${palette.subtitle}">Offline synthetic corpora shipped in this repo · reproduce: npm run bench:check · full tables: docs/RESULTS.md</text>
${rowsSvg}
  <text x="${paddingX}" y="${totalHeight - 18}" font-family="${FONT_ATTR}" font-size="11.5" fill="${palette.footer}">Speech: ${utterances} synthetic utterances · Does not measure a physical microphone, spontaneous phrasing, or a named model's intelligence.</text>
</svg>
`;
}

function loadBaseline() {
  return JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
}

function main(argv = process.argv.slice(2)) {
  const baseline = loadBaseline();
  if (argv.includes("--check")) {
    let stale = false;
    for (const [theme, path] of Object.entries(BENCHMARK_SVG_PATHS)) {
      let committed = null;
      try {
        committed = readFileSync(path, "utf8");
      } catch {
        committed = null;
      }
      if (committed !== renderBenchmarksSvg(theme, baseline)) {
        console.error(`✗ ${path} is stale or missing — run \`npm run benchmarks:svg\``);
        stale = true;
      }
    }
    if (stale) process.exit(1);
    console.log("✓ benchmarks-svg: fresh — both theme cards match the committed baseline.");
    return;
  }
  for (const [theme, path] of Object.entries(BENCHMARK_SVG_PATHS)) {
    writeFileSync(path, renderBenchmarksSvg(theme, baseline));
    console.log(`✓ wrote ${path}`);
  }
}

const invokedAsScript =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsScript) main();
