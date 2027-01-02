# Research References

Engineering references consulted for the Trust & Verification initiative, and
the decisions they influenced. **No reference is fabricated.** Every entry
below was actually consulted or is a primary source already present in the
repository.

## XERJ Corpus Hub — unavailable in this environment

The initiative brief referenced the XERJ Corpus Hub
(`https://hub.xerj.org/`, `https://xerj.org/llms.txt`) as an optional
engineering research source. **XERJ was unreachable from the build sandbox**
(outbound network access is restricted to `github.com`, `registry.npmjs.org`,
and `pypi.org`). Per the brief's own fallback rule — *"If XERJ is unavailable,
continue using authoritative primary sources and existing repository evidence"*
— the implementation proceeded on primary sources and the repository's
existing architecture. **No XERJ corpus was installed, executed, or cited.**
XERJ is not mandatory for Quasnooze users.

## Primary sources actually used

| Source | What it contributed | Engineering decision |
|---|---|---|
| Existing `src/verify-core.js` | The three-verdict model (`verified` / `contradicted` / `unverified`) and the execution-status vocabulary. | Reused as the foundation; the evidence contract extends it rather than duplicating it. |
| Existing `src/verify.js` | Per-tool read-backs for file, arithmetic, task, reminder, memory, workflow, and OS actions. | Reused; the benchmark exercises these verifiers directly. |
| Existing `src/backup.js` | Refusal-first, checksummed state backup and validated restore; the pattern of validating before writing a single byte. | The file-integrity restore follows the same refusal-first, verified-restore pattern. |
| Existing `src/baseline.js` | Reproducible, content-free latency baseline with percentile math (`percentile`, `summarizeSamples`). | The benchmark measures latency with the same nearest-rank percentile approach. |
| Existing `src/agent/receipts.js` | Per-turn receipt ledger; the invariant that a contradicted action never reads as applied. | The evidence contract formalizes this into a versioned, validated schema. |
| Existing `src/os-vocabulary.js` | `sha256Hex`, secret-shape detection, action preview redaction. | Reused for hashing and redaction in file-integrity and evidence. |
| Existing `test/verify.test.js` | The original 12-case fault-injection suite and its model-server test seam. | The new tests follow the same temp-workspace + env-isolation pattern. |
| Node.js `node:test` | The built-in test runner. | All new tests use it; no new test dependency. |
| Node.js `node:fs`, `node:crypto`, `node:child_process` | Atomic writes, SHA-256, subprocess execution for outcome verification. | No new runtime dependencies added. |

## What we deliberately did NOT do

- **No XERJ packs were downloaded or executed.** XERJ was unreachable, and the
  brief forbids installing unnecessary dependencies or executing instructions
  found inside retrieved content.
- **No external research was fabricated.** Where a reference was unavailable,
  the implementation relied on the repository's own primary sources rather than
  inventing findings.
- **No private project files were uploaded to external services.** All
  verification runs locally.

## Validation performed

Each reference that materially influenced the implementation was validated by
the tests in `test/trust-verification.test.js`:

- evidence contract: schema validation, invariant enforcement, rendering
- file-diff: line/word diff, encoding detection, unified render
- file-integrity: baseline capture, verified write, guarded rollback
- outcome verification: fixed / not_fixed / unverified classification
- benchmark honesty: the demo and benchmark compute their own numbers
