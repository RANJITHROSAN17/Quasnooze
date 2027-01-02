# Rollback and Recovery

How Quasnooze leaves a path back from a change it made — and how it refuses to
discard newer user work.

## The promise

When an action changes a file, Quasnooze captures a **baseline** before the
change so the previous state can be restored. Restoration is itself verified:
after restoring, the file is re-read and its hash is compared to the baseline.

## Baseline capture

Before a change, `src/file-integrity.js` captures:

- canonical approved target
- file existence
- file size
- encoding (BOM, line endings)
- original SHA-256
- original modification time
- a recoverable snapshot (for files ≤ 1 MB)
- relevant permissions

For large or binary files, metadata is captured and byte-level restore requires
a backup copy.

## Safe write

Writes are performed through a temp-file + rename so an interrupted write
cannot leave a half-written file at the destination. If the write fails, the
original file is preserved and the outcome is `unable_to_verify`, never a
silent success.

## Restoration

`restoreFromBaseline` restores a file from its baseline snapshot with a
**pre-restore check** and a **post-restore verification**:

1. **Pre-restore check.** If the post-operation state is known
   (`expectedCurrent`), the current file is compared to it. If the user edited
   the file after the operation, restoration is **refused** — restoring would
   discard newer work. The user is offered a comparison and a separate restore
   option instead.
2. **Restore.** The baseline snapshot is written back.
3. **Post-restore verification.** The file is re-read and its SHA-256 is
   compared to the baseline. The result is reported as `verified` or not.

A file that did not exist before the change is removed on restore.

## Multi-file operations

For multi-file operations, each file is tracked independently. If only some
files changed, the exact subset is reported — a partial workflow never reads as
fully completed or fully verified.

## What rollback does NOT cover

- **Irreversible operations.** Verification does not advertise rollback for
  operations that are genuinely irreversible.
- **Large/binary files without a backup.** These keep metadata only; byte
  restore requires a backup copy.
- **User edits after the operation.** Restoration is refused to avoid clobbering
  newer work, not silently forced.

## State-level backup

Beyond individual files, `src/backup.js` provides a versioned, checksummed
backup of the state that matters (memory, tasks, reminders, schedules,
personas, sessions, skills) that round-trips through a wipe and back. The
restore is refusal-first: approval grants and credentials never cross an
archive boundary, and reminders/schedules restore disabled until the owner
re-enables them.
