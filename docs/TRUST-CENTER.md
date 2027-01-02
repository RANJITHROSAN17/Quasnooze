# Trust Center

The Trust Center is the single place a user can inspect what Quasnooze
actually did, what changed, and what evidence backs it. Everything here is
local, model-free, and inspectable.

## What a user can see

For every action, the Trust Center exposes:

- **What was requested** — the intent and acceptance criteria.
- **What Quasnooze attempted** — the action type and target.
- **What changed** — the observed state (content, hash, record, state).
- **What evidence was collected** — the independent read-back and its source.
- **What was independently confirmed** — the verdict (verified / contradicted
  / unverified).
- **What remains uncertain** — warnings, unverified reasons, limitations.
- **Can the operation be reversed** — rollback availability.

## Verdict indicators

The Trust Center never communicates status through color alone. Each verdict
carries a text label and an icon:

- **✓ VERIFIED** — an independent read-back agrees with the claim.
- **✗ CHANGE NOT VERIFIED** — the tool reported success, but the world
  disagrees. No successful modification was confirmed.
- **? UNVERIFIED** — no trustworthy read-back was available.

A contradicted or unverified result is never hidden behind a green success
indicator.

## Evidence views

- **Recent actions** — a list of actions with their verdicts.
- **Verified / Contradicted / Unverified outcomes** — filterable by verdict.
- **Partial workflows** — multi-step operations where only some steps landed.
- **Pending approvals** — actions awaiting authorization.
- **Available backups** — restorable pre-change snapshots.
- **Restorable changes** — changes with a rollback path.
- **Privacy settings** — retention and export controls.
- **Local evidence history** — the on-disk record of actions and receipts.
- **Benchmark results** — the public fault-injection numbers (see
  [BENCHMARK-RESULTS.md](BENCHMARK-RESULTS.md)).
- **Verification coverage** — what is verified and how (see
  [VERIFICATION-COVERAGE.md](VERIFICATION-COVERAGE.md)).
- **Known limitations** — the honest boundary (see
  [VERIFICATION-LIMITATIONS.md](VERIFICATION-LIMITATIONS.md)).

## Export

Evidence can be exported locally as **JSON**, **Markdown**, or **accessible
HTML**. Export is privacy-preserving by default: raw file content and clipboard
content are not included in exports unless the user explicitly opts in. See
[PRIVACY.md](PRIVACY.md) for retention and deletion controls.

## The receipt

Each action is wrapped in a versioned evidence receipt
(`src/evidence-contract.js`). The receipt separates **execution status** (did
the tool attempt to run?) from **verification result** (what did the world
show?). A successful execution can still be contradicted or unverified; a
partial workflow never reads as fully verified. The model may describe a
receipt but never writes the deterministic verification fields.
