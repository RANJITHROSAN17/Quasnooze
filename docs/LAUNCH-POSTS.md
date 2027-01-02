# Launch posts — paste-ready drafts

Everything here is drafted, **nothing is posted**. Adapt per platform
rules at posting time; do not announce a gist/image anywhere until its
real URL exists (see [DISTRIBUTION-DRAFTS.md](DISTRIBUTION-DRAFTS.md) and
[LAUNCH.md](LAUNCH.md)). Every number below comes from
[RESULTS.md](RESULTS.md) or `quasnooze verify` — keep it that way.

Links used below:

- Repo: `https://github.com/Quasynvo/Quasnooze`
- No-install scripted demo: `https://ranjithrosan17.github.io/Quasnooze/demo/`
- Install: `npm install -g quasnooze`

---

## Show HN

**Title**

```text
Show HN: Quasnooze – a local-first assistant that verifies its actions actually happened
```

**Body**

```markdown
I built Quasnooze, a local-first personal assistant (Node.js, zero runtime
dependencies, MIT) that doesn't trust its own tools.

Most agents report "done" because the tool returned OK. Quasnooze runs an
independent read-back after every action and labels the result Verified,
Contradicted or Unverified. There's a fault-injection proof you can run
with no model installed:

    npm install -g quasnooze
    quasnooze verify

It injects 20 dishonest-tool scenarios — a write that silently never
happened, a sum reported as 2+2=5, truncated reads — and classifies each
one. Current build: 20/20 correct, 0 silent wrong-successes.

Other basics: Ollama is the default provider (cloud providers opt-in),
actions that change state show a preview and need explicit approval (a
spoken "yes" can never approve), memory/reminders/documents stay as files
on your machine, and there are optional Telegram/Discord/Slack/Matrix/
WhatsApp channels plus a Windows voice preview that starts muted.

Honest limitations, also in the README: it's an engineering preview;
personal state is plaintext by default (optional AES-256-GCM at rest);
tools run with your privileges, not in an OS sandbox — approval is the
control; physical-microphone acceptance hasn't been run on hardware yet,
so those numbers are withheld rather than invented.

Scripted browser demo (no install, labelled as scripted):
https://ranjithrosan17.github.io/Quasnooze/demo/

Happy to answer anything — especially hostile questions about the
read-back design, which is the part I'd most like stress-tested.
```

## r/LocalLLaMA

**Title**

```text
I built a local-first assistant that verifies its tools actually did the thing — with a runnable fault-injection proof
```

**Body**

```markdown
Posting a project I've been building: **Quasnooze**, a local-first
personal assistant (Node 22+, zero runtime dependencies). Ollama is the
default provider; cloud models, browser speech and chat channels are
separate opt-ins, never silent fallbacks.

The part that's different: after any tool runs, Quasnooze reads the
result back through an independent path and labels it Verified /
Contradicted / Unverified instead of passing the tool's "success" up to
you. `quasnooze verify` injects 20 lying-tool faults (dropped writes,
2+2=5, truncation…) — 20/20 classified correctly, 0 silent
wrong-successes, and it runs with no model at all:

    npm install -g quasnooze && quasnooze verify

Also: approval previews for anything state-changing (voice "yes" can't
approve), cited local document search, reminders/schedules on disk,
1,781 tests in CI.

Limits up front: engineering preview, plaintext state by default
(optional encryption), no OS sandbox — read the README's limitations
section before judging the claims. Scripted demo (labelled scripted):
[link the demo page]

Questions welcome — particularly: where does read-back *not* exist for
the tools you run locally, and what do you do there?
```

## r/selfhosted (only if it genuinely fits the rules/thread)

> Fit warning: Quasnooze is one person on one laptop today (see
> [AWESOME-LISTS.md](AWESOME-LISTS.md) §4). Post only where the community
> treats single-user local apps as in-scope; a "does not fit" close is
> public and sticky. If in doubt, skip this one.

**Title**

```text
Quasnooze: a single-user, local-first Node assistant that asks before changing things — and verifies after
```

**Body**

```markdown
A small self-contained thing for your own machine: **Quasnooze** is a
Node.js assistant (zero runtime dependencies) that runs against a local
Ollama model by default. Conversations, memory, reminders and settings
are files on the machine; nothing phones home — telemetry is a local
preview that sends nothing (`willSend: false`).

Two guardrails define it:
1. Anything that changes files/state shows an action preview and waits
   for your explicit approval.
2. After the tool runs, the result is read back independently and
   labelled Verified / Contradicted / Unverified. `quasnooze verify`
   demonstrates the labelled cases with injected faults.

    npm install -g quasnooze
    quasnooze verify   # no model needed for this step

Honest limits: it's an engineering preview; state is plaintext by
default (optional AES-256-GCM); tools run as your user, so approval is
the control. Optional Telegram/Discord/Slack/Matrix/WhatsApp bridges
are off unless you connect them.

Repo: https://github.com/Quasynvo/Quasnooze
```

## Product Hunt

**Tagline (≤60 chars)**

```text
The local-first assistant that checks its work before saying "done"
```

**Description**

```markdown
Quasnooze is a local-first personal AI assistant (Node.js, zero runtime
dependencies, MIT) built around one idea: a tool saying "success" is a
claim, not proof.

After every action, Quasnooze reads the result back independently and
labels it Verified, Contradicted or Unverified — and warns you when a
tool lied. Run the proof yourself, no model required:

quasnooze verify → 20/20 fault scenarios classified correctly,
0 silent wrong-successes.

Ollama by default (cloud opt-in), approval previews before any change,
memory/reminders/documents kept as files on your own machine, optional
chat-channel bridges, Windows voice preview that starts muted.

Engineering preview — limitations are printed in the README, not buried.
```

**Maker's first comment (fill the bracket after the demo recording)**

```markdown
Hi all — I'm [name], I built Quasnooze after one fake "done!" too many.

[45-second clip: an action is previewed, approved, then read back and
labelled Verified — followed by a tool that claims 2+2=5 and gets caught
as Contradicted.]

Everything in the clip is reproducible: `quasnooze verify` injects 20
lying-tool faults and classifies them; the full regression suite is
1,781 tests. I'd love your hardest questions, especially on where
independent read-back isn't possible.
```

## X / LinkedIn launch thread

```text
1/ Most AI assistants lie to you by accident: the tool returned "OK", so
   they say "done" — even when the file was never written.

   I built Quasnooze, a local-first assistant that reads the result back
   and labels it Verified / Contradicted / Unverified. 🧵

2/ The proof runs with no model installed:

   npm install -g quasnooze
   quasnooze verify

   20 injected faults — dropped writes, corrupted sums, truncation.
   20/20 classified correctly. 0 silent wrong-successes.

3/ [Attach the recorded clip or the verify-demo GIF here — captioned
   "scripted faults, real classifier".]

4/ Local by default (Ollama), approval before changes, a spoken "yes"
   can never approve, your data stays as files on your machine.
   Zero runtime dependencies. MIT.

5/ It's an engineering preview and the README says so — plaintext by
   default, no OS sandbox, hardware mic numbers withheld until run.

   If "the agent said done but nothing happened" has burned you, this
   is for you: https://github.com/Quasynvo/Quasnooze
```

**Weekly build-in-public template** (one per week, fill brackets with
only measured/run results):

```text
This week in Quasnooze:

• Shipped: [one concrete thing + issue/PR link]
• Caught: [one failure the verifier/refusal path caught, or "none"]
• Number you can rerun: [command + result, e.g. `quasnooze verify` → …]

Repo: https://github.com/Quasynvo/Quasnooze
```

## Creator outreach DM / email

```text
Hi [name] — I maintain Quasnooze, a local-first Node assistant (zero
deps, Ollama by default) whose party trick is independent read-back
verification: after a tool runs, it re-reads the result and labels it
Verified / Contradicted / Unverified instead of trusting "success".

There's a 45-second demo worth stealing: a tool claims 2+2=5 and gets
caught live. I can send the clip, a build to poke at, and myself for
questions on camera if useful — full disclosure of any access in your
description, your call entirely.

Repo: https://github.com/Quasynvo/Quasnooze
Demo (scripted, labelled): https://ranjithrosan17.github.io/Quasnooze/demo/

No pitch deck, no asks beyond an honest look.
```

## Community intro (Discord/forum/server announcement)

```markdown
New project in the space: **Quasnooze** — local-first assistant
(Node.js, zero runtime deps, MIT) that verifies tool results by reading
them back (Verified / Contradicted / Unverified) instead of trusting
return values. Ollama-default, approval previews for state changes,
1,781 tests, and a no-model `quasnooze verify` proof you can rerun.

Engineering preview; limitations are in the README. Would value
sceptical questions more than stars:
https://github.com/Quasynvo/Quasnooze
```

---

## Appendix — Discussion seed posts (paste verbatim)

GitHub Discussions is enabled on the repo with categories Announcements,
Q&A, Ideas, Polls, Show and tell. The automation token cannot create
discussions (403) — paste these three from the maintainer session.

### Announcement: "Welcome — start here: what these discussions are for"

```markdown
Welcome to the Quasnooze community.

**Quasnooze** is a local-first personal AI assistant (Node.js 22+, zero
runtime dependencies, MIT) that *verifies its own actions*: after a tool
runs, it reads the result back and labels it **Verified**,
**Contradicted**, or **Unverified** instead of trusting the tool's claim.

Quick links:
- Try it: `npm install -g quasnooze` then `quasnooze verify`
  (no model needed)
- Scripted demo: https://ranjithrosan17.github.io/Quasnooze/demo/
- Docs: README → Start here / User guide / Results

What belongs where:
- **Discussions** — questions, setup help, "show what you built", ideas
- **Issues** — reproducible bugs and concrete feature requests
  (please use the templates)

House rules: be kind, no spam/promotion dumps, and benchmarks must link
to a reproducible method. Numbers without a rerun path get removed —
that's the whole point of this project.

New here? Pick a `good first issue` or introduce yourself below.
```

### Q&A: "How to get help — include these three things"

```markdown
Stuck on setup or a provider? A report with these three things gets a
fast, useful answer (and most "bugs" resolve at step 1 or 2):

1. **Versions** — `quasnooze --version`, your Node version, OS.
2. **Provider + model** — e.g. Ollama + model name, or which cloud
   provider you configured. (Never paste API keys.)
3. **Verify output** — run `quasnooze verify` and paste the summary
   line. If it doesn't say `20/20 correct · 0 silent wrong-successes`,
   say so — that's diagnostic gold.

Also helpful: the exact command/request you ran, what you expected,
what happened instead, and any redacted error text.

For reproducible bugs, please open an **Issue** using the template so
it stays trackable; questions and setup help live happily here.
```

### Show and tell: "Show a task Quasnooze verified — or a caught lie"

```markdown
Show your work — literally. Post:

- A task Quasnooze completed and labelled **Verified** (screenshot of
  the receipt/verdict beats a description), or
- A **Contradicted** catch: the tool claimed success, read-back
  disagreed. These are the project's reason to exist.
- A workflow, prompt pattern, or channel setup others can steal.

Rules: scripted/demo content must be labelled scripted; no real
personal data, paths with usernames, or keys in screenshots; benchmark
claims need the rerun command. Fake "Verified" posts will be removed —
the irony would be too much.
```
