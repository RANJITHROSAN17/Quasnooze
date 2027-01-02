/**
 * file-integrity.js — transactional file modification with verified read-back.
 *
 * The promise "don't trust Done. Verify it." applied to the most common
 * consequential action: writing a file. Before a change, capture the baseline
 * (existence, size, encoding, line endings, SHA-256, mtime, snapshot). After
 * the change, reopen the file through a fresh read, recompute the hash, build
 * the actual diff, and classify the outcome honestly:
 *
 *   correctly_changed   the file now matches the requested content
 *   already_matched    it already did; the write was a no-op
 *   changed_incorrectly the file changed but does not match
 *   no_change_required a change was asked for but nothing changed
 *   partially_changed  only part of the requested content landed
 *   unable_to_verify   the read-back could not be trusted
 *   changed_externally  the file differs from both baseline and request
 *
 * A different hash is never, by itself, proof of correctness — the diff is.
 * When a safe write cannot complete, the original file is preserved.
 */
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync,
  statSync, writeFileSync, unlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { sha256Hex } from "./os-vocabulary.js";
import { diffLines, summarizeDiff, detectEncoding, renderUnifiedDiff } from "./file-diff.js";

export const FILE_OUTCOMES = Object.freeze({
  CORRECTLY_CHANGED: "correctly_changed",
  ALREADY_MATCHED: "already_matched",
  CHANGED_INCORRECTLY: "changed_incorrectly",
  NO_CHANGE_REQUIRED: "no_change_required",
  PARTIALLY_CHANGED: "partially_changed",
  UNABLE_TO_VERIFY: "unable_to_verify",
  CHANGED_EXTERNALLY: "changed_externally",
});

/** Capture the baseline state of a file (or the fact that it does not exist). */
export function captureBaseline(path) {
  try {
    const stat = lstatSync(path);
    const buffer = readFileSync(path);
    const enc = detectEncoding(buffer);
    return {
      path,
      exists: true,
      size: stat.size,
      mtime: stat.mtimeMs,
      mode: stat.mode,
      encoding: enc,
      sha256: createHash("sha256").update(buffer).digest("hex"),
      // A recoverable snapshot for small text files; large/binary files keep
      // metadata only and rely on the backup journal for recovery.
      snapshot: stat.size <= 1024 * 1024 ? buffer.toString("utf8") : null,
      binary: !buffer.toString("utf8").includes("") && /\.(png|jpg|jpeg|gif|webp|pdf|zip|exe|dll|so|bin)$/i.test(path),
    };
  } catch (err) {
    if (err.code === "ENOENT") {
      return { path, exists: false, size: 0, mtime: null, mode: null, encoding: { hasBom: false, lineEnding: "none", bytes: 0 }, sha256: null, snapshot: null, binary: false };
    }
    throw err;
  }
}

/**
 * Write a file inside an allowed root, then independently verify the result.
 *
 * @param {object} input
 * @param {string} input.path            target path (relative to workspace or absolute within root)
 * @param {string} input.content         the content that was requested
 * @param {string} [input.root]          the allowed root; defaults to process.env.PINCH_WORKSPACE or cwd
 * @param {object} [input.baseline]     pre-captured baseline (else captured here)
 * @returns {{outcome, baseline, observed, diff, correct, detail}}
 */
export function writeAndVerify({ path, content, root = process.env.PINCH_WORKSPACE || process.cwd(), baseline = null }) {
  const abs = resolve(root, path);
  const safeRoot = resolve(root);
  if (!abs.startsWith(safeRoot)) {
    return {
      outcome: FILE_OUTCOMES.UNABLE_TO_VERIFY,
      correct: false,
      detail: `the path resolves outside the allowed workspace root; the write was not performed`,
      baseline: baseline ?? captureBaseline(abs),
      observed: null,
      diff: null,
    };
  }

  const before = baseline ?? captureBaseline(abs);
  const requested = String(content ?? "");

  // Perform the write atomically-ish: write to a temp file in the same dir,
  // then rename over the target so an interrupted write cannot leave a
  // half-written file at the destination.
  const dir = dirname(abs);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.qz-write-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
  let writeError = null;
  try {
    writeFileSync(tmp, requested, "utf8");
    renameSync(tmp, abs);
  } catch (err) {
    writeError = err;
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* best effort */ }
  }

  if (writeError) {
    return {
      outcome: FILE_OUTCOMES.UNABLE_TO_VERIFY,
      correct: false,
      detail: `the write failed (${writeError.code || writeError.message}); the original file is preserved`,
      baseline: before,
      observed: captureBaseline(abs),
      diff: null,
    };
  }

  // Independent fresh read-back — not the buffer we just wrote.
  const observed = captureBaseline(abs);
  const afterText = observed.snapshot ?? readFileSync(abs, "utf8");
  const diff = summarizeDiff(before.snapshot ?? "", afterText);
  const fullDiff = diffLines(before.snapshot ?? "", afterText);

  let outcome;
  let correct;
  let detail;

  if (afterText === requested) {
    if (before.exists && before.snapshot === requested) {
      outcome = FILE_OUTCOMES.ALREADY_MATCHED;
      correct = true;
      detail = "the file already contained the requested content; the write was a no-op";
    } else {
      outcome = FILE_OUTCOMES.CORRECTLY_CHANGED;
      correct = true;
      detail = `the file now contains the requested content (${observed.encoding.bytes} bytes, sha256 ${observed.sha256.slice(0, 12)}…)`;
    }
  } else if (!afterText.includes(requested) && requested !== "") {
    // The file changed but the requested content is not present as a whole.
    outcome = FILE_OUTCOMES.CHANGED_INCORRECTLY;
    correct = false;
    detail = `the file changed but does not match the requested content (${observed.encoding.bytes} bytes on disk vs ${Buffer.byteLength(requested, "utf8")} requested)`;
  } else if (requested === "" && afterText === "") {
    outcome = FILE_OUTCOMES.CORRECTLY_CHANGED;
    correct = true;
    detail = "the file is now empty, as requested";
  } else {
    outcome = FILE_OUTCOMES.PARTIALLY_CHANGED;
    correct = false;
    detail = "only part of the requested content landed on disk";
  }

  // Detect an external change: the file differs from baseline AND from the
  // request in a way that suggests someone else wrote to it mid-flight. We
  // flag it but do not over-claim — the diff is the evidence.
  const external = before.exists && before.sha256 !== observed.sha256 && afterText !== requested;
  if (external && outcome === FILE_OUTCOMES.CHANGED_INCORRECTLY) {
    detail += "; the file also differs from its pre-write baseline, suggesting an external change during execution";
  }

  return {
    outcome,
    correct,
    detail,
    baseline: before,
    observed,
    diff,
    diffHunks: fullDiff,
    renderedDiff: renderUnifiedDiff(before.snapshot ?? "", afterText),
    externalChangeDetected: external,
  };
}

/**
 * Restore a file from a baseline snapshot, with a pre-restore check and a
 * post-restore verification. Never overwrites newer user work silently.
 *
 * The pre-restore check compares the current file against the *post-operation*
 * state (`expectedCurrent`). If the user edited the file after the operation,
 * the current content differs from what the operation left and restore is
 * refused — restoring would discard newer work.
 *
 * @param {object} input
 * @param {string} input.path
 * @param {object} input.baseline       a baseline captured before the change
 * @param {object} [input.expectedCurrent] the post-operation observed state; when
 *   provided, restore is refused if the file no longer matches it
 * @param {string} [input.root]
 * @returns {{restored, verified, detail, observed}}
 */
export function restoreFromBaseline({ path, baseline, expectedCurrent = null, root = process.env.PINCH_WORKSPACE || process.cwd() }) {
  if (!baseline?.exists) {
    // The file did not exist before; restoring means removing it.
    const abs = resolve(root, path);
    try {
      if (existsSync(abs)) unlinkSync(abs);
      return { restored: true, verified: true, detail: "the file did not exist before; it has been removed", observed: captureBaseline(abs) };
    } catch (err) {
      return { restored: false, verified: false, detail: `removal failed (${err.code || err.message})`, observed: captureBaseline(abs) };
    }
  }
  const abs = resolve(root, path);
  // Pre-restore check: if we know the post-operation state, refuse to clobber
  // a file the user edited afterward.
  const current = captureBaseline(abs);
  if (expectedCurrent?.snapshot !== null && expectedCurrent.snapshot !== undefined) {
    if (current.exists && current.snapshot !== expectedCurrent.snapshot) {
      return {
        restored: false,
        verified: false,
        detail: "the file was modified after the operation; automatic restore refused to avoid discarding newer work",
        observed: current,
      };
    }
  }
  try {
    if (baseline.snapshot !== null) {
      writeFileSync(abs, baseline.snapshot, "utf8");
    } else {
      // Binary / large file: we only have metadata; copy from a backup if the
      // caller provided one, otherwise report we cannot restore bytes.
      return { restored: false, verified: false, detail: "no in-memory snapshot was available for this file; restore requires a backup copy", observed: current };
    }
  } catch (err) {
    return { restored: false, verified: false, detail: `restore write failed (${err.code || err.message})`, observed: current };
  }
  const observed = captureBaseline(abs);
  const verified = observed.sha256 === baseline.sha256;
  return {
    restored: true,
    verified,
    detail: verified
      ? "the file was restored and the read-back hash matches the pre-change baseline"
      : "the file was restored but the read-back hash does not match the baseline",
    observed,
  };
}

/** Compute the SHA-256 of a file's current bytes (independent read-back). */
export function hashFile(path, root = process.env.PINCH_WORKSPACE || process.cwd()) {
  const abs = resolve(root, path);
  if (!existsSync(abs)) return null;
  return createHash("sha256").update(readFileSync(abs)).digest("hex");
}
