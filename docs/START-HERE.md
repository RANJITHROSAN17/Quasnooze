# Start here

One page, five minutes. If you only read one section, read [the 60-second answer](#the-60-second-answer).

---

## The 60-second answer

**Quasnooze is a personal AI assistant that runs on your own computer.** You talk or type to it; it
answers, remembers, searches your documents, sets reminders, and — when you approve it — runs real
tools on your machine: shell commands, file moves, window control. Reasoning comes from
[Ollama](https://ollama.com) locally by default. There is no account, no API key required, and no
cloud in the default path.

What makes it not-another-chat-UI is one design decision repeated everywhere:

> **It is built to be caught being wrong.**

Actions that can change something are classified before they run; those allowed to proceed are previewed
before you approve them. Supported actions are then **read back afterwards** and marked `verified`,
`contradicted`, or honestly `unverified`. A reply that claims success without evidence is flagged by the
product, not just by a test.

**What it is not:** not a cloud service by default, not a sandbox (JavaScript tools run with your
privileges), and not a finished product — the Windows voice host and the browser conversation
experience are previews. Personal state is plaintext by default; optional AES-256-GCM encryption
at rest is available (see below).

---

## Why it is different — four claims, each with its receipt

Every row links to the command that re-measures it. Nothing here is a marketing number; the numbers
live in [the README](../README.md#benchmarks) and [docs/RESULTS.md](RESULTS.md), where a test fails
the build if they drift.

| Claim | Why it is unusual | Prove it |
| --- | --- | --- |
| **Fast path before model** | Five closed intents (time, arithmetic, remember, task, reminder) answer in single-digit milliseconds with no model call, and never skip the permission check to do it | `node scripts/fast-path-eval.js` |
| **Permission gate with a preview** | Read-only commands run; anything that can change state shows a bounded preview and waits for **Allow once / Deny**. An animation or a spoken "yes" cannot approve anything | `node --test test/risk.test.js test/action-preview.test.js` |
| **Actions are verified, not asserted** | File writes, tasks, reminders and calculations are read back and marked `verified` / `contradicted` / `unverified`; a contradiction is surfaced, never paraphrased away | `node --test test/verify.test.js` |
| **Published numbers are guarded** | The README's measured table is re-measured by CI; a stale number fails the build instead of sitting there looking measured | `npm run bench:check` |

Three more that are hard to find in one place: **no required runtime dependencies** (plain Node.js;
optional WhatsApp and QR integrations are declared separately), **every network feature is separate
and opt-in** (cloud model, web search, browser speech, each chat channel), and **the failures are
published next to the wins** — see [status and limitations](../README.md#status-and-limitations).

---

## Pick your path

```mermaid
flowchart TD
  Q{What do you want?} -->|See it, no install| A[Live demo in the browser]
  Q -->|Run it on my machine| B[Clone + npm run demo, then npm start]
  Q -->|Understand the design| C[How it works + the permission gate]
  Q -->|Check the claims| D[Measured results + reproduce them]
  Q -->|Contribute| E[Contributor queue]
  Q -->|Review security| F[Threat model + audit probes]
  Q -->|Test on hardware| G[Voice hardware acceptance]

  A --> A1["ranjithrosan17.github.io/Quasnooze/demo"]
  B --> B1["README → Quick start"]
  C --> C1["README → How it works"]
  D --> D1["docs/RESULTS.md + npm run bench:check"]
  E --> E1["docs/contributing-queue.md"]
  F --> F1["docs/SECURITY.md + npm run audit"]
  G --> G1["docs/VOICE-HARDWARE-V1.md"]
```

### I want to see it, in one click

**[▶ Open the live demo](https://ranjithrosan17.github.io/Quasnooze/demo/)** — the real panel, scripted
answers, no model, no microphone, no install. The five motion states are at
[`/demo/visualizer.html`](https://ranjithrosan17.github.io/Quasnooze/demo/visualizer.html).

### I want it running locally, in about two minutes

```bash
git clone https://github.com/Quasynvo/Quasnooze.git && cd Quasnooze
npm run demo        # canned brain: the whole product, zero setup
```

That is the fastest honest look — a **canned brain**, so you are judging the surfaces, the
permission flow and the tool loop, not a model's intelligence. When you want real answers:

```bash
npm run setup       # guided: model, workspace, key, optional channels
npm run doctor      # verify what you configured
npm start           # panel on http://localhost:7777
```

Node.js 22+ is the only requirement. Windows 10/11 additionally unlocks the native voice host
(`npm run desktop`), which starts **muted**.

### I want to know how the safety actually works

Three layers, in the order a message hits them:

1. **Classify** — `src/risk.js` sorts every command into read / act / blocked. Read-only runs; act
   shows a preview and waits; blocked never runs.
2. **Approve** — `src/action-preview.js` renders a bounded, exact preview. Approval is single-use,
   session-bound and expiring; a comment in a chat message is not an approval.
3. **Verify** — `src/verify.js` reads the result back and labels it. `src/guard.js` then checks the
   *reply* against what actually happened, and flags claims the evidence does not support.

Read [docs/SECURITY.md](SECURITY.md) for the threat model, then run `npm run audit` to watch the
probes try to break it on your own machine.

### I want to check whether any of this is true

Good. That is the point of the repository.

```bash
npm run bench:check     # re-measures every number the README publishes
npm test                # the full suite
npm run audit           # adversarial self-check against your install
```

Results, methods and sample sizes: [docs/RESULTS.md](RESULTS.md). Where the product is behind the
field, scored against its own wishes: [docs/COMPETITIVE-FRONTIER.md](COMPETITIVE-FRONTIER.md).

### I want to contribute

Start with [Your first contribution](FIRST-CONTRIBUTION.md), then browse the
[contributor queue](contributing-queue.md) — a small, human-reviewed set of fully specified tasks,
each naming its files, its acceptance criteria and a rough time. Read the recent comments on an
issue before starting, so two people are not building the same thing.

House rules that are not negotiable, in [CONTRIBUTING.md](../CONTRIBUTING.md): **no new runtime
dependencies**, **anything that mutates the machine needs `dangerous: true`**, **never widen the
sandbox to make a test pass**, and **be honest in the docs — a documented gap is fine, an
undocumented one is a lie**.

### I want to test the voice path on real hardware

The synthetic speech numbers are text hypotheses. The physical-microphone acceptance run has **not
been performed**, and the harness prints `not run` for every condition rather than estimating one.
That is deliberate: [docs/VOICE-HARDWARE-V1.md](VOICE-HARDWARE-V1.md) explains what it measures, and
`npm run speech:hardware` regenerates it once someone with a Windows machine and a microphone has
recorded a session.

---

## The honest part

This repository would rather lose a user at the door than mislead one across it.

- **Voice latency** is roughly 1.5 s to first sound with silence-only turn-taking — far behind
  full-duplex research systems. Scored honestly in [COMPETITIVE-FRONTIER.md](COMPETITIVE-FRONTIER.md).
- **Speech on numbers and names** is the weakest measured condition; most remaining errors are wrong
  digits in the transcript itself, which no router can recover.
- **Encryption at rest is opt-in** — personal stores are plaintext by default. AES-256-GCM
  encryption can be enabled with `QUASNOOZE_ENCRYPT_AT_REST=on`; see `.env.example` for key handling
  and migration. Owner-only permissions do not make plaintext files encrypted.
- **OS control is Windows-only**, through the companion. Linux and macOS get the assistant, not the
  laptop control.
- **It is a preview.** The npm package is published, but native Windows voice and physical-hardware
  acceptance remain previews; use the release notes and hardware report for current status.

## Where everything else lives

| If you want… | Go to |
| --- | --- |
| the full user guide | [GUIDE.md](GUIDE.md) |
| every measured number and how to reproduce it | [RESULTS.md](RESULTS.md) |
| what is stored on your disk, and the caps | [USER-STATE.md](USER-STATE.md) |
| the motion/voice interface contract | [VISUALIZER.md](VISUALIZER.md) and [VOICE.md](VOICE.md) |
| chat channels (Telegram, Discord, Slack, Matrix, WhatsApp) | [CHANNELS.md](CHANNELS.md) |
| the parts an attacker attacks | [SECURITY.md](SECURITY.md) and [AUDIT.md](AUDIT.md) |
| what the project refuses to claim | [AWESOME-LISTS.md](AWESOME-LISTS.md) |
| what it plans to build, and in what order | [UNBEATABLE-ROADMAP.md](UNBEATABLE-ROADMAP.md) |

---

*Maintained by [Ranjith Rosan](https://github.com/RANJITHROSAN17) and the
[contributors](https://github.com/Quasynvo/Quasnooze/graphs/contributors), under
[Quasynvo](https://github.com/Quasynvo). MIT licensed.*
