# Durable local state

Setup and runtime share `src/state-paths.js`. Package assets remain read-only;
configuration and personal data are not tied to a package version or npx cache.

| Install / OS | Default state home |
| --- | --- |
| Git checkout (including worktree `.git` file) | Checkout root, for compatibility |
| Linux packaged install | `$XDG_STATE_HOME/quasnooze`, or `~/.local/state/quasnooze` |
| macOS packaged install | `~/Library/Application Support/quasnooze` |
| Windows packaged install | `%LOCALAPPDATA%\quasnooze`, or `~/AppData/Local/quasnooze` |

The state home contains `.env` and `data/`. Relative XDG/LOCALAPPDATA values are
ignored. Set **process-environment** `QUASNOOZE_STATE_HOME` (legacy
`PINCH_STATE_HOME`) to an absolute path to override the state home, including in
a checkout. Do not put that selector inside `.env`: its location must be known
before loading configuration. Preserve this environment setting in launchers.
Explicit `QUASNOOZE_DATA` / `PINCH_DATA` and profile paths still work, including
existing relative paths (relative to the launcher's working directory). New-brand
aliases take precedence within each layer; process environment wins over files.
There is no new cloud fallback, updater, publication, or approval bypass.

Task 012 (#85) readiness state and latency baselines already use `config.dataDir`;
these inherit the same durable location. No independent baseline store is added.

## Migrating an existing package installation

1. Stop **all** Quasnooze processes, including desktop, supervisors and services.
   Keep them stopped until copying and verification finish. This is an offline
   copy, not a concurrent database snapshot.
2. In the **old installation that still holds the state**, run
   `quasnooze migrate-state`. This prints a preview of locations and top-level
   entries, never file contents or credentials. No state is copied by preview.
3. Inspect that preview. Run `quasnooze migrate-state --apply` from an interactive
   terminal and type `COPY` to confirm that processes are stopped and authorize
   the copy. There is deliberately no noninteractive yes flag.
4. Verify the new location before restarting. A checkout continues using its
   original state unless you explicitly set `QUASNOOZE_STATE_HOME` to the copied
   location. Packaged installs use the platform location automatically.

The destination must not already exist: migration never merges or replaces even
identical files. Source and destination must not overlap. Symlinks and special
files are refused. Originals are **always retained**, including on failures;
ordinary copy failures remove the new destination. If an ACL prevents cleanup,
the error asks for owner intervention and an incomplete marker prevents startup.
Do not simply delete the marker: inspect/remove the failed destination and retry
from the untouched originals. Parent directories created for a destination may
remain empty after a failed attempt. External explicit data/profile locations are
not relocated; their configuration values remain unchanged. Keep old npx cache
state until migration is verified; a cache already removed cannot be recovered.

New directories request mode 0700 and migration/config/profile files request
0600 on POSIX. Existing permissions are not silently changed. On Windows, POSIX
modes do **not** prove ACL isolation: use an owner-controlled profile directory and
inspect inherited ACLs. Network/removable filesystems may lack equivalent
permission or atomicity guarantees. Permission errors fail locally, never trigger
cloud storage or elevation. Native Windows ACL and hardware checks still require
consented manual validation; path simulation is not such validation.

## Uninstall versus deletion

Three things, plainly:

1. **Removing the app is not deleting your data.** Uninstalling the npm
   package (`npm uninstall -g quasnooze`), clearing npx caches, or deleting
   a checkout leaves the personal state directory untouched. Nothing in the
   removal path deletes conversations, memory, tasks, schedules, skills or
   approval grants.
2. **Updates and reinstalls keep your state.** Reinstallation and restarts
   resolve the same user location by the rules above. State survives both.
   Run a backup first if you want a portable copy: `quasnooze export` for a
   readable export, `writeBackup` (src/backup.js) for a full restore-capable
   archive — it round-trips memory, tasks, reminders, schedules, personas,
   sessions and skills through a wipe and back.
3. **Deleting your data is deleting your data.** Intentional personal-data
   deletion is separate and manual: stop every process, identify the resolved
   state home and any explicit external data/profile directories, back up what
   you wish to keep (`writeBackup` restores later; restored reminders and
   schedules arrive disabled and skills arrive unapproved, by design), then
   remove only the locations you intend to purge. For a checkout install that
   is simply `rm -rf data` — a valid, complete uninstall of the data. Also
   consider migration originals, `.env.backup-*`, exports and backups. There
   is no automatic destructive purge command, and there never will be one
   that runs without your hand on it. Checkout deletion still deletes
   checkout-local state; migrate or back it up first.

## Caps are archives, not deletions

Two stores grow without a natural end, so they carry a cap. A cap bounds the
full-file rewrite on every save and the size of the payload a model is ever
handed — neither is a reason to delete someone's work, so a record that falls
off the end is written to `data/archive/<store>.jsonl` **first**, and the save
fails rather than shrink the store if that append cannot land (issue #319).

| Store | Cap | Keeps | Why |
| --- | ---: | --- | --- |
| `tasks.json` | 100 | newest | the live queue; finished work belongs in the archive |
| `reminders.json` | 500 | newest | past-due reminders would otherwise accumulate forever |

Check the whole picture — record counts, caps, bytes, oldest/newest, and what is
already archived — without touching a store:

```bash
quasnooze storage            # human-readable census
quasnooze storage --json     # same data, for a script
```

Archived records are still yours: each line in `data/archive/*.jsonl` is
`{archivedAt, record}`, and `quasnooze export` includes the live stores. Nothing
in this path deletes a file.

**A store that cannot be parsed is never treated as empty.** The reader copies
the unreadable bytes to `<store>.json.corrupt-<timestamp>` (owner-only, beside
the original), leaves the original exactly where it is, and reports the problem
through `quasnooze storage` and the panel. Stores with their own strict
contract — memory and personas — keep refusing to save over an unreadable file;
copying rather than renaming is what keeps that promise intact.

## Three writers, one store

The terminal (`quasnooze remember …`), the panel (`npm start`) and the Windows
host (`npm run desktop`) all read and write the same JSON in the same data
directory. Atomic writes made each file safe to *read* after a crash; they never
made the read-modify-write sequence safe, and nothing used to take a lock. Two
processes that both read before either wrote would each write their own version,
and the later rename won — the first process's record was gone, with no error
and no trace (issue #320).

Two mechanisms now stand in the way, and they answer different questions:

| Mechanism | What it stops | Where it lives |
| --- | --- | --- |
| **A writer lock** | two processes read-modify-writing the same store at once | `data/.writer.lock`, created with a hard link so it is never seen half-written |
| **Compare-and-set on write** | applying a write built on a stale read — a panel tab with an old cache, an editor saving the file, any writer that forgets the lock | a content hash checked before the rename; a mismatch is refused and the read-modify-write is retried, up to six times |

**A killed process cannot wedge the store.** The lock records `{pid, startedAt,
bootEpoch, token}`. If the holder's pid is gone — or the lock predates this boot
— the next writer reclaims it, moves it aside as `.writer.lock.stale-<timestamp>`
and says so in `quasnooze storage`. A lock that is still fresh but unreadable is
waited on for two seconds before being treated as a corpse, because that is
usually a writer that has created the file and not finished filling it in.

**Contention is reported, never resolved by overwriting.** If a live writer
keeps the lock past the timeout (5 s by default, `QUASNOOZE_LOCK_TIMEOUT_MS`),
the second writer fails with an error naming the holding pid and the way out,
and writes nothing. `quasnooze doctor` shows the lock as a state — "pid 4312 is
writing (tasks) — a second writer waits, it does not overwrite" — and warns when
the lock is left over from a process that no longer exists.

What this costs: **about 0.4 ms per write** (measured p50 0.97 → 1.35 ms, p95
1.75 → 2.04 ms on an SSD for a 100-record task store). That is the price of the
lock and the hash, and it is paid on writes only — reads are untouched.
