# Feasibility: extracting the verifier as `@quasynvo/verify`

**Verdict: feasible with low effort, because the extraction already happened
architecturally.** `src/verify-core.js` is a portable, zero-dependency ESM
module designed to run identically in Node, browsers, and edge runtimes, with
no host/filesystem/store/network imports. The website copy
(`site/demo/verify-core.js`) is generated from it, `src/verify.js` registers
product verifiers on top of it, and the AI Trust Challenge imports it directly.
What remains is packaging, not refactoring.

## Current state

| Fact | Detail |
|---|---|
| Canonical source | `src/verify-core.js` (single file, ~300 lines) |
| Dependencies | None (Node builtins only; guarded `performance`/`Date` usage) |
| Module system | ESM (`"type": "module"` repo-wide) |
| Runtime targets | Node ≥22, browsers, edge runtimes (per module contract) |
| Generated copies | `site/demo/verify-core.js` via `scripts/build-demo-site.js` |
| Name availability | `@quasynvo/verify` returned 404 from the npm registry when checked for this assessment (re-verify at publish time) |
| Main package | `quasnooze@1.0.0`, no `exports` map currently |

## Real API surface today (no vaporware)

```js
import {
  VERIFIED, CONTRADICTED, UNVERIFIED, // verdict tokens
  verifyWithAdapter,                  // orchestration: claimed vs. observed
  evaluateWriteReadBack,              // file write evaluator
  evaluateRecordReadBack,             // reminder/task record evaluator
  evaluateCalcReadBack,               // numeric answer evaluator
  evaluateMoveReadBack,               // move/rename evaluator
  resolveExecutionStatus,
  describeVerification,
  EXECUTION_STATUS,
  VERIFICATION_CASES,                 // 24 fault-injection + clean fixtures
  runVerificationSuite,               // live conformance runner
} from "src/verify-core.js"; // → "@quasynvo/verify" if extracted
```

(An earlier sketch proposed a single `verify({action, expected, observed})`
helper; the shipped API is adapter-based instead, because the read-back —
not the caller — defines what "observed" means per action type. Any packaged
API should wrap, not replace, `verifyWithAdapter`.)

## Minimal example (executed against the current module)

```js
import { verifyWithAdapter, evaluateWriteReadBack } from "./src/verify-core.js";

const result = await verifyWithAdapter({
  action: "write_file",
  args: { path: "notes.txt", content: "Meeting notes" },
  claimed: { ok: true },
  adapter: (args) =>
    evaluateWriteReadBack({
      expected: args.content,
      actual: "",        // read-back: the file never landed
      exists: false,
      readable: false,
    }),
});

console.log(result.status); // "contradicted"
```

## Packaging options

### Option A — subpath export from `quasnooze` (recommended first step)

Add an `exports` entry like `"./verify": "./src/verify-core.js"` so users can
`import { verifyWithAdapter } from "quasnooze/verify"`.

⚠️ **Migration risk:** the package currently has *no* `exports` map, so deep
imports (`quasnooze/src/...`) work today. Introducing an exports map
restricts subpaths by default and could break existing consumers. Mitigate
with a passthrough during transition (`"./*": "./*"`), a major-version bump,
or a deprecation window — and say so in the changelog. This is the one
genuinely delicate step; do not rush it into a patch release.

### Option B — standalone `@quasynvo/verify` package

Publish `verify-core.js` (published file list trimmed to the core + types +
README) as its own scoped package with independent versioning. Cleaner
semver story and smaller install footprint for agent-framework users who
don't want the whole assistant; costs a second release train to maintain.

Recommendation: **B if there is real external demand** (issues/PRs asking for
the verifier standalone), **A as the cheap interim step** once the exports-map
migration is planned properly. Neither should block the challenge launch.

## Remaining work for a publishable package

1. **Type declarations.** No `.d.ts` today; JSDoc coverage is partial.
   Hand-write declarations for the public surface (or generate with
   `tsc --declaration`) — roughly a day including tests against them.
2. **Package hygiene.** `files` allowlist (core + types + README/LICENSE),
   `engines` floor (Node ≥22 as the module now assumes), `sideEffects: false`.
3. **Conformance as the test suite.** `runVerificationSuite(VERIFICATION_CASES)`
   already expresses the contract; publish those cases as fixtures so
   consumers can pin `matchedExpected` in their own CI.
4. **Docs.** One-page API reference mapping each evaluator to its read-back
   fields, plus the fail-closed semantics (missing/throwing/garbage adapters
   → `UNVERIFIED`, never `VERIFIED`).
5. **Framework adapters (later, demand-led).** Thin helpers for common agent
   loops are intentionally out of scope until users ask; the core contract
   (adapter returns verdict-shaped evidence) is the integration point.

## Estimated effort

- Option A (with careful exports migration + types): **1–2 days**, mostly
  migration safety and changelog communication.
- Option B (new package, types, docs, release automation): **3–5 days**,
  dominated by release-process setup rather than code.

## Risks and limits

- **Name availability** was verified once (404); npm scope rules require the
  `@quasynvo` org to own the scope — it already publishes
  `quasnooze`, so this should be straightforward.
- **API stability:** the evaluator result shape is internal-ish today (the
  product consumes it); freezing it as a public contract needs a deliberate
  vocabulary review (field names like `claimed`/`adapter` are good; `ms`
  timing is best-effort and must stay documented as such).
- **The verifier proves state, not intent.** Packaging must carry the same
  limitation disclosures as the product docs; a library badge must never imply
  "this output is correct", only "this output matches its read-back".
