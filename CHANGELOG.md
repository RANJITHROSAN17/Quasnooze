# Changelog

All notable changes to Quasnooze are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Versioned evidence contract** (`src/evidence-contract.js`). Every
  consequential action can be wrapped in a versioned structured receipt that
  separates execution status from verification result. Enforces invariants: a
  contradicted receipt carries a `failureReason`; a partial execution is never
  fully verified.
- **File-diff engine** (`src/file-diff.js`). Zero-dependency before/after diff:
  line-level LCS, word-level, unified render, encoding/BOM/line-ending
  detection. A different hash is never, by itself, proof of correctness.
- **File-integrity transactions** (`src/file-integrity.js`). Transactional file
  modification with baseline capture, atomic write, independent fresh read-back,
  outcome classification (correctly changed, already matched, changed
  incorrectly, partially changed, unable to verify, changed externally), and
  guarded rollback that refuses to clobber newer user work.
- **Outcome verification** (`src/outcome-verify.js`). For coding tasks:
  reproduces the failure, runs the relevant test, runs regressions/build, and
  refuses to label a bug "fixed" unless the acceptance condition is met.
  Model-free — the test runner is the system of record.
- **Expanded public benchmark** (`scripts/verify-benchmark.js`). 56-scenario
  fault-injection benchmark covering file, calc, task, reminder, memory,
  workflow, desktop, and evidence-quality families. Computes every metric from
  an actual run; exits nonzero on any wrong verdict or silent wrong-success.
  Supports `--json`, `--full`, `--report`.
- **Honest focused demo** (`scripts/verify-demo.js`). The 20-scenario demo now
  classifies each scenario by kind (fault / baseline / unsupported), counts the
  verdict distribution from the actual run, and measures latency — no hardcoded
  figures.
- **Trust & verification test suite** (`test/trust-verification.test.js`). 20
  tests covering the evidence contract, file-diff, file-integrity, outcome
  verification, and benchmark honesty.
- **CLI**: `quasnooze verify` now runs the expanded benchmark; `quasnooze
  verify-demo` runs the focused demo. Flags `--json`, `--full`, `--report`
  supported.
- **Package scripts**: `verify:bench`, `verify:bench:json`, `verify:bench:check`.
- **Documentation**: `docs/BENCHMARK-METHODOLOGY.md`,
  `docs/BENCHMARK-RESULTS.md`, `docs/VERIFICATION-ARCHITECTURE.md`,
  `docs/VERIFICATION-COVERAGE.md`, `docs/VERIFICATION-LIMITATIONS.md`,
  `docs/TRUST-CENTER.md`, `docs/ROLLBACK-AND-RECOVERY.md`, `docs/PRIVACY.md`,
  `docs/WINDOWS-RELEASE-TRUST.md`, `docs/REPRODUCIBILITY.md`,
  `docs/RESEARCH-REFERENCES.md`.
- **Issue template**: `.github/ISSUE_TEMPLATE/verification-failure.md` for
  reporting missed verification failures with reproducible counterexamples.

### Changed

- **Benchmark honesty.** The demo previously described all 20 cases as
  "injected faults" and printed a hardcoded `0.69 ms` p95. Both corrected:
  scenarios are classified by kind, the verdict distribution is computed from
  the run, and latency is measured. `docs/VERIFIED-EXECUTION.md`,
  `docs/RESULTS.md`, `README.md`, and `docs/CAPABILITIES.json` updated to match.
- **Site data** (`scripts/build-site-data.js`). Verification and fast-path
  latency numbers are now computed from actual runs (the benchmark and the
  latency evaluation) instead of hardcoded. The site cannot drift from the
  real numbers.

### Fixed

- The `quasnooze verify` CLI command pointed at the demo; it now points at the
  expanded benchmark, with the demo available as `quasnooze verify-demo`.

## [1.1.2] - 2027-01-02

### Added

- Published verification and trust layer described in `docs/VERIFIED-EXECUTION.md`.
