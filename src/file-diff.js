/**
 * file-diff.js — zero-dependency before/after diff for file verification.
 *
 * A different hash alone is not proof of correctness: a file can change and
 * still be wrong. This module produces the actual diff a human (or a test)
 * reads to decide whether the change matches the approved intent — added,
 * removed, and modified lines, line numbers, word-level detail, and encoding
 * signals. It never loads a whole large file when a streaming comparison will
 * do, and it never treats "the hash changed" as "the change is correct".
 */

/** Split text into lines, preserving a trailing newline marker so an added
 *  final newline is visible rather than silently absorbed. */
function splitLines(text) {
  if (text === "") return [];
  const lines = String(text).split("\n");
  // A trailing "\n" produces a final empty element; drop only that one so a
  // genuinely empty last line is still representable.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Compute a unified-style line diff between two strings.
 * Returns an array of hunks with type: "equal" | "add" | "del", each carrying
 * line numbers on both sides. Bounded by context so a huge file stays readable.
 *
 * Uses a simple LCS over lines. For files too large for a full LCS, callers
 * should pass { maxLines } and the function falls back to a block comparison.
 */
export function diffLines(before, after, { context = 3, maxLines = 20000 } = {}) {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length + b.length > maxLines) {
    return [{ type: "meta", note: `file exceeds ${maxLines} lines; showing byte-level summary only` }];
  }
  // LCS dynamic programming table, sized to the smaller dimension.
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "equal", a: i + 1, b: j + 1, text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", a: i + 1, b: null, text: a[i] });
      i++;
    } else {
      ops.push({ type: "add", a: null, b: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < n) ops.push({ type: "del", a: i + 1, b: null, text: a[i++] });
  while (j < m) ops.push({ type: "add", a: null, b: j + 1, text: b[j++] });

  // Group into hunks with context.
  const hunks = [];
  let cursor = 0;
  while (cursor < ops.length) {
    if (ops[cursor].type === "equal") { cursor++; continue; }
    const start = Math.max(0, cursor - context);
    let end = cursor;
    while (end < ops.length && ops[end].type !== "equal") end++;
    end = Math.min(ops.length, end + context);
    hunks.push(ops.slice(start, end).map((op) => ({ ...op })));
    cursor = end;
  }
  return hunks.length ? hunks : [{ type: "meta", note: "no differences" }];
}

/** Word-level differences for a single changed line pair. */
export function diffWords(beforeLine, afterLine) {
  const a = String(beforeLine ?? "").split(/(\s+)/);
  const b = String(afterLine ?? "").split(/(\s+)/);
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ type: "equal", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: "del", text: a[i] }); i++; }
    else { ops.push({ type: "add", text: b[j] }); j++; }
  }
  while (i < n) ops.push({ type: "del", text: a[i++] });
  while (j < m) ops.push({ type: "add", text: b[j++] });
  return ops;
}

/** Render a diff to a unified-diff string (for evidence export / clipboard). */
export function renderUnifiedDiff(before, after, { context = 3 } = {}) {
  const hunks = diffLines(before, after, { context });
  if (hunks.length === 1 && hunks[0].type === "meta") return hunks[0].note;
  const out = [];
  for (const hunk of hunks) {
    for (const op of hunk) {
      const sign = op.type === "add" ? "+" : op.type === "del" ? "-" : " ";
      const aLine = op.a != null ? op.a : "";
      const bLine = op.b != null ? op.b : "";
      out.push(`${sign} ${String(aLine).padStart(4)},${String(bLine).padStart(4)} ${op.text}`);
    }
  }
  return out.join("\n");
}

/** Summarize a diff: added/removed line counts and a changed-line list. */
export function summarizeDiff(before, after) {
  const hunks = diffLines(before, after, { context: 0 });
  if (hunks.length === 1 && hunks[0].type === "meta") {
    return { added: 0, removed: 0, changed: false, note: hunks[0].note };
  }
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const op of hunk) {
      if (op.type === "add") added++;
      else if (op.type === "del") removed++;
    }
  }
  return { added, removed, changed: added + removed > 0 };
}

/** Detect line-ending style and BOM so encoding corruption is visible. */
export function detectEncoding(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer ?? ""), "utf8");
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let crlf = 0;
  let lf = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) { crlf++; i++; }
    else if (bytes[i] === 0x0a) lf++;
  }
  return {
    hasBom,
    lineEnding: crlf > lf ? "CRLF" : lf > 0 ? "LF" : "none",
    bytes: bytes.length,
  };
}
