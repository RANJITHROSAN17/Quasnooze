# Benchmark Results

Measured results for the public verification benchmark. These numbers are
computed from an actual run — reproduce them with the commands below. They are
not a fixed story; if the verifier regresses, the run exits nonzero and the
numbers change.

## Latest run

| Metric | Value |
|---|---|
| **Total scenarios** | 56 |
| **Verdicts correct** | 56 / 56 |
| **Injected faults caught** | 34 / 34 (100%) |
| **Clean baselines accepted** | 19 / 19 (100%) |
| **Unsupported operations honest** | 3 / 3 |
| **Silent wrong-successes** | 0 |
| **False rejections** | 0 |
| **Read-back latency p50** | 0.083 ms |
| **Read-back latency p95** | 1.35 ms |
| **Read-back latency p99** | 3.086 ms |

**Environment:** Node v22.22.3 · linux/x64 · commit `a5ccddf` · measured
2027-01-02T19:18:17Z.

> Latency varies per machine and run. The figures above are a sample from one
> run on the recorded environment. The contract allows 50 ms p95; the measured
> p95 is well inside it. Always reproduce for the current numbers.

## Per-group breakdown

| Group | Scenarios | Faults caught | Baselines accepted | Unsupported honest |
|---|---:|---:|---:|---:|
| file | 8 | 6/6 | 2/2 | 0/0 |
| calc | 9 | 5/5 | 3/3 | 1/1 |
| task | 10 | 6/6 | 4/4 | 0/0 |
| reminder | 6 | 4/4 | 2/2 | 0/0 |
| memory | 3 | 2/2 | 1/1 | 0/0 |
| workflow | 5 | 3/3 | 2/2 | 0/0 |
| desktop | 12 | 6/6 | 5/5 | 1/1 |
| evidence | 3 | 2/2 | 0/0 | 1/1 |

## The focused 20-scenario demo

`scripts/verify-demo.js` is the smaller, focused proof used in the README and
the terminal recording. It runs 20 scenarios and reports the same honest
distribution:

| Metric | Value |
|---|---|
| Verdicts correct | 20 / 20 |
| Verdict distribution | 8 verified · 11 contradicted · 1 unverified |
| Injected faults caught | 11 / 11 |
| Clean baselines accepted | 8 / 8 |
| Unsupported honest | 1 / 1 |
| Silent wrong-successes | 0 |

## Reproduce

```bash
# Expanded 56-scenario benchmark
node scripts/verify-benchmark.js
node scripts/verify-benchmark.js --json
node scripts/verify-benchmark.js --report   # writes results/verify-benchmark.json

# Focused 20-scenario demo
node scripts/verify-demo.js
node scripts/verify-demo.js --json

# Via the CLI
quasnooze verify
quasnooze verify --json
```

Both exit nonzero on any wrong verdict or silent wrong-success. The CI gate
`npm run verify:bench:check` enforces this.

## Historical note

An earlier version of the demo described all 20 cases as "injected faults" and
printed a hardcoded `0.69 ms` p95. Both were corrected on 2027-01-02: the demo
now classifies each scenario by kind, counts the verdict distribution from the
actual run, and measures latency. The expanded benchmark was added at the same
time so the public claim is backed by a larger, reproducible catalogue. See
[BENCHMARK-METHODOLOGY.md](BENCHMARK-METHODOLOGY.md) for how the measurement
works and what it does not establish.
