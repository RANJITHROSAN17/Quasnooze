# SEO content map — long-tail queries → pages that answer them

Implements issue #446's map. Rule for every row: the landing page must
prove the claim with a rerunnable command or a linked measured result
([RESULTS.md](RESULTS.md)); a query we cannot answer honestly is marked
*planned* with its tracking issue, never stubbed with marketing copy.

## Map

| Long-tail query | Intent | Landing page (exists today) | Status |
|---|---|---|---|
| local-first AI assistant nodejs | find a self-hosted/local assistant | README hero + [OVERVIEW.md](OVERVIEW.md) | ✅ exists |
| ollama assistant no api key | run an assistant against local Ollama | README *Quick start* + [PROVIDERS.md](PROVIDERS.md) | ✅ exists |
| ai agent verifies tool results read-back | check an agent's work actually happened | README *Why Quasnooze* + [VERIFIED-EXECUTION.md](VERIFIED-EXECUTION.md); proof: `quasnooze verify` | ✅ exists |
| mcp server verify agent actions | give any MCP host a verification tool | `quasnooze verify-mcp` (`src/verifier-mcp.js`); listing packet: [submissions/mcp-directory-listing.md](submissions/mcp-directory-listing.md) | 🟡 server exists; directory listings pending (owner session) |
| zero dependency mcp server node | stdio MCP server with no installs | same as above | 🟡 pending listings |
| local voice assistant windows privacy | on-device speech, starts muted | README *Voice and microphone setup* + [DESKTOP.md](DESKTOP.md) | ✅ exists (hardware numbers withheld — say so) |
| tamil / hinglish / tanglish voice commands | regional-language voice control | speech bench methodology in [RESULTS.md](RESULTS.md) | 🟡 synthetic-speech numbers only; physical-mic page planned with hardware runs — do not publish claims ahead of them |
| document search with citations local | ask your files, get quoted answers | README *Features* (Memory, tasks, documents) + [MEMORY.md](MEMORY.md) | ✅ exists |
| ai assistant that asks before changing files | approval-gated agent actions | README *Why Quasnooze* / *How it works* diagram | ✅ exists |
| hermes agent alternative local-first | compare local-first assistants | — | 📋 planned: comparison page fed by `scripts/market.js` + [CAPABILITIES.json](CAPABILITIES.json) evidence rules; competitor claims only from their own docs |
| openclaw alternative privacy | migrate off a cloud-tied assistant | — | 📋 planned with the importer (issue #494): "Migrating" guide, preview-first, no competitor disparagement |
| google workspace ai assistant local | Gmail/Calendar/Drive via a local assistant | — | 📋 planned with issue #489; do not rank-bait before it exists |
| home assistant voice control local | local assistant ↔ Home Assistant | — | 📋 planned with issue #491 |
| spotify control from ai assistant | playback + now-playing context | — | 📋 planned with issue #492 |

## Rules

- **One query intent per page.** Two pages targeting the same query
  split ranking and read as doorway spam.
- **Numbers need rerun commands.** Any metric on a landing page links
  to its reproduce command in RESULTS.md; unreproducible numbers are
  removed, per the Discussions house rule in
  [LAUNCH-POSTS.md](LAUNCH-POSTS.md).
- **Planned rows stay planned.** No placeholder pages, no "coming soon"
  keyword stuffing. A row graduates only when the feature ships and its
  evidence file exists.
- **Site vs repo:** the GitHub Pages site mirrors repo docs; new pages
  land in `docs/` first (single source), then surface on the site via
  the existing site-data sync.

## Measurement

GitHub repository traffic and Google Search Console are the only
measurement sources. Do not add analytics scripts, pixels, or third-party
trackers.

A row appearing in this map is **not** evidence that the page ranks or
receives search traffic.

### Search Console workflow

1. Verify the published site property in Google Search Console (owner step).
2. Open **Performance → Search results**.
3. Set the date filter to a **28-day** window.
4. Inspect and record **Query**, **Page**, **Clicks**, **Impressions**,
   **CTR**, and **Position** for the pages listed below.
5. Export a dated snapshot (do not paste private query exports into public
   issues or PRs without owner approval).

### Baseline

| Property / page | Window | Clicks | Impressions | CTR | Position | Dated baseline |
|---|---|---:|---:|---:|---:|---|
| `site/` (all published pages) | 28 days | not measured | not measured | not measured | not measured | not measured — no authorized export |
| GitHub repo traffic | 14 days (GitHub default) | not measured | not measured | not measured | not measured | not measured — no authorized export |

## Title and H1

Each existing row maps to one primary search intent with a distinct title
(under ~60 characters where practical) and an H1 matching the page rather
than repeating the query string. Planned rows keep no title or H1 until the
underlying page and evidence file exist. No `site/` HTML files are changed
here; current headings below reflect existing repository pages and docs.

| Long-tail query | Existing page / doc | Title | H1 |
|---|---|---|---|
| local-first AI assistant nodejs | `README.md` + [OVERVIEW.md](OVERVIEW.md) (`site/index.html`) | `Quasnooze — Ask. Approve. Verify.` | `Ask. Approve. Verify.` (site) / `Overview — detail moved from the README` (doc) |
| ollama assistant no api key | [PROVIDERS.md](PROVIDERS.md) | `Ollama & Local Brain Providers — Quasnooze` | `Brain providers — local first, any cloud by key` |
| ai agent verifies tool results read-back | [VERIFIED-EXECUTION.md](VERIFIED-EXECUTION.md) (`site/verify.html`) | `Verified Execution Read-Back — Quasnooze` | `Verified execution — the read-back, and why it has three states` |
| mcp server verify agent actions | [submissions/mcp-directory-listing.md](submissions/mcp-directory-listing.md) (`site/developers/index.html`) | `Verify MCP Server for Agents — Quasnooze` | `MCP directory listings — submission packet` (doc) / `Portable verification for any agent stack.` (site) |
| zero dependency mcp server node | `src/verifier-mcp.js` (same packet; pending listings) | planned — shares MCP packet until dedicated page ships | planned |
| local voice assistant windows privacy | [DESKTOP.md](DESKTOP.md) | `Private Windows Voice Assistant — Quasnooze` | `Quasnooze resident assistant — Windows preview` |
| tamil / hinglish / tanglish voice commands | [RESULTS.md](RESULTS.md) (synthetic bench only) | `Speech Benchmark Results — Quasnooze` | `Results — every number in the README, reproduced` |
| document search with citations local | [MEMORY.md](MEMORY.md) | `Local Scoped Memory & Citations — Quasnooze` | `Local scoped memory` |
| ai assistant that asks before changing files | `README.md` + `site/security/index.html` | `Trust & Security — Quasnooze Privacy Center` | `Privacy by architecture, honesty by policy.` |
| hermes agent alternative local-first | — | planned | planned |
| openclaw alternative privacy | — | planned | planned |
| google workspace ai assistant local | — | planned | planned |
| home assistant voice control local | — | planned | planned |
| spotify control from ai assistant | — | planned | planned |

## How to update this file

When adding, renaming, or changing a mapped page, update its row (link,
status, Title, and H1) in the same PR. Do not fill baseline metrics unless
they come from a dated, owner-authorized export.
