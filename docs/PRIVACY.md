# Privacy

Verification must not become a source of personal data leaks. This page states
what Quasnooze collects, what it never collects, and the controls the user has.

## Local-first by default

- **Local evidence storage.** Verification evidence (hashes, diffs, receipts,
  verdicts) is stored locally. It is not uploaded anywhere by default.
- **No automatic evidence upload.** There is no code path that ships evidence
  to a remote service without an explicit, user-initiated export.
- **Verification is independent of the AI provider.** File comparison, hashing,
  diff generation, backup, rollback, deterministic verification, benchmark
  execution, evidence inspection, and local evidence search all work without an
  LLM.

## Data minimization

- **Sensitive-content redaction.** Action previews and logs redact secrets and
  control-text before anything is displayed or stored. Clipboard content is
  verified by **bytes and hash only** — the actual clipboard text never enters
  the trace or evidence.
- **No hidden screen recording.** Screen recording is explicit and user-initiated
  only.
- **No unrestricted clipboard collection.** The clipboard is read only when a
  `write_clipboard` action needs a read-back, and only its hash/bytes are kept.
- **No automatic agent escalation.** Computer Control mode does not auto-escalate
  privileges.

## Retention and deletion

- **Configurable retention.** The user controls how long evidence and backups
  are kept.
- **Deletion controls.** Evidence and backups can be deleted locally.
- **Protected backup storage.** Backups are stored in the local data directory;
  they are not shipped to a remote service.

## Export controls

Evidence can be exported as JSON, Markdown, or accessible HTML. Export is
privacy-preserving by default: raw file content and clipboard content are
excluded unless the user explicitly opts in.

## What we never collect

- Credentials, API keys, or tokens (they are redacted, never logged).
- Conversation content as a hidden telemetry stream.
- Screen recordings without explicit, user-initiated consent.
- Automatic collection of personal information beyond what a verification
  read-back requires.

## Verification without a model

The following work with no LLM and no network, so privacy does not depend on a
provider being configured:

- file comparison and hashing
- diff generation
- backup creation
- supported rollback
- deterministic verification
- benchmark execution
- evidence inspection and local search
