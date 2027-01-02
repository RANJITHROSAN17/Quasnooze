# DRAFT — "Quasnooze vs Hermes Agent vs OpenClaw" comparison page

**Status: draft, not published.** Written to the evidence rules in
[SEO-CONTENT-MAP.md](../SEO-CONTENT-MAP.md): every competitor cell is
sourced from that project's own README/docs (linked), every Quasnooze
cell from this repo's README/[RESULTS.md](../RESULTS.md). Before
publishing, re-verify each competitor claim against its current README
on the day — these projects ship weekly. No disparagement, no
"better than" claims: the page helps a reader choose, including
choosing the other tool.

## Choosing a local-first assistant: Quasnooze, Hermes Agent, OpenClaw

Three different bets on what a personal agent should be. Short version:
**Hermes Agent** bets on a self-improving closed learning loop and
everywhere-presence; **OpenClaw** bets on maximum platform reach
("Any OS. Any Platform." — its own tagline); **Quasnooze** bets on
verified execution — an agent that checks its work before saying
"done", on one machine, with nothing to install but Node.

| Dimension | Quasnooze | Hermes Agent | OpenClaw |
|---|---|---|---|
| Default model / where inference runs | Local Ollama by default; cloud providers opt-in (`src/brain.js`) | Local or cloud models via its portal/providers (see its docs) | See its repo/docs — re-verify at publish |
| **Tool-result verification** | **Read-back verdict on every action: Verified / Contradicted / Unverified**; `quasnooze verify` proves 20/20 fault scenarios with 0 silent wrong-successes | Reports tool outcomes to the user (see its docs); no independent read-back verdict published in its README as of this draft | See its repo/docs — re-verify at publish |
| Approval model | State-changing actions show a preview and need explicit approval; blocklist enforced regardless; a spoken "yes" can never approve | Approval/permission features per its docs — re-verify at publish | See its repo/docs — re-verify at publish |
| Memory | Facts, tasks, reminders and conversation history as files on your machine; cited document search; optional AES-256-GCM at rest | Agent-curated memory with periodic nudges, FTS5 session search with LLM summarisation, Honcho user modelling (its README) | See its repo/docs — re-verify at publish |
| Skills | Built-in skills + local reviewed catalog work in progress (issues #368/#476); nothing auto-installs | Autonomous skill creation after complex tasks; skills self-improve; agentskills.io-compatible (its README) | See its repo/docs — re-verify at publish |
| Chat platforms | Telegram, Discord, Slack, Matrix, WhatsApp (opt-in bridges) + web UI + Windows voice preview (starts muted) | Telegram, Discord, Slack, WhatsApp, Signal, CLI from a single gateway; voice-memo transcription; desktop (macOS/Windows/Linux) and mobile apps (its README) | "Any OS. Any Platform." (its tagline) — detail in its repo |
| Scheduling | Reminders/schedules on disk, delivered locally | Built-in cron with delivery to any platform (its README) | See its repo/docs — re-verify at publish |
| MCP | Client for third-party MCP servers (untrusted servers approval-gated, `src/mcp.js`) **and** a standalone read-only verifier server (`quasnooze verify-mcp`, six tools) | MCP tool support per its docs | See its repo/docs — re-verify at publish |
| Runtime / install | Node.js 22+, **zero runtime dependencies**, `npm install -g quasnooze` | One-line installers; Python-3.14-era environment via uv (its README) | See its repo |
| License | MIT | MIT (its README) | See its repo |
| Maturity (honest) | Engineering preview; 1,781 tests; physical-mic numbers withheld until hardware runs exist | Large, fast-moving project (hundreds of thousands of stars — check live) | Very large project (397K stars at draft time — check live) |

### Pick Quasnooze if…

- "The agent said done but nothing happened" has burned you, and a
  checked verdict matters more than a bigger feature list.
- You want one machine, zero runtime dependencies, and your state as
  plain files you can read, grep, and back up.
- You want approval previews before changes — and proof after.

### Pick Hermes Agent if…

- You want the agent to remember, self-improve its skills, and follow
  you across Signal/Telegram/Discord/Slack/WhatsApp and mobile apps.
- Ecosystem breadth (desktop/mobile apps, skills hub) matters more
  than verification semantics.

### Pick OpenClaw if…

- Platform/OS reach is your top criterion — read its current docs for
  the details that matter to your setup.

### Sources (re-verify on publication day)

Quasnooze: [README](../../README.md) · [RESULTS](../RESULTS.md) ·
`src/verifier-mcp.js` — Hermes Agent: [its README](https://github.com/NousResearch/hermes-agent)
(lines cited in the research notes for #471–#487) — OpenClaw:
[its repo](https://github.com/openclaw/openclaw).

_Run the proof yourself (30 seconds, no model):_
`npm install -g quasnooze && quasnooze verify`
