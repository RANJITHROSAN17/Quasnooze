<a id="readme-top"></a>

<h1 align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme-logo-banner.png" type="image/png" />
    <source srcset="assets/readme-logo-banner.gif" type="image/gif" />
    <img src="assets/readme-logo-banner.png" width="100%" alt="Quasnooze logo" />
  </picture>
</h1>

<p align="center"><strong>Your AI said “Done.” Can it prove it?</strong></p>

<p align="center">Quasnooze is a local-first AI assistant that verifies its actions: it chats, remembers facts, manages tasks and reminders, and works with your files on your own machine — asking before making changes and reading results back instead of trusting a tool's say-so.</p>

<p align="center">
  <a href="https://ranjithrosan17.github.io/Quasnooze/">Website</a> ·
  <a href="https://ranjithrosan17.github.io/Quasnooze/verify/">Verifier lab</a> ·
  <a href="https://ranjithrosan17.github.io/Quasnooze/docs/">Guides</a> ·
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/discussions">Discussions</a> ·
  <a href="#contribute">Contribute</a> ·
  <a href="https://github.com/RANJITHROSAN17/Quasnooze">GitHub</a>
</p>

<p align="center">⚡ <b><a href="https://ranjithrosan17.github.io/Quasnooze/challenge/">Take the AI Trust Challenge</a></b> — a short interactive test: can you catch an AI falsely reporting success? No install or account needed.</p>

<p align="center">
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/RANJITHROSAN17/Quasnooze?style=flat-square&labelColor=080d19&color=a78bfa" /></a>
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/forks"><img alt="GitHub forks" src="https://img.shields.io/github/forks/RANJITHROSAN17/Quasnooze?style=flat-square&labelColor=080d19&color=6ee7f9" /></a>
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/RANJITHROSAN17/Quasnooze/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://www.npmjs.com/package/quasnooze"><img alt="npm package version" src="https://img.shields.io/npm/v/quasnooze?style=flat-square&labelColor=080d19&color=6ee7f9" /></a>
  <img alt="Node.js 22 or newer" src="https://img.shields.io/badge/Node.js-22%2B-a78bfa?style=flat-square&labelColor=080d19" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6ee7f9?style=flat-square&labelColor=080d19" /></a>
  <a href="https://hub.xerj.org/contributors/RANJITHROSAN17"><img alt="XERJ Corpus Hub contributor" src="https://hub.xerj.org/contributors/RANJITHROSAN17/badge.svg" /></a>
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/graphs/contributors"><img alt="GitHub contributors" src="https://img.shields.io/github/contributors/RANJITHROSAN17/Quasnooze?style=flat-square&labelColor=080d19&color=a78bfa" /></a>
  <a href="https://www.npmjs.com/package/quasnooze"><img alt="npm downloads" src="https://img.shields.io/npm/dm/quasnooze?style=flat-square&labelColor=080d19&color=6ee7f9" /></a>
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/issues"><img alt="GitHub issues" src="https://img.shields.io/github/issues/RANJITHROSAN17/Quasnooze?style=flat-square&labelColor=080d19&color=a78bfa" /></a>
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/RANJITHROSAN17/Quasnooze?style=flat-square&labelColor=080d19&color=6ee7f9" /></a>
  <img alt="Repo size" src="https://img.shields.io/github/repo-size/RANJITHROSAN17/Quasnooze?style=flat-square&labelColor=080d19&color=a78bfa" />
</p>
<p align="center">
  <a href="https://www.pitchhut.com/project/quasnooze-ai-assistant?ref=badge"><img alt="Find us on PitchHut" src="https://www.pitchhut.com/project/proj_e5L6uBpgYGMK/badge.svg" /></a>
</p>

<p align="center">
  <a href="https://ranjithrosan17.github.io/Quasnooze/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme-hero-static.svg" type="image/svg+xml" />
      <img src="assets/readme-hero.svg" width="100%" alt="Quasnooze — Ask. Approve. Verify. Crescent moon and signal waves beside orbiting voice-engine ribbons under a starfield (the project site's theme, animated)" />
    </picture>
  </a>
</p>


> **Engineering preview** · Node.js 22+ · MIT license · local by default; cloud providers and channels are opt-in.

## Windows desktop app

[Verify the installer or portable ZIP](docs/INSTALL-VERIFY.md) before opening it.

The primary experience is the native Windows assistant: a small cosmic pill sits at the top-center of your screen, waiting. Click it (or press **Ctrl+Alt+P**) to open the native chat, press **Talk** or say "Hey Quasnooze" to speak — no browser or terminal needed for ordinary use.

Release builds attach `Quasnooze-Setup-<version>-win-x64.exe` (unsigned engineering preview) to GitHub Releases when a release is cut. Until the next release, or if you prefer building from source:

```powershell
git clone https://github.com/RANJITHROSAN17/Quasnooze.git
cd Quasnooze
npm install
npm run setup
npm run desktop:install
```

Then launch from the Desktop/Start Menu shortcut (or `npm run desktop`).

**Why Windows shows a SmartScreen warning:** release builds are currently unsigned, so the first run shows *"Windows protected your PC"* (Publisher: Unknown publisher). That is the absence of a code-signing certificate, not a detection. If you verified the download's SHA-256 against the release page — or built from source with the commands above — click **More info**, then **Run anyway**. Signing is a release-process step, not a code property: the same source builds the installer you can inspect.

## Quick start

Requires [Node.js 22 or newer](https://nodejs.org/).

```bash
npm install -g quasnooze
quasnooze verify
quasnooze
```

Step 2 needs no model — look for `20/20 correct · 0 silent wrong-successes`. Run `quasnooze setup` once to choose a model. Source checkout and real-model setup: [docs/OVERVIEW.md](docs/OVERVIEW.md).

**From source instead:**

```bash
git clone https://github.com/RANJITHROSAN17/Quasnooze.git && cd Quasnooze
node scripts/verify-demo.js
node bin/quasnooze.js
```

The checkout has zero required runtime dependencies. For a no-model, canned-brain preview, use `npm run demo` instead. **Demo mode disables the panel key: keep it on localhost and do not expose it to a network.**

**First real local answer:** when the canned demo has shown you the plumbing, `npm run first-answer` takes the short local-only path — it probes Ollama, asks before downloading the configured model (interrupted downloads resume), then requires one real completion whose reply is read back on screen before it reports ready. An already-installed model skips the download; a missing backend, a declined download, an interrupted pull, or a timeout each say so plainly, keep your settings for a retry, and never substitute a canned reply. `npm run setup -- --local` folds the same path into setup writing your `.env`. The timings it prints — download duration, first response cold vs. cached, with device details — are yours to publish in a filled record in [docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md).

Later, `quasnooze update` checks npm for a newer published version and prints the exact upgrade command for how you installed — it runs only when you type it and installs nothing by itself. `quasnooze doctor` re-checks Node, the panel port, brain reachability and config paths, including before `.env` exists.

### Uninstall

- Package install: `npm uninstall -g quasnooze`. Windows desktop: `quasnooze install --uninstall` removes its shortcuts and autostart entry.
- Your data (config, memory, reminders, keys in `.env`) lives outside the package and is **not** removed by uninstalling: Linux `~/.local/state/quasnooze`, macOS `~/Library/Application Support/quasnooze`, Windows `%LOCALAPPDATA%\quasnooze`; a source checkout keeps `.env` and `data/` in the repo root. Delete that folder too if you want everything gone. `quasnooze export` writes one portable JSON backup first, if you want one.

## See it in action

*Try the [interactive verifier lab](https://ranjithrosan17.github.io/Quasnooze/verify/) — 24 fault-injection and clean-baseline cases replayed live in your browser, with zero network requests. A full request → action preview → approval → Verified screen recording is not published yet; see the [shot list](docs/DEMO-SHOTLIST.md).*

<details>
<summary>Static banner · reduced-motion friendly</summary>

<p align="center">
  <picture>
    <source srcset="assets/banner.svg" type="image/svg+xml" />
    <img src="assets/banner.png" width="960" alt="Quasnooze banner — local-first AI, approval first, and evidence over claims" />
  </picture>
</p>

[SVG banner](assets/banner.svg) · [PNG banner](assets/banner.png)

</details>

<p align="center">
  <img src="assets/verify-demo.gif" width="960" alt="Scripted terminal: quasnooze verify runs 20 verification scenarios against dishonest-tool claims and classifies each verdict — 20/20 correct, 0 silent wrong-successes" />
</p>

*Scripted* terminal proof of the catch: `quasnooze verify` runs 20 verification scenarios against dishonest-tool claims (dropped writes, corrupted sums like `2+2=5`, truncated reads) and classifies every verdict — **20/20 correct, 0 silent wrong-successes** (8 Verified, 11 Contradicted, 1 Unverified). The claims are scripted; the classifier is real. Reproduce it yourself with `quasnooze verify`, or see the [static terminal frame](assets/verify-demo.png). The expanded 56-scenario public benchmark is in [docs/BENCHMARK-RESULTS.md](docs/BENCHMARK-RESULTS.md).

## Explore the site

The [project site](https://ranjithrosan17.github.io/Quasnooze/) mirrors the repo as interactive pages, with the same numbers and stated limits:

| Page | What it covers |
|---|---|
| 🧭 [Use cases](https://ranjithrosan17.github.io/Quasnooze/use-cases/) | Local-first workflows built from the shipped feature set |
| ⚖️ [Compare](https://ranjithrosan17.github.io/Quasnooze/compare/) | Evidence-backed trade-offs against other AI assistants |
| 🛠️ [Developers](https://ranjithrosan17.github.io/Quasnooze/developers/) | SDK, verifier MCP server, and CLI references |
| 🔒 [Trust](https://ranjithrosan17.github.io/Quasnooze/trust/) | Privacy boundaries: what stays local, what is encrypted, and what is not |
| 🚀 [Releases](https://ranjithrosan17.github.io/Quasnooze/releases/) | Milestones and shipping history |
| 🗺️ [Roadmap](https://ranjithrosan17.github.io/Quasnooze/roadmap/) | Capability status and what is next |
| 🤝 [Community](https://ranjithrosan17.github.io/Quasnooze/community/) | Contributors, open issues, and ways to join |
| 📚 [Guides](https://ranjithrosan17.github.io/Quasnooze/docs/) | Searchable user and developer documentation |

## Why Quasnooze

Most assistants report success because a tool said so. Quasnooze reads the result back and labels it:

- **Verified** — a fresh read-back agrees with what the action claimed.
- **Contradicted** — the read-back disagrees; you get a warning, not a fake “done”.
- **Unverified** — no trustworthy read-back exists, so the result is labelled unverified instead of passed off as success.

In the fault-injection proof, **20/20** verification scenarios classified correctly (**8 Verified, 11 Contradicted, 1 Unverified**), with **0 silent wrong-successes**. Example output from `quasnooze verify`:

```text
write that never happened        contradicted  contradicted  ✓
sum reported wrong (2+2=5)       contradicted  contradicted  ✓
20/20 correct · 0 silent wrong-successes
```

## Features

| Capability | What you get |
|---|---|
| 🔒 **Approval before changes** | Anything that can change files or state shows a preview and waits for your yes. Try: “Save packing.txt with Passport, charger, tickets.” |
| 🏠 **Local by default** | Ollama on your own machine and local state by default; cloud providers are opt-in only. Try: “Remind me to call Priya in 15 minutes.” |
| 💾 **Memory, tasks, documents** | Remembers facts, tracks tasks and reminders, and searches documents and past chats with citations. Try: “Find the travel policy in my documents.” |
| ↩️ **Reversible file work** | Moves, renames, and trash operations are journalled, so an approved batch can be inspected and undone. |
| 🔌 **Any model, MCP too** | Local (Ollama, LM Studio, llama.cpp, vLLM) or cloud providers (OpenAI, Anthropic, OpenRouter, Groq, and more), switchable in config; third-party MCP tools are approval-gated, and a standalone verifier MCP server ships as `quasnooze verify-mcp`. |
| 🎙️ **Optional voice and channels** | Windows voice preview (starts muted), plus Telegram, Discord, Slack, Matrix, and WhatsApp only if you connect them. |

## How it works

```mermaid
flowchart LR
  A["You ask"] --> B{"Fast path or read-only?"}
  B -->|"yes"| C["Answer / run"]
  B -->|"no"| D["Show action preview"]
  D --> E{"You approve?"}
  E -->|"no"| F["Stop"]
  E -->|"yes"| G["Run tool"]
  G --> H["Read result back"]
  H --> I["Verified · Contradicted · Unverified"]
```

`ls`, `cat`, `grep`, `git status` and friends run straight through. Anything that can change state is classified, shows a preview, and waits for explicit approval — a spoken "yes" cannot approve a tool. Actions without a trustworthy read-back stay **Unverified**. Detail: [docs/OVERVIEW.md](docs/OVERVIEW.md) · [architecture diagram](assets/architecture.svg).

## Privacy

- **Local by default.** The default model and storage stay on your machine. No cloud model or messaging channel is enabled unless you choose it.
- **Plaintext by default.** Personal state is plaintext by default. Optional AES-256-GCM encryption: `QUASNOOZE_ENCRYPT_AT_REST=on` (see [.env.example](.env.example)).
- **Microphone starts muted.** Native Windows speech uses local System.Speech and starts muted. Browser speech is separate and may involve your browser's provider.
- **No remote telemetry.** The telemetry preview is allowlist-only (`willSend: false`); nothing is uploaded.
- **Approval is not a sandbox.** Tools run with your privileges, not inside an OS sandbox. Read the [security policy](SECURITY.md) before enabling integrations.

## Evidence

<a id="benchmarks"></a>

Every number has a sample size, method, and reproduce command in [docs/RESULTS.md](docs/RESULTS.md). The cards below are generated from the same committed baseline as the table.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/benchmarks-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/benchmarks-light.svg" />
    <img src="assets/benchmarks-light.svg" width="860" alt="Quasnooze measured results: fast-path routing, conversation bench, verified execution, retrieval, and synthetic-text speech scores" />
  </picture>
</p>

| Result | Value | n | Reproduce |
|---|---|---:|---|
| Fast-path routing — deterministic intents matched | **31/31 (100%)** | 59 labelled utterances | `node scripts/fast-path-eval.js` |
| Look-alike phrasings wrongly acted on | **0/28** | 28 negatives | `node scripts/fast-path-eval.js` |
| Fast turn end-to-end (replaces a ≥700 ms model round-trip) | **p50 4.3 ms · p95 7.9 ms** | 50 turns | [docs/FAST-PATH-EVAL.md](docs/FAST-PATH-EVAL.md) |
| Conversation bench — deterministically gated turns | **60/60 (100%)** | 60 turns (16 live-loop, 44 recorded) | `node scripts/evaluate-conversation.js` |
| Verified execution — fault-injection verdicts | **20/20 · 0 silent wrong-successes** (8 verified, 11 contradicted, 1 unverified) | 20 scenarios | `quasnooze verify` · `node scripts/verify-demo.js` |
| Retrieval — Recall@1 / Recall@5 · MRR@5 | **0.93 / 1.00 · 1.00** | 7 answerable + 3 no-answer queries | `node scripts/evaluate-retrieval.js` |
| Speech command accuracy — clean / accented / noisy / numbers-&-names | **100% / 75.0% / 75.0% / 70.0%** | 48 synthetic text utterances | `npm run speech` |
| Physical-microphone acceptance — Windows host | **withheld — not yet run on hardware** | 0 spoken trials | `npm run speech:hardware` |
| Full regression suite | **2156/2164 passed (8 skipped)** | 211 test files, ~46 s | `node --test --test-concurrency=4` |
| Parallel tool calls — independent read-only | **3/3 batched, 1 batch(es)** | 3 read-only calls | `node scripts/evaluate-bench-features.js` |
| Token telemetry — provider-reported usage | **2/2 fields captured** | 2 usage fields | `node scripts/evaluate-bench-features.js` |
| Retry with backoff — transient failures recovered | **3/3 scenarios recovered** | 3 retry scenarios | `node scripts/evaluate-bench-features.js` |
| Model defaults — current catalogue | **5/5 defaults current** | 5 shipped defaults | `node scripts/evaluate-bench-features.js` |

Repository harness results, not production benchmarks. The conversation bench uses a mock model; speech scores use synthetic text, not microphone recordings. The fast-path latency figures describe the deterministic path only, not model or speech latency.

## Status and limitations

Quasnooze is an **engineering preview**, not a production claim. Physical-microphone acceptance is withheld — not yet run on hardware. Numbers-and-names is the weakest measured speech condition, so confirm times, amounts, and names. Tools run with your privileges, not inside an OS sandbox — approval is your control. See [open issues](https://github.com/RANJITHROSAN17/Quasnooze/issues) and [docs/COMPETITIVE-FRONTIER.md](docs/COMPETITIVE-FRONTIER.md).

## Voice and microphone setup

Windows voice is a preview that starts muted and uses local System.Speech. Physical-microphone acceptance is currently **not run**, every number withheld — a condition spoken fewer than 8 times reports `withheld`, never a percentage. Hardware numbers are quoted next to synthetic ones, never instead of them ([hardware report](docs/VOICE-HARDWARE-V1.md), `npm run desktop:voice-hardware -- --room quiet`). Full setup: [docs/OVERVIEW.md](docs/OVERVIEW.md).

```powershell
npm run desktop:voice-hardware -- --room quiet
npm run desktop:voice-hardware -- --room kitchen-noise --wake 60
npm run speech:hardware
```

## Documentation

[Documentation](https://ranjithrosan17.github.io/Quasnooze/docs/) · [Start here](docs/START-HERE.md) · [User guide](docs/GUIDE.md) · [Workflow Studio teaching mode](docs/WORKFLOW-STUDIO.md) · [Plan workflow](docs/WORKFLOW.md) · [Overview: setup, CLI, voice](docs/OVERVIEW.md) · [Results](docs/RESULTS.md) · [Windows voice](docs/DESKTOP.md) · [Keyboard shortcuts](docs/KEYBOARD.md) · [Providers](docs/PROVIDERS.md) · [Security](SECURITY.md) · [README design notes](docs/README-REFRESH.md)

## Contribute

Quasnooze is built in public, and the starter queue is deliberately small and specific. You can
make a useful contribution without an AI model, an API key, a Windows machine or a microphone.

| Start here | What it is |
|---|---|
| **[Good first issues](https://github.com/RANJITHROSAN17/Quasnooze/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)** | Small, self-contained tasks with exact files, one focused test command and explicit exclusions |
| **[Your first contribution](docs/FIRST-CONTRIBUTION.md)** | Claim an issue → fork → branch → run one test → open a PR, including first-timer CI approval |
| **[Help wanted](https://github.com/RANJITHROSAN17/Quasnooze/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)** | Larger features and hardware-dependent work; read the requirements before claiming |
| **[Discussions](https://github.com/RANJITHROSAN17/Quasnooze/discussions)** | Setup questions, ideas, and “where do I start?” |
| **[CONTRIBUTING.md](CONTRIBUTING.md)** | Ground rules, architecture map, and review expectations |

No install is required for the built-in tests (`node --test test/docs.test.js` is a real first
command). `npm run demo` runs the whole app against a canned brain. For the contributor queue's
automation and caps, see [docs/contributing-queue.md](docs/contributing-queue.md).

You do not need to star the repository or follow anyone to contribute.

## FAQ

**Do I need a model to try Quasnooze?** No. `quasnooze verify` and source-checkout `npm run demo` use scripted responses. Real answers require a configured model; local Ollama is the default path. If the model does not respond, see [Ollama troubleshooting](docs/PROVIDERS.md#troubleshooting).

**Are the GIFs live demos?** No. Both animations are explicitly labelled scripted previews. The verification GIF renders real `quasnooze verify` output with injected faults; it is not a recording of a model or physical microphone.

**Is Quasnooze an OS sandbox?** No. Tools run with your privileges. Approval limits what you allow, but it is not a substitute for workspace isolation or a security review.

**Where should I report a vulnerability?** Use the private [security policy](SECURITY.md), not a public issue or discussion.

---

<!-- contributors:start — generated by scripts/contributors.js; do not edit by hand -->
<p align="center">
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/graphs/contributors"><img alt="Contributors" src="https://img.shields.io/github/contributors-anon/RANJITHROSAN17/Quasnooze" /></a>
  <a href="https://github.com/RANJITHROSAN17/Quasnooze/graphs/contributors"><img alt="25 PR authors" src="https://contrib.rocks/image?repo=RANJITHROSAN17/Quasnooze&max=240&columns=18" /></a>
</p>

<p align="center"><sub><a href="https://github.com/RANJITHROSAN17/Quasnooze/graphs/contributors">25 PR authors · 356 pull requests opened</a></sub></p>
<!-- contributors:end -->

## Community

Questions, setup help, ideas, and show-and-tell live in [GitHub Discussions](https://github.com/RANJITHROSAN17/Quasnooze/discussions). Reproducible bugs and concrete features go through the [issue templates](https://github.com/RANJITHROSAN17/Quasnooze/issues/new/choose); releases are announced to repo watchers and on the [site](https://ranjithrosan17.github.io/Quasnooze/releases/).

## Contributing

Read [Your first contribution](docs/FIRST-CONTRIBUTION.md), pick a [good first issue](https://github.com/RANJITHROSAN17/Quasnooze/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22), and check recent comments before starting. Before opening a PR, run the focused test from the issue, then `node --test --test-concurrency=4`, `npm run audit`, and `npm run bench:check`.

<p align="center">⭐ If Quasnooze is useful to you, a <a href="https://github.com/RANJITHROSAN17/Quasnooze">GitHub star</a> helps other developers discover it.</p>

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 Ranjith Rosan.

<p align="right">(<a href="#readme-top">Back to top</a>)</p>
