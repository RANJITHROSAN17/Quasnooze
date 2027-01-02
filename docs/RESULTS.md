# Results — every number in the README, reproduced

> **Rule of this page (borrowed from the best READMEs in the field):** no number
> appears without its sample size, its method, its reproduce command, and a
> statement of what it does *not* prove. If a number here ever goes stale, a
> test fails — the speech and retrieval baselines are compared byte-for-byte
> against their runners.

Measured 5 November 2026; re-verified 1 January 2027 (full suite and every evaluator re-run). The current headline test-suite count is **2080 tests: 2077 passed, 3 skipped, 0 failed** (the 3 skips are Windows-only tests gated by `skip: process.platform !== "win32"` — they run on the Windows CI job)
(`node --test`, ~133 s; `node --test --test-concurrency=4`, ~44 s; 206 test files; the project requires Node ≥ 22 — see `package.json`).
Earlier measurements are retained below as historical evidence, not current totals.

## 1. Headline results

| # | Claim | Result | n | Reproduce | Full report |
|---|---|---|---|---|---|
| 1 | Deterministic fast path matches labelled intents | **31/31 (100%)** | 59 utterances | `node scripts/fast-path-eval.js` | [FAST-PATH-EVAL.md](FAST-PATH-EVAL.md) |
| 2 | Neighbouring phrasings wrongly acted on | **0/28** | 28 negatives | `node scripts/fast-path-eval.js` | [FAST-PATH-EVAL.md](FAST-PATH-EVAL.md) |
| 3 | Fast turn end-to-end latency | **p50 4.3 ms, p95 7.9 ms** | 50 turns | `node --test test/fast-path.test.js` | [FAST-PATH-EVAL.md](FAST-PATH-EVAL.md) |
| 4 | Conversation bench, deterministically gated | **60/60 (100%)** | 60 turns (16 live-loop, 44 recorded) | `node scripts/evaluate-conversation.js` | [CONVERSATION-BENCH.md](CONVERSATION-BENCH.md) |
| 5 | Verified execution, fault injection (focused demo) | **20/20 correct verdicts, 0 silent wrong-successes** (8 verified, 11 contradicted, 1 unverified) | 20 scenarios | `node scripts/verify-demo.js` | [VERIFIED-EXECUTION.md](VERIFIED-EXECUTION.md) |
| 6 | Read-back cost (measured per run) | **p50/p95 measured at runtime** (contract allowed 50 ms p95) | 56 scenarios | `node scripts/verify-benchmark.js --json` | [BENCHMARK-RESULTS.md](BENCHMARK-RESULTS.md) |
| 7 | Retrieval Recall@1 / Recall@5, MRR@5; no-answer | **0.93 / 1.00, 1.00; 3/3 empty, 0 false positives** (coverage gate) | 7 answerable + 3 no-answer queries | `node scripts/evaluate-retrieval.js` | [RETRIEVAL-BASELINE-V1.md](RETRIEVAL-BASELINE-V1.md) |
| 8 | Speech command accuracy (synthetic text hypotheses) | **81.25% overall, 9.7% WER** (digit-group joining: numbers-names 60% → 70%; edge-filler stripping: noisy 66.7% → 75%) | 48 utterances | `node scripts/evaluate-speech.js` (`npm run speech`) | [SPEECH-BASELINE-V1.md](SPEECH-BASELINE-V1.md) |
| 9 | Physical-microphone acceptance (Windows host) | **withheld — not yet run on hardware** | 0 spoken trials | `node scripts/evaluate-voice-hardware.js` (`npm run speech:hardware`) | [VOICE-HARDWARE-V1.md](VOICE-HARDWARE-V1.md) |
| 10 | Full regression suite | **2156/2164 passed (8 skipped)** | 211 test files | `node --test --test-concurrency=4` | §4 below |
| 11 | Parallel tool calls, independent read-only | **3/3 batched, 1 batch(es)** | 3 read-only calls | `node scripts/evaluate-bench-features.js` | §5 below |
| 12 | Token telemetry, provider-reported usage | **2/2 fields captured** | 2 usage fields | `node scripts/evaluate-bench-features.js` | §5 below |
| 13 | Retry with backoff, transient failures recovered | **3/3 scenarios recovered** | 3 retry scenarios | `node scripts/evaluate-bench-features.js` | §5 below |
| 14 | Model defaults, current catalogue | **5/5 defaults current** | 5 shipped defaults | `node scripts/evaluate-bench-features.js` | §5 below |

## 2. Speech, by condition — including where it is worst

| Condition | Utterances | WER | Command accuracy |
|---|---:|---:|---:|
| clean | 14 | 0.0% | 100.0% |
| accented | 12 | 13.9% | 75.0% |
| noisy | 12 | 15.2% | 75.0% |
| numbers-and-names | 10 | 10.1% | **70.0% ← weakest** (was 60.0% before digit-group joining) |

A substituted digit is one word of WER and a completely different reminder —
which is why WER and command accuracy are reported separately and never
averaged. **Not measured:** any physical microphone, acoustic model, or real
recording. These are hand-authored text hypotheses scored by the shipped
router. Anyone quoting "77.1%" without that sentence is misquoting this repo.

The physical-microphone half has its own generated report:
**[VOICE-HARDWARE-V1.md](VOICE-HARDWARE-V1.md)** — the same 48 utterances
spoken aloud in a quiet room and in kitchen noise, wake-word false accepts
over an hour of ambient audio, mute/release behaviour, and a screen-reader +
reduced-motion pass. It currently reads **not run**: every condition reports
`not run`, no percentage is published, and a condition spoken fewer than 8
times will report `withheld` instead of a number. Those hardware numbers are
quoted next to the synthetic ones above, never instead of them.

## 3. Where Quasnooze loses today (kept on purpose)

- **Numbers-and-names speech routing: 70%** (above). The remaining misses are
  acoustically wrong digits in the transcript (*15*→*50*, *30*→*13*, *4417*→*4471*):
  unrecoverable by any router, tracked for confirmation read-back instead.
- ~~**Retrieval no-answer:** 1 of 3 false positives~~ — **fixed**: the ≥50%
  query-term coverage gate returns 3/3 empty with Recall@5 unchanged.
- **Voice latency & turn-taking:** ~1.5 s+ to first sound and silence-only
  endpointing, vs ~200 ms full-duplex research systems — scored honestly in
  [COMPETITIVE-FRONTIER.md](COMPETITIVE-FRONTIER.md).
- **Physical Windows microphone / wake-word / accessibility acceptance:**
  not yet tested on hardware. The capture harness and generated report now
  exist (`npm run desktop:voice-hardware` on Windows →
  [VOICE-HARDWARE-V1.md](VOICE-HARDWARE-V1.md)) and read **not run** — every
  number withheld — until a real machine records a run. The README must never
  imply otherwise.
- **Model intelligence:** the conversation bench's live tier uses an
  in-process mock brain. It measures the pipeline, not any model's IQ.

## 4. Reproduce everything (offline, no keys, no model download)

```bash
git clone https://github.com/Quasynvo/Quasnooze.git && cd Quasnooze
node --test --test-concurrency=4        # 1844 tests
node scripts/fast-path-eval.js          # rows 1–2
node scripts/evaluate-conversation.js   # row 4 (runs in well under a minute)
node scripts/evaluate-retrieval.js      # row 7
npm run speech                          # row 8 + §2
npm run speech:hardware                 # row 9 — reports "not run" until a Windows capture exists
node scripts/audit.js                   # local audit
npm run health                          # environment + baseline freshness
```

## 5. Method notes

- Every corpus is versioned, synthetic, and shipped in `test-fixtures/`
  (speech corpus CC0-1.0). No private data, no user conversations, no network.
- Conditions under a minimum sample size report **"withheld"** rather than a
  percentage (`MIN_CONDITION_SAMPLES = 8` in the speech runner).
- The committed speech/retrieval baselines are the runners' own output; a
  test compares them byte-for-byte, so a stale number fails the build
  instead of sitting there looking measured.
- Latency figures are single-machine, no-model-installed harness numbers.
  They bound the deterministic path; they say nothing about model latency
  on your hardware.

## 6. Two-hour Windows endurance evidence (commit `6adc96b`)

Closed investigation from GitHub Actions run **`51976233133`** (artifact **`17927898419`**, tested commit **`6adc96b`** — predating Phases 12–13):

- **Duration & throughput:** `7,200.435` s actual (2 h target), **`11,698`** completed cycles, **`0`** unexpected errors, single backend PID, **`9/9`** acceptance checks passed.
- **Workload coverage:** `2,340` Chromium page visits, `3,900` reminder operations, `1,950` document indexing cycles, `1,950` organizer previews, `1,463` verified approval rejections.
- **Latency:** overall median `50.22 ms`, overall P95 `321.24 ms`, browser navigation P95 `165.17 ms`.
- **Steady-state memory trends (`119` snapshots; `102` after 15% warm-up exclusion):**
  - Backend RSS: OLS `+0.031 MB/min`, Theil–Sen `+0.031 MB/min`, `R² = 0.018` (`77.35 → 77.92 → 79.69 MB`).
  - JS heap: OLS `+0.031 MB/min`, Theil–Sen `+0.034 MB/min`, `R² = 0.014` (`29.71 → 30.26 → 31.85 MB`).
  - External memory: OLS `−0.001 MB/min`; temporary storage stabilized at `1.38 MB`; avg active handles `11.03 → 10.88 → 11.59`.
- **Scope limits:** These measurements establish a baseline for commit `6adc96b` only. They do **not** validate live Ollama (`qwen3:4b`), native Windows companion memory, physical microphone input, or later Phases 12–13 changes.

