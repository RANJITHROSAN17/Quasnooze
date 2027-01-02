# MCP directory listings — submission packet

For the one MCP server Quasnooze ships: the standalone read-back verifier
(`quasnooze verify-mcp`). Everything in this packet was verified against
`src/verifier-mcp.js` and a live lifecycle check on 2026-12-25
(`initialize` → `quasnooze-verifier@1.0.0`, protocol `2025-06-18`;
`tools/list` → the six tools below). Nothing is submitted yet — each
directory needs the maintainer's own account/session.

## Server facts (use verbatim, claim nothing beyond this)

| Field | Value |
|---|---|
| Name | Quasnooze Verifier (`quasnooze-verifier`) |
| Repo | https://github.com/Quasynvo/Quasnooze (server: `src/verifier-mcp.js`, entry: `bin/verify-mcp.js`) |
| Run | `quasnooze verify-mcp` after `npm install -g quasnooze`, or `node bin/verify-mcp.js` from a checkout |
| Transport | stdio (newline-delimited JSON-RPC), no network, no credentials |
| Runtime | Node.js 22+, **zero runtime dependencies** |
| License | MIT |
| Tools | `verify_file_write`, `verify_calculation`, `verify_task_exists`, `verify_reminder`, `verify_fact`, `verify_status` — all read-only |
| Semantics | Returns `verified` / `contradicted` / `unverified` with evidence; a check that cannot be performed is `unverified`, never `verified`; a throwing verifier is `unverified` |
| One-liner | "Ask any MCP agent: did that action actually happen? — and get a checked answer instead of trusting the tool's claim." |

Not to claim: that Quasnooze-the-assistant is itself "an MCP server"
(it is an MCP *client* for third-party servers, stdio, with untrusted
servers' tools approval-gated — say that only where a form asks what the
product does, as in `src/mcp.js`).

## Sequence (order matters)

1. **Glama listing first.** `punkpeye/awesome-mcp-servers` requires a
   Glama backlink and checks it before merging. Submit the repo at
   https://glama.ai/mcp/servers (owner/repo `Quasynvo/Quasnooze`) with the
   facts above; the server it indexes is the stdio verifier. After
   submission, **open the listing URL and copy its exact slug** — do not
   assume it; everything below uses the pattern
   `https://glama.ai/mcp/servers/<owner>/<repo>` only as a placeholder
   until the real page loads.
2. **README backlink section** (only after the Glama page exists). Add to
   the Quasnooze README, e.g. after the *How it works* section:

   ```markdown
   ## Try the verifier MCP server on Glama

   The standalone verifier (`quasnooze verify-mcp`) is listed on Glama —
   browse its six read-only tools and quality score there, or test it
   online with the [MCP Inspector](https://glama.ai/mcp/inspector)
   before installing anything:

   [![Quasnooze MCP server](https://glama.ai/mcp/servers/Quasynvo/Quasnooze/badges/score.svg)](https://glama.ai/mcp/servers/Quasynvo/Quasnooze)
   ```

   Replace the URL with the verified listing URL from step 1. Run
   `node scripts/bench.js --check --no-suite` and the docs tests before
   committing (README pins are guarded).
3. **awesome-mcp-servers PR** using [awesome-mcp-servers.patch](awesome-mcp-servers.patch)
   (base `98636dd`, *Developer Tools*, after Quantum3-Labs/ARBuilder) and
   [awesome-mcp-servers-pr-body.md](awesome-mcp-servers-pr-body.md). Two
   edits at submission time: (a) fill the Glama backlink line in the PR
   body; (b) insert the badge segment into the entry line immediately
   after the repo link, matching neighbouring entries:
   `[![Quasnooze MCP server](https://glama.ai/mcp/servers/Quasynvo/Quasnooze/badges/score.svg)](https://glama.ai/mcp/servers/Quasynvo/Quasnooze)`
   (with the verified slug).
4. **Other directories** (Smithery, PulseMCP, and peers): submit with the
   facts table above; verify each directory's current criteria/format at
   submit time — directories change rules often, and a listing that
   overclaims (e.g. "hosted", "remote") will be removed. This server is
   local stdio only; if a directory has separate remote/local sections,
   it belongs in the local one.
