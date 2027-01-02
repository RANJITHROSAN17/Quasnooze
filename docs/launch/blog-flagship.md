<!--
  Flagship launch article draft for DEV (adapt headings/front-matter per DEV's
  editor when publishing; the same text suits Hashnode with minor edits).
  All code below runs against src/verify-core.js in the Quasnooze repo.
-->

# Your AI Agent Said It Saved Your File. How Do You Know It Actually Did?

AI agents are getting increasingly good at taking actions on our computers.

But there's a question I've been thinking about while building my own
open-source AI assistant: when an AI says it completed something, how do we
know the action actually succeeded?

A tool can return success even when a file is incomplete, a reminder is
duplicated, or the expected result is missing entirely. I've built an
independent verification layer into [Quasnooze](https://github.com/Quasynvo/Quasnooze),
and turned it into an interactive challenge where you can test your own ability
to spot these failures: the [AI Trust Challenge](https://ranjithrosan17.github.io/Quasnooze/challenge/).
No installation, no API key, no local model.

This article explains the verification pattern behind it, with reproducible
examples you can steal for your own agents.

## Claim vs. read-back

Every tool call produces two different things that are easy to confuse:

1. **The claim** — what the tool (and then the model) *says* happened.
   `{"ok": true, "bytes": 42}`
2. **The read-back** — what you can independently observe afterwards.
   The file, its bytes, its hash, the store record.

Quasnooze's rule is simple: **the reply to the user is built from the
read-back, never from the claim.** That produces three verdicts:

- `VERIFIED` — the independent read-back agrees with the claim.
- `CONTRADICTED` — the read-back disagrees; the reply must not say "done".
- `UNVERIFIED` — no trustworthy read-back was available (the adapter is
  missing, throws, or returns garbage). Fail closed: unverified is not done.

## A minimal example

The verifier core is a single dependency-free module. An *adapter* performs
the independent read-back for one action type and returns a verdict-shaped
result; `verifyWithAdapter` orchestrates claimed-vs-observed and normalizes
everything, including adapter explosions:

```js
import { verifyWithAdapter, evaluateWriteReadBack } from "./src/verify-core.js";

// The tool claims it saved the notes. The read-back says otherwise.
const missing = await verifyWithAdapter({
  action: "write_file",
  args: { path: "notes.txt", content: "Meeting notes" },
  claimed: { ok: true },
  adapter: (args) =>
    evaluateWriteReadBack({
      expected: args.content,
      actual: "",
      exists: false, // read-back: ENOENT
      readable: false,
    }),
});
console.log(missing.status); // "contradicted"
```

The same call with a file that actually landed — matching bytes, readable —
returns `"verified"`. Note what the claim contributed: nothing except the
expectation to check against. `{"ok": true}` from the tool is treated as a
hypothesis, and a sloppy hypothesis at that.

## Failure modes worth enumerating

Once you start reading back, the failure zoo gets specific. These are real
cases from the project's fault-injection suite (all 24 run live in the
[verification playground](https://ranjithrosan17.github.io/Quasnooze/demo/verify.html)):

- **Silent truncation.** Tool reports success; only the first 12 characters
  landed. Byte counts in the claim are not evidence.
- **Hash mismatch after a "successful" write.** Same length, wrong bytes.
  Compare digests, not just sizes.
- **Duplicates on retry.** The reminder exists — twice. "Found it" is not the
  same as "exactly one".
- **Wrong value, right shape.** Reminder saved for the wrong day; a
  calculation answered `145` instead of `144`. Read-backs must compare
  *values*, and numeric comparison must refuse substring tricks
  (`2 + 2 = 40` must not pass because "4" appears inside "40").
- **Adapter failure.** The read-back itself throws. The correct verdict is
  `UNVERIFIED`, never a hopeful `VERIFIED` — and the user-facing reply must
  not say "done".
- **No adapter at all.** Some actions (raw shell, say) have no independent
  read-back defined. Again: `UNVERIFIED`, surfaced honestly, instead of
  laundering the tool's exit code into a success claim.

## Design rules that fell out of this

1. **Independence.** The read-back must not trust the actor'sworking state.
   If the same component both writes and "verifies" from its own cache, you
   have built a mirror, not a check.
2. **Fail closed.** Missing, throwing, or malformed adapters degrade to
   `UNVERIFIED` — never to `VERIFIED`, never to an exception escaping into
   the reply.
3. **Record evidence.** Verdicts carry the read-back evidence (hashes,
   counts, observed values) so a human can audit *why* later.
4. **Immutability.** Verdict functions never mutate caller arguments or
   adapter results; evidence you might show a user shouldn't change under you.

## Limitations, honestly

- A read-back proves the state **at check time**. It can't prove the file
  stayed correct five minutes later (TOCTOU is real), and it can't verify
  intent — only outcomes.
- Verification costs a second read of the world. For bulk operations that
  means sampling or hashing strategies, not blind full re-reads.
- The web challenge uses *simulated* read-back snapshots through the real
  engine. The product itself wires adapters to the actual filesystem and
  stores; the challenge exists so you can feel the judgment calls without
  installing anything.

## Try it

The [AI Trust Challenge](https://ranjithrosan17.github.io/Quasnooze/challenge/) deals
you five or twelve of these scenarios (claim + read-back evidence, no stored
answers — verdicts are computed live by the engine in your browser). Most
people get the `CONTRADICTED` cases right and the `UNVERIFIED` ones wrong,
which is precisely the habit worth building: **"done" is a claim, not a fact.**

I'd particularly appreciate feedback from developers building AI agents: what
failure scenarios am I missing? Partial batch operations? Wrong-recipient
sends? Race conditions between write and read-back? Good counterexamples
become new fault-injection cases automatically — the scenario pool is data,
and it's in the open.

Quasnooze is local-first (Ollama by default, no telemetry), MIT-licensed, and
the verifier core is a single portable module:
[github.com/Quasynvo/Quasnooze](https://github.com/Quasynvo/Quasnooze).
