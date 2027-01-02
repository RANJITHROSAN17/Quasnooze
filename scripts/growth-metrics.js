#!/usr/bin/env node
/**
 * scripts/growth-metrics.js — one weekly row for the metrics table in
 * docs/LAUNCH.md, fetched live so the numbers are never typed from memory.
 *
 *   node scripts/growth-metrics.js
 *   node scripts/growth-metrics.js --week-of=2027-01-04 --referrer="Show HN" --note="launch week"
 *
 * Sources: GitHub REST (stars / subscribers / forks) and the npm registry
 * downloads API (last-week installs for quasnooze). Set
 * GH_TOKEN or GITHUB_TOKEN to raise the GitHub rate limit. A failed
 * fetch fails loudly — a guessed row is worse than no row.
 */
import { pathToFileURL } from "node:url";

const REPO = "Quasynvo/Quasnooze";
const NPM_PACKAGE = "quasnooze";

function cell(value) {
  return value === null || value === undefined || value === "" ? "—" : String(value);
}

/** Pure formatter for one docs/LAUNCH.md metrics-table row. */
export function formatRow({ weekOf, stars, watchers, forks, npmWeek, referrer = "—", note = "" } = {}) {
  if (!weekOf) throw new Error("formatRow: weekOf (YYYY-MM-DD) is required");
  return `| ${weekOf} | ${cell(stars)} | ${cell(watchers)} | ${cell(forks)} | ${cell(npmWeek)} | ${cell(referrer)} | ${cell(note)} |`;
}

async function getJson(url, fetchImpl, headers) {
  const res = await fetchImpl(url, { headers });
  if (!res.ok) throw new Error(`GET ${url} → HTTP ${res.status}`);
  return res.json();
}

/** Fetch repo + npm figures and map them to formatRow() input. */
export async function fetchGrowth({ fetchImpl = fetch, token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN, weekOf } = {}) {
  const headers = { accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const repo = await getJson(`https://api.github.com/repos/${REPO}`, fetchImpl, headers);
  const npm = await getJson(
    `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(NPM_PACKAGE)}`,
    fetchImpl,
    {}
  );
  return {
    weekOf: weekOf || new Date().toISOString().slice(0, 10),
    stars: repo.stargazers_count ?? null,
    watchers: repo.subscribers_count ?? repo.watchers_count ?? null,
    forks: repo.forks_count ?? null,
    npmWeek: typeof npm.downloads === "number" ? npm.downloads : null,
  };
}

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    const m = arg.match(/^--(week-of|referrer|note)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const figures = await fetchGrowth({ weekOf: args["week-of"] });
  console.log(formatRow({ ...figures, referrer: args.referrer, note: args.note }));
}

const invokedAsScript =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  main().catch((err) => {
    const cause = err.cause ? ` (${err.cause.message || err.cause})` : "";
    console.error(`growth-metrics: ${err.message}${cause}`);
    process.exit(1);
  });
}
