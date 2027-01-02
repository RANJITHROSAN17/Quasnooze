# Reproducibility

How to independently reproduce every public verification claim. If a claim
cannot be reproduced from these instructions, it is a bug — please open an
issue.

## Verification benchmark

The public fault-injection benchmark runs **without a model and without the
network**. The verifier is the system of record.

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

Both exit nonzero on any wrong verdict or silent wrong-success. The expected
result on a healthy checkout: **56/56 verdicts correct, 0 silent
wrong-successes, 0 false rejections.**

## Tests

```bash
# The trust & verification suite (evidence contract, file-diff, file-integrity,
# outcome verification, benchmark honesty)
node --test test/trust-verification.test.js

# The original fault-injection suite
node --test test/verify.test.js

# Full suite
npm test
```

## Site data

The website's benchmark numbers are computed from actual runs, not hardcoded:

```bash
node scripts/build-site-data.js            # writes site/data/site-data.json
node scripts/build-site-data.js --check    # fails if stale
```

`build-site-data.js` runs the verification benchmark and the fast-path latency
evaluation in-process and records the measured numbers plus the environment
(node, platform, commit, timestamp).

## Fast-path latency

```bash
node scripts/evaluate-fast-path-latency.js --json
```

This measures deterministic in-process fast-path latency. It explicitly does
**not** measure microphone capture, STT, TTS, or live LLM inference — those
are out of scope and tracked separately.

## CI gate

```bash
npm run verify:bench:check
```

This runs the benchmark with `--report --json`, writes
`results/verify-benchmark.json`, and fails if any verdict is wrong or any
silent wrong-success is detected. It prevents the published claims from drifting
away from their supporting evidence.

## Environment

Each benchmark run records its environment (node version, platform,
architecture, git commit, timestamp) so two runs can be compared without
guessing what changed. Latency figures vary per machine; always reproduce for
the current numbers rather than citing a number from this document.
