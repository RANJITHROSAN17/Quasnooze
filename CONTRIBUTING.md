# Contributing to Quasnooze

Quasnooze is a personal project that happens to be useful to other people. Contributions are
welcome, especially the kind that make it **safer** or **work in more places**.

New to the project? Read [Your first contribution](docs/FIRST-CONTRIBUTION.md). It covers
choosing and claiming an issue, the no-install test path, opening a pull request, and the
first-timer CI approval step.

## Ground rules

1. **No required runtime dependencies.** This is a feature, not an accident: the whole gateway is
   Node standard library so it installs instantly and cannot be broken by a transitive release.
   Optional integrations may live in `optionalDependencies` (the WhatsApp bridge, the terminal QR).
   If you need something, write the 100 lines — `src/channels/ws.js` is the example.
2. **Anything that mutates the machine needs `dangerous: true`** on its tool definition. If a
   new tool can write, delete, execute or spend, it goes behind the approval gate. No exceptions.
3. **Never widen the sandbox to make a test pass.** `QUASNOOZE_WORKSPACE` containment is checked in
   `resolveInWorkspace()`. If your change needs a path outside it, the tool is wrong, not the guard.
4. **If the model can get it wrong, check it in code.** That is what `src/guard.js` is for. A new
   class of claim ("I booked it", "I paid") should come with a matching audit rule.
5. **Be honest in the docs.** If something is half-working, say so in the README's limitations
   section. A documented gap is fine; an undocumented one is a lie.

## Getting set up

```bash
git clone https://github.com/RANJITHROSAN17/Quasnooze && cd Quasnooze
node --test test/docs.test.js   # one focused test — start here
npm test          # full suite, no model needed
npm run audit     # the adversarial self-check — does the product still refuse attacks?
npm run demo      # mock brain — the whole app, no Ollama required
npm run verify    # tests + audit + benchmark freshness
```

There is **no install step** for the built-in tests: the repository has no required runtime
dependencies. `npm install` is only for the optional WhatsApp bridge. You do **not** need a GPU, an
API key or any chat tokens to develop most of Quasnooze. The mock brain exercises the full agent
loop, streaming, approvals and reminders. See [Your first contribution](docs/FIRST-CONTRIBUTION.md)
for the complete clean-checkout path.

## Your first PR

Browse the [open, unassigned good first issues](https://github.com/RANJITHROSAN17/Quasnooze/issues?q=is%3Aissue+is%3Aopen+no%3Aassignee+label%3A%22good+first+issue%22) for a place to start. Read the recent comments first to see whether another contributor has already picked up the issue. If it is free, claim it with a one-line comment; you do not need to wait for an assignment.

If an issue is labelled `up-for-grabs` but not `good first issue`, it is a medium task with more
design freedom, not a starter task. `help wanted` means community help is welcome; it does not
mean the task is small.

Your workflows will show **"awaiting approval"** on your first pull request. That is normal:
GitHub holds CI and Security runs from first-time contributors until a maintainer approves them,
and Quasnooze keeps that gate on because the suite spawns processes and boots a real server — `npm test`
shells out to `scripts/audit.js` through `test/selfcheck.test.js`, and `test/hardening.test.js`
starts a child process. Fork PRs must never run that with a token that can write.

A maintainer approves the runs by hand and says so on the PR ("approved, CI is running"). The
repository's queue records a first-review target of **24 hours** (`meta.reply_sla_hours` in
`.github/roadmap.json`; see [the contributor queue](docs/contributing-queue.md)). Treat that as a
target, not a guarantee. You do not need to ping, re-push or close and reopen the PR to get it
moving.

Do not close an issue and open a new copy of it to “refresh” the queue. If scope needs to change,
edit the issue body or leave a comment. A close-and-refile cycle destroys the discussion and
usually hides work that is still unfinished.

## Where things live

| Path | What belongs there |
|---|---|
| `src/tools.js` | a new capability. Declare it once; every channel gets it free |
| `src/channels/*.js` | a new chat app. Receive text → `routeMessage()` → send text |
| `src/agent.js` | the loop, approvals. Change reluctantly |
| `src/guard.js` | new honesty rules, with a test each |
| `src/timeparse.js` | natural-time parsing. Pure, clock-injected, testable |
| `test/*.test.js` | must pass on Node 22, 24 **and** 26 (CI runs all three) |
| `scripts/audit.js` | a new probe, if you add a guard rail. Same rules as `test/` |
| `.github/prompts/self-improvement.md` | the rules an agent must follow before proposing work here |

## If you touch a guard rail

`src/tools.js` (sandbox, command screen, child environment), `src/server.js` (host/origin
checks) and the panel's renderer are the parts an attacker aims at. Two extra rules:

1. `npm run audit` must still pass — it runs the probes from `docs/AUDIT.md` against your
   change. If a probe starts failing, the change reintroduced a real defect; the probe is
   not the thing to edit.
2. If you find a *new* way through, add it to `scripts/audit.js` **and** `test/audit.test.js`,
   then fix it. A bypass that is closed but unrecorded will reopen.

## Adding a tool (the common case)

```js
{
  name: "deploy_preview",
  dangerous: true,                       // ← required if it can change anything
  description: "Build and deploy the current project to a preview URL.",
  parameters: {
    type: "object",
    properties: { project: { type: "string", description: "folder name" } },
    required: ["project"],
  },
  async run({ project }, ctx) {
    const res = await runShell("npm run deploy", { cwd: project });
    return { ok: res.ok, output: res.stdout || res.stderr };
  },
}
```

Then add one test that asserts the happy path **and one that asserts refusal** — the refusal
test is the one that matters.

## Style

- Plain ESM, no build step, no TypeScript. JSDoc where it earns its keep.
- Comments explain *why*, not *what*. If a line needs a "what" comment, rename something.
- Errors are values the model can read and act on: `{ ok: false, output: "…" }`, never a throw
  from a tool body unless it is genuinely exceptional.
- Keep motion meaningful and unobtrusive. Follow docs/VISUALIZER.md; never imply audio activity, progress or permissions that the runtime has not reported.

## Pull requests

- One idea per PR, with the reasoning in the description. If it changes behaviour, say what
  breaks and who might notice.
- The focused test command from the issue green, `npm test` green before you request review, and
  `node --check` on anything you touched.
  On Windows, turn on Developer Mode first: the symlink tests need permission to create links.
- State what you did **not** verify. “No physical microphone was used” is a useful sentence; a
  silent gap is not.
- Security-relevant changes: explain the threat you are defending against. "It felt safer" is
  not a threat model — `docs/SECURITY.md` sets the tone.
- Do not add a runtime dependency, do not widen the sandbox, and do not weaken an approval or CI
  check to make a test pass.

## Where ideas come from

A small program looks at this repository every day and files **at most one**
proposal — measured coverage, broken documentation links, configuration that
nobody documented, and the issues people actually open. It never writes code and
never merges anything. See [docs/GROWTH.md](docs/GROWTH.md) for the rules, and
`npm run growth` to see what it would say today.

If it files something you disagree with, close it — the fingerprint keeps it
quiet for a month, and a closed proposal stays closed. If it files something
that is simply wrong, that is a bug in `scripts/growth.js` and a good issue.

## Maintainers: filing a starter issue

Use [the good-first-issue review template](docs/GOOD-FIRST-ISSUE-TEMPLATE.md) before applying
`good first issue`. It requires a verified current behaviour, exact files, one focused test command,
an acceptance checklist, explicit exclusions, and an environment table. If a task needs a model,
Windows, a physical microphone or an owner decision, it is not a starter issue.

Do not close and re-file an issue to move it up the queue. Edit the body, narrow the scope, or close
it with evidence.

## Reporting a security issue

Please **do not** open a public issue for an approval-gate bypass, sandbox escape, or anything
that lets a message from an unauthorised account reach a tool. Open a minimal private report via
GitHub's "Report a vulnerability" on the Security tab, and include the smallest reproduction you
can.
