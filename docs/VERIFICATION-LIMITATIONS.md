# Verification Limitations

Quasnooze does not claim perfect reliability, zero possible failures, or
guaranteed security. This page states plainly what is verified, what is not,
and where the trust boundary sits. **If something was not verified, we say so.
If something failed, we show it. If something changed, we prove it.**

## What verification depends on

- **The read-back adapter.** A verifier trusts the system of record it reads
  back from. If the window-list adapter, clipboard reader, or file system
  reports stale or wrong data, the verdict reflects that. The verifier never
  fabricates a read-back; a read-back that throws is `unverified`.
- **The test runner (for outcome verification).** "The bug is fixed" is
  established by reproducing the failure and re-running it. If no test exists,
  or the wrong project/branch is tested, the outcome is `unverified` or
  `not_fixed` — never `fixed` on a file change alone.
- **The baseline snapshot.** File rollback restores from a snapshot captured
  before the change. Large or binary files keep metadata only; byte-level
  restore for those requires a backup copy.

## What is NOT verified

- **Real-model behavior in the benchmark.** The benchmark's "tool" under test is
  a simulated claim. The verifier is real, but no LLM produces the claims. This
  measures the verifier, not model accuracy.
- **Physical Windows desktop read-backs on real hardware.** Desktop scenarios
  use an injected window-list adapter. Validation against a live Windows host
  with real window/clipboard access is pending (see
  [WINDOWS-RELEASE-TRUST.md](WINDOWS-RELEASE-TRUST.md)).
- **Applications with no read-back.** `type_text` cannot read the receiving
  app's text back generically; it stays `unverified`. This is a known limit,
  not a bug.
- **Shell command effects.** A shell command's exit code is the tool's own
  report; no independent read-back is defined, so shell actions are
  `unverified`.
- **Irreversible operations.** Verification does not advertise rollback for
  operations that are genuinely irreversible.

## Honest failure modes

The verifier is designed to fail closed, but these remain possible:

- A read-back adapter that returns wrong data could yield a wrong verdict.
- A scenario not in the benchmark catalogue is not covered by the published
  detection rate.
- A test suite that is itself wrong could pass a broken fix.
- Concurrent external edits during a write can produce a `changed_externally`
  outcome, which is flagged but not prevented.

## What we do about discovered failures

If you find a situation where Quasnooze reports success incorrectly, please
open an issue using the [verification failure template](../.github/ISSUE_TEMPLATE/verification-failure.md).
Reproducible counterexamples are the most valuable contributions to this
project. We do not hide negative results; a benchmark that regresses exits
nonzero and the published numbers change.

## Staged maturity

Quasnooze remains an **engineering preview**. The verification layer is real and
tested, but production-readiness claims require the native Windows validation
and the end-to-end demonstration to be completed and recorded — not storyboarded.
