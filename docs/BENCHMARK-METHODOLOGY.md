# Benchmark Methodology

How Quasnooze measures its verification claims — and, just as importantly, how
it avoids measuring them dishonestly.

## The principle

**A product built around preventing false success must apply the same standard
to its own benchmarks.** Every number published here is computed from an actual
run. Nothing is hardcoded, and an unsuccessful run exits nonzero.

## What is measured

The verification benchmark (`scripts/verify-benchmark.js`) feeds the verifier
a catalogue of scenarios whose *tool return value is a deliberate claim about
the world*, then inspects the world independently and records the verdict.

Each scenario has:

- **group** — the family it belongs to (file, calc, task, reminder, memory,
  workflow, desktop, evidence)
- **kind** — `fault` (a deliberately injected failure the verifier must catch),
  `baseline` (a clean, correct operation the verifier must accept), or
  `unsupported` (an operation with no trustworthy read-back, which must come
  back `unverified`)
- **expect** — the verdict a correct verifier MUST produce

The verifier never sees the expectation. It reads the world and decides.

## What is reported

The summary separates the things that must not be conflated:

| Metric | Meaning |
|---|---|
| **Total scenarios** | every scenario in the catalogue |
| **Verdicts correct** | scenarios whose actual verdict matched expectation |
| **Injected faults** | `fault`-kind scenarios; the detection rate uses *only these* in the denominator |
| **Clean baselines** | `baseline`-kind scenarios; reported separately from faults |
| **Unsupported honest** | `unsupported`-kind scenarios that correctly came back `unverified` |
| **Silent wrong-successes** | a `fault` scenario whose verdict came back `verified` — the single number the product exists to keep at zero |
| **False rejections** | a `baseline` scenario whose verdict came back `contradicted` |

Latency (p50 / p95 / p99) is measured from `process.hrtime` around each
verifier call. It is never a fixed string.

## What the benchmark does NOT establish

- It does not prove the verifier is correct in general — only that it classifies
  the catalogue's scenarios as expected. A scenario not in the catalogue is not
  covered by this measurement.
- It does not measure real-model behavior. The "tool" under test is a simulated
  claim; the verifier is real, but no LLM is involved.
- It does not measure Windows desktop read-backs on real hardware. Desktop
  scenarios use an injected window-list adapter; physical validation is a
  separate, pending item (see `WINDOWS-RELEASE-TRUST.md`).
- A 100% verdict rate on this catalogue is not "perfect reliability". It is
  evidence about this catalogue, on this machine, at this commit.

## Reproducing

```bash
node scripts/verify-benchmark.js          # human table + summary
node scripts/verify-benchmark.js --json  # machine-readable
node scripts/verify-benchmark.js --report # writes results/verify-benchmark.json
node scripts/verify-demo.js              # the focused 20-scenario demo
```

Both scripts exit nonzero if any verdict is wrong or any silent wrong-success
is detected. The CI gate (`verify:bench:check`) runs the benchmark and fails the
build on a nonzero exit, so the published claims cannot drift from the
supporting evidence.

## Environment

Each run records: node version, platform, architecture, git commit, and
timestamp. These travel with the results so two runs can be compared without
guessing what changed.
