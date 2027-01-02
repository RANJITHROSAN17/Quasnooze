# Verification Coverage

What is independently verified, how, and what evidence backs it. This is the
capability matrix for the trust layer — every row is a claim a user can check.

## Actions with independent read-backs

| Action | Verification method | Evidence source | Read-back available | Rollback available |
|---|---|---|---|---|
| `write_file` | Fresh file read + byte comparison | File on disk | Yes (content, hash) | Yes (baseline snapshot) |
| `calculator` | Independent recomputation | Arithmetic engine | Yes (recomputed value) | N/A (no state change) |
| `add_task` | Task-list read-back by id/title | `tasks.json` | Yes | Yes (cancel/undo) |
| `reopen_task` | Task-list read-back (done state) | `tasks.json` | Yes | Yes |
| `cancel_task` | Task-list read-back (cancelled state) | `tasks.json` | Yes | Yes |
| `update_task` | Task-list read-back (title, dueAt) | `tasks.json` | Yes | Yes |
| `remind` | Pending-reminder read-back (text, time, target) | `reminders` | Yes | Yes (delete) |
| `reschedule_reminder` | Pending-reminder read-back (time) | `reminders` | Yes | Yes |
| `remember` | Memory read-back (fact text) | `memory` | Yes | Yes |
| `workflow_create` | Workflow-state read-back (id, trigger) | `workflows.json` | Yes | Yes (delete) |
| `workflow_control` | Workflow-state read-back (enabled, version, trigger) | `workflows.json` | Yes | Yes |
| `focus_window` | Window-list read-back (focused state) | Companion window list | Yes (adapter) | N/A |
| `minimise_window` | Window-list read-back (minimized state) | Companion window list | Yes (adapter) | Yes |
| `restore_window` | Window-list read-back (minimized state) | Companion window list | Yes (adapter) | Yes |
| `close_window` | Window-list read-back (presence) | Companion window list | Yes (adapter) | N/A |
| `launch_app` | Window-list read-back (presence, with retry) | Companion window list | Yes (adapter) | N/A |
| `write_clipboard` | Clipboard read-back (bytes + hash) | System clipboard | Yes (hash only; content never enters trace) | N/A |

## Actions honestly `unverified`

These have no trustworthy independent read-back, so they are labelled
`unverified` rather than optimistically green:

| Action | Why unverified |
|---|---|
| `type_text` | The receiving app's text cannot be read back generically; delivery is confirmed by the native host but not the destination content. |
| `shell` | A command's exit code is the tool's own report, not the world's; no independent read-back is defined. |
| Any tool without a registered verifier | No read-back exists; the honest record is `unverified`. |

## Outcome verification (coding tasks)

For "fix this bug" requests, the verifier goes beyond the file change:

1. Reproduce the original failure (when a reproduction command is supplied).
2. Run the relevant test.
3. Run regression tests.
4. Run the build.
5. Inspect unexpected changes.
6. Present the resulting evidence.

A change is labelled **fixed** only when the original failure was reproduced
and the same scenario now passes, the relevant test passes, and no regression
or build failure occurs. A file that changed with a failing test cannot
establish the fix.

## What verification does NOT do

- It does not prevent an action; it labels the outcome afterward.
- It does not stop a plan; it records each step's verdict.
- It does not make unsupported operations supported — they stay `unverified`.
- It does not upload evidence anywhere by default (see [PRIVACY.md](PRIVACY.md)).

## Test coverage

- `test/verify.test.js` — the original 12-case fault-injection suite.
- `test/trust-verification.test.js` — evidence contract, file-diff,
  file-integrity, outcome verification, and benchmark honesty (20 cases).
- `scripts/verify-benchmark.js` — the 56-scenario public benchmark.
- `scripts/verify-demo.js` — the focused 20-scenario demo.
