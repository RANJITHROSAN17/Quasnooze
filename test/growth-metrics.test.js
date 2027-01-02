import { test } from "node:test";
import assert from "node:assert/strict";
import { formatRow, fetchGrowth } from "../scripts/growth-metrics.js";

test("formatRow renders a complete LAUNCH.md metrics row", () => {
  const row = formatRow({
    weekOf: "2026-12-28",
    stars: 12,
    watchers: 12,
    forks: 21,
    npmWeek: 340,
    referrer: "Show HN",
    note: "launch week",
  });
  assert.equal(row, "| 2026-12-28 | 12 | 12 | 21 | 340 | Show HN | launch week |");
});

test("formatRow renders missing figures as dashes, never invents numbers", () => {
  const row = formatRow({ weekOf: "2026-12-28", stars: 1, watchers: null, forks: undefined, npmWeek: null });
  assert.equal(row, "| 2026-12-28 | 1 | — | — | — | — | — |");
});

test("formatRow refuses to guess a date", () => {
  assert.throws(() => formatRow({ stars: 1 }), /weekOf/);
});

test("fetchGrowth maps GitHub + npm shapes (subscribers_count is watchers)", async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    const parsed = new URL(url);
    if (parsed.hostname === "api.github.com") {
      return { ok: true, status: 200, json: async () => ({ stargazers_count: 42, subscribers_count: 7, watchers_count: 42, forks_count: 3 }) };
    }
    return { ok: true, status: 200, json: async () => ({ downloads: 1234, package: "quasnooze" }) };
  };
  const figures = await fetchGrowth({ fetchImpl: fakeFetch, token: null, weekOf: "2026-12-28" });
  assert.deepEqual(figures, { weekOf: "2026-12-28", stars: 42, watchers: 7, forks: 3, npmWeek: 1234 });
  assert.equal(calls.length, 2);
  assert.match(calls[1], /downloads\/point\/last-week\/quasnooze/);
});

test("fetchGrowth fails loudly on HTTP errors instead of returning partial figures", async () => {
  const fakeFetch = async () => ({ ok: false, status: 403, json: async () => ({}) });
  await assert.rejects(() => fetchGrowth({ fetchImpl: fakeFetch, token: null }), /HTTP 403/);
});
