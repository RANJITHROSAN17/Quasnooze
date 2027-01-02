/**
 * update-check.js — the registry verdict behind `quasnooze update` and the
 * opt-in boot notice (#541). Kept in src/ so both the CLI script and the
 * server boot path share one implementation; the script is a thin wrapper.
 *
 * Manual by default: nothing here runs unless the user runs `quasnooze
 * update` or has explicitly opted in to the weekly notice (see
 * update-notice.js). This module itself installs nothing and writes nothing.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const REGISTRY_LATEST_URL = "https://registry.npmjs.org/%40quasynvo%2Fquasnooze/latest";

/** Numeric core compare: "1.10.0" > "1.9.9". Non-numeric tails are ignored conservatively. */
export function compareVersions(a, b) {
  const parts = (v) => String(v ?? "").replace(/^v/, "").split(".").map((p) => {
    const n = Number.parseInt(p, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function upgradeCommandFor({ root = SRC_ROOT, gitPresent = existsSync(join(SRC_ROOT, ".git")) } = {}) {
  void root;
  return gitPresent
    ? "git pull && npm install"
    : "npm install -g quasnooze@latest";
}

export function installedVersion(root = SRC_ROOT) {
  try {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version || null;
  } catch {
    return null;
  }
}

/**
 * One check. `fetchImpl` is injectable so tests never touch the network.
 */
export async function checkForUpdate({
  fetchImpl = globalThis.fetch,
  current = installedVersion(),
  timeoutMs = 8_000,
  gitPresent,
} = {}) {
  const upgradeCommand = upgradeCommandFor({ gitPresent });
  if (!current) {
    return { status: "unknown-install", installed: null, latest: null, upgradeCommand, reason: "could not read the installed version from package.json" };
  }
  if (typeof fetchImpl !== "function") {
    return { status: "unreachable", installed: current, latest: null, upgradeCommand, reason: "no fetch implementation available" };
  }
  try {
    const response = await fetchImpl(REGISTRY_LATEST_URL, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json" },
    });
    if (!response?.ok) {
      return { status: "unreachable", installed: current, latest: null, upgradeCommand, reason: `registry answered HTTP ${response?.status ?? "?"}` };
    }
    const body = await response.json().catch(() => null);
    const latest = typeof body?.version === "string" ? body.version : null;
    if (!latest) {
      return { status: "bad-response", installed: current, latest: null, upgradeCommand, reason: "registry response carried no version field" };
    }
    const cmp = compareVersions(latest, current);
    return {
      status: cmp > 0 ? "update-available" : "up-to-date",
      installed: current,
      latest,
      upgradeCommand,
      reason: cmp > 0 ? `${latest} is newer than the installed ${current}` : `installed ${current} is the latest published version`,
    };
  } catch (err) {
    return {
      status: "unreachable",
      installed: current,
      latest: null,
      upgradeCommand,
      reason: err?.name === "TimeoutError" ? `registry did not answer within ${timeoutMs} ms` : (err?.message || "network error"),
    };
  }
}
