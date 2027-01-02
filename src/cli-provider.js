/**
 * cli-provider.js — subscription agent CLIs as brains (#533).
 *
 * The user's own installed agent CLI (Claude Code, Codex, Gemini CLI,
 * Cursor, Copilot…) answers the turn — no API key, the subscription they
 * already pay for does the work. Coucou and nus-desktop both lead with
 * this path because it removes the key/billing cliff entirely.
 *
 * Honesty rules, same as everywhere in Quasnooze:
 *   - The prompt goes to the child's **stdin**, never argv and never a
 *     shell string: conversation text must not land in `ps` output or be
 *     reinterpreted by a shell.
 *   - Text-only: this transport returns plain assistant text. It never
 *     claims tool calls, so the agent loop treats CLI answers as final
 *     text and guard.js audits any action claims in the reply as usual.
 *   - Failures name the binary and the fix ("install X, or pick Ollama in
 *     setup") instead of a stack trace.
 *
 * Preset argv shapes are the CLIs' documented print/non-interactive
 * modes; they are fixture-tested here and probe-verified at runtime
 * (`--version`), but cannot be live-verified in CI without the vendors'
 * binaries and subscriptions.
 */
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";

export const CLI_PROVIDER_TIMEOUT_MS = 180_000;

export const CLI_PRESETS = Object.freeze({
  "claude-code": Object.freeze({
    label: "Claude Code (subscription CLI)",
    binary: "claude",
    args: Object.freeze(["-p"]),
    installHint: "Install Claude Code (https://code.claude.com) and run `claude` once to sign in.",
  }),
  "codex": Object.freeze({
    label: "Codex (subscription CLI)",
    binary: "codex",
    args: Object.freeze(["exec", "-"]),
    installHint: "Install Codex (https://developers.openai.com/codex) and run `codex login` once.",
  }),
  "gemini-cli": Object.freeze({
    label: "Gemini CLI (subscription CLI)",
    binary: "gemini",
    args: Object.freeze(["-p"]),
    installHint: "Install the Gemini CLI and sign in with your Google account.",
  }),
  "cursor-cli": Object.freeze({
    label: "Cursor Agent CLI (subscription)",
    binary: "cursor-agent",
    args: Object.freeze(["-p"]),
    installHint: "Install the Cursor Agent CLI (https://cursor.com/cli) and authenticate in the editor.",
  }),
  "copilot-cli": Object.freeze({
    label: "GitHub Copilot CLI (subscription)",
    binary: "copilot",
    args: Object.freeze(["-p"]),
    installHint: "Install the Copilot CLI (https://github.com/features/copilot/cli) and run `copilot` once to authenticate.",
  }),
});

/** Flatten a chat message list into the transcript prompt a CLI reads on stdin. */
export function promptFromMessages(messages) {
  const parts = [];
  for (const m of messages || []) {
    const role = m?.role === "system" ? "System" : m?.role === "assistant" ? "Assistant" : "User";
    const content = typeof m?.content === "string" ? m.content : String(m?.content ?? "");
    if (content) parts.push(`${role}: ${content}`);
  }
  return parts.join("\n\n") + "\n\nAssistant:";
}

const WINDOWS = process.platform === "win32";
const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile();

export function parseNpmLauncher(text) {
  const match = /((?:-[^\s"%&|<>^]+\s+)*)"%(?:~dp0|dp0%)\\([^"%]+\.(?:exe|[cm]?js))"\s+%\*/i.exec(text);
  return match && { target: match[2], flags: match[1].split(/\s+/).filter(Boolean) };
}

function findOnWindows(command, path) {
  const names = /\.(com|exe|cmd|bat)$/i.test(command) ? [command] : [".com", ".exe", ".cmd", ".bat"].map((ext) => command + ext);
  const dirs = /[\\/]/.test(command) ? [""] : path.split(delimiter).filter(isAbsolute);
  return dirs.flatMap((dir) => names.map((name) => resolve(dir, name))).find(isFile);
}

// spawn can't run npm's .cmd files, so run what they point to
export function resolveWindowsCli(binary, args, path = process.env.PATH || "") {
  const found = findOnWindows(binary, path);
  if (!found || !/\.(cmd|bat)$/i.test(found)) return { file: found || binary, args };
  const launcher = parseNpmLauncher(readFileSync(found, "utf8"));
  if (!launcher) {
    throw Object.assign(
      new Error(`${found} is a batch file. Set QUASNOOZE_CLI_BINARY to the .exe it runs.`),
      { code: "CLI_BATCH_FILE" },
    );
  }
  const target = resolve(dirname(found), launcher.target);
  if (!isFile(target)) throw Object.assign(new Error(`${target} is missing`), { code: "ENOENT" });
  if (extname(target).toLowerCase() === ".exe") return { file: target, args };
  const local = join(dirname(found), "node.exe");
  const node = isFile(local) ? local : findOnWindows("node.exe", path) || process.execPath;
  return { file: node, args: [...launcher.flags, target, ...args] };
}

function stopChild(child) {
  // codex runs as a child of node, so stop both
  if (WINDOWS && child.pid) {
    const taskkill = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
    const killer = spawn(taskkill, ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    killer.on("error", () => child.kill());
    return;
  }
  try { child.kill("SIGTERM"); } catch { /* already gone */ }
  const killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, 2_000);
  killTimer.unref?.();
}

function runChild({ binary, args, input, timeoutMs, spawnImpl }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      const command = WINDOWS ? resolveWindowsCli(binary, args) : { file: binary, args };
      child = spawnImpl(command.file, command.args, { stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      stopChild(child);
      done(reject, Object.assign(new Error(`${binary} timed out after ${timeoutMs} ms`), { code: "CLI_TIMEOUT" }));
    }, timeoutMs);
    child.on("error", (err) => done(reject, err));
    child.stdout?.on("data", (d) => { stdout += d; });
    child.stderr?.on("data", (d) => { if (stderr.length < 8_192) stderr += d; });
    child.on("close", (code) => done(resolve, { code, stdout, stderr }));
    if (input != null) {
      child.stdin?.on("error", () => { /* child may exit before reading; close event reports the outcome */ });
      child.stdin?.end(input);
    } else {
      child.stdin?.end();
    }
  });
}

/**
 * Detect a CLI binary: spawn `<binary> --version` with a short fuse.
 * Never throws — absence is a normal state the setup/doctor UI reports.
 */
export async function detectCli(binary, { spawnImpl = spawn, timeoutMs = 5_000 } = {}) {
  try {
    const { code, stdout, stderr } = await runChild({
      binary, args: ["--version"], input: null, timeoutMs, spawnImpl,
    });
    const version = String(stdout || stderr || "").trim().split("\n")[0].trim() || null;
    return { found: code === 0, version, binary };
  } catch (err) {
    const reason = err?.code === "CLI_BATCH_FILE" ? { reason: err.message } : {};
    return { found: false, version: null, binary, ...reason };
  }
}

/**
 * One CLI turn. `preset` is resolved (binary/args may be env-overridden).
 * Returns `{ content, provider: "cli", model: presetId }`.
 */
export async function runCliTurn({
  presetId,
  binary,
  args,
  prompt,
  timeoutMs = CLI_PROVIDER_TIMEOUT_MS,
  spawnImpl = spawn,
}) {
  let outcome;
  try {
    outcome = await runChild({ binary, args, input: prompt, timeoutMs, spawnImpl });
  } catch (err) {
    if (err?.code === "ENOENT") {
      const hint = CLI_PRESETS[presetId]?.installHint || `Install ${binary} and make sure it is on PATH.`;
      throw Object.assign(new Error(`${binary} was not found on PATH. ${hint}`), { code: "CLI_NOT_FOUND" });
    }
    throw err;
  }
  const text = String(outcome.stdout || "").trim();
  if (outcome.code !== 0) {
    const tail = String(outcome.stderr || "").trim().split("\n").slice(-3).join(" ").slice(0, 400);
    throw Object.assign(new Error(`${binary} exited ${outcome.code}${tail ? `: ${tail}` : ""}`), { code: "CLI_EXIT" });
  }
  if (!text) {
    throw Object.assign(new Error(`${binary} returned no output.`), { code: "CLI_EMPTY" });
  }
  return { content: text, provider: "cli", model: presetId };
}

/** Env overrides: QUASNOOZE_CLI_BINARY replaces the binary; QUASNOOZE_CLI_ARGS (space-split) the argv. */
export function resolveCliPreset(presetId, env = {}) {
  const base = CLI_PRESETS[presetId];
  if (!base) return null;
  const binary = env.QUASNOOZE_CLI_BINARY || base.binary;
  const argsOverride = typeof env.QUASNOOZE_CLI_ARGS === "string" && env.QUASNOOZE_CLI_ARGS.trim()
    ? env.QUASNOOZE_CLI_ARGS.trim().split(/\s+/)
    : null;
  return Object.freeze({
    id: presetId,
    label: base.label,
    binary,
    args: Object.freeze(argsOverride || base.args),
    installHint: base.installHint,
  });
}

/** The brain provider object brain.js registers under "cli". */
export function createCliProvider({ preset, env = {}, spawnImpl = spawn, timeoutMs } = {}) {
  return {
    label: preset?.label || "Subscription CLI",
    async probe() {
      const found = await detectCli(preset.binary, { spawnImpl });
      if (!found.found) {
        throw new Error(found.reason || `${preset.binary} not found — ${preset.installHint}`);
      }
      return { binary: preset.binary, version: found.version, preset: preset.id };
    },
    async chat(messages) {
      const envTimeout = Number(env.QUASNOOZE_CLI_TIMEOUT_MS);
      return runCliTurn({
        presetId: preset.id,
        binary: preset.binary,
        args: [...preset.args],
        prompt: promptFromMessages(messages),
        ...(timeoutMs ? { timeoutMs } : Number.isFinite(envTimeout) && envTimeout > 0 ? { timeoutMs: envTimeout } : {}),
        spawnImpl,
      });
    },
  };
}
