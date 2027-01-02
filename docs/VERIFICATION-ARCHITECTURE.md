# Verification Architecture

How Quasnooze separates "the tool ran" from "the outcome was independently
proven", and the modules that make up the trust layer.

## The core idea

A tool's return value is a **claim**, not proof. The verifier reads the world
*after* the action and decides whether the claim holds. Three verdicts:

- **verified** — an independent read-back agrees with the claim
- **contradicted** — the world disagrees; the reply must not say "done"
- **unverified** — no trustworthy read-back exists (it is never silently green)

The third state is the one most products skip. A boolean `ok` collapses
"success" and "we did not check" into one, which is how an assistant ends up
lying without a bug in it.

## Modules

| Module | Responsibility |
|---|---|
| `src/verify-core.js` | Portable, zero-dependency verdict primitives: `VERIFIED`/`CONTRADICTED`/`UNVERIFIED`, `EXECUTION_STATUS`, `resolveExecutionStatus`, number parsing/comparison. Runs in Node, browsers, edge. |
| `src/verify.js` | The per-tool read-backs. One verifier per tool that changes something (`write_file`, `calculator`, `add_task`, `remind`, `remember`, task/reminder/workflow mutations, OS window/clipboard actions). A tool with no verifier is honestly `unverified`. |
| `src/evidence-contract.js` | Versioned structured evidence receipts. Separates **execution status** (did the tool attempt to run?) from **verification result** (what did the world show?). Enforces invariants: a contradicted receipt carries a `failureReason`; a partial execution is never fully verified. |
| `src/file-diff.js` | Zero-dependency before/after diff: line-level LCS, word-level, unified render, encoding/BOM/line-ending detection. A different hash is never, by itself, proof of correctness. |
| `src/file-integrity.js` | Transactional file modification. Captures a baseline (existence, size, encoding, line endings, SHA-256, mtime, snapshot), performs an atomic write, independently re-reads, and classifies the outcome (correctly changed, already matched, changed incorrectly, partially changed, unable to verify, changed externally). Offers guarded rollback. |
| `src/outcome-verify.js` | Outcome-based verification for coding tasks. Reproduces the failure, runs the relevant test, runs regressions/build, and refuses to label a bug "fixed" unless the acceptance condition is met. Model-free: the test runner is the system of record. |
| `src/backup.js` | Versioned, checksummed state backup and validated restore (memory, tasks, reminders, schedules, personas, sessions, skills). Refusal-first: approval grants and credentials never cross an archive boundary. |
| `src/agent/receipts.js` | Per-turn receipt ledger. Counts applied/failed/not-run operations; a contradicted action never reads as applied. |
| `src/baseline.js` | Reproducible, content-free latency baseline with percentile math, reused by the benchmark. |

## The verification lifecycle

1. **Intent** — capture the requested outcome and acceptance criteria.
2. **Baseline** — capture the original state (hash, size, snapshot).
3. **Preview** — explain the planned change and affected resources.
4. **Authorization** — apply the existing approval/permission requirements.
5. **Execution** — perform the approved action once.
6. **Observation** — independently inspect the resulting state (fresh read).
7. **Validation** — compare observed state with the requested outcome.
8. **Evidence** — build a structured execution receipt.
9. **Recovery** — offer safe rollback where applicable.
10. **Report** — present the actual result in plain language.

## Invariants the architecture enforces

- A verifier that throws is `unverified`, never `verified` — a check that fails
  open is not a check.
- A successful execution can still be `contradicted` or `unverified`.
- A partially successful workflow never appears fully verified.
- The model never overwrites a deterministic verification result.
- Unavailable evidence is never described as proof.
- Verification works without an LLM: file comparison, hashing, diff, backup,
  rollback, deterministic verification, benchmark, and evidence inspection all
  run model-free.

## Compatibility

The evidence contract is additive and versioned (`schemaVersion`). Receipts
carry both the execution status and the verification result so existing
clients that read either field keep working. Breaking changes bump the major
version and require a migration path.
