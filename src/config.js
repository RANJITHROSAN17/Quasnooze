
import { resolveStatePaths, assertNoLegacyState } from "./state-paths.js";
import { resolveProvider } from "./providers.js";
import { resolveSecret, SECRET_NAMES, secretStoreEnabled } from "./secret-store.js";
import { normalizeBrandEnv } from "./brand-config.js";
import { readFileSync, existsSync } from "node:fs";
import { DEFAULT_OLLAMA_MODEL } from "./model-choice.js";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");


export function parseEnv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

export function loadEnv(root = ROOT) {
  const paths = resolveStatePaths({ root });
  assertNoLegacyState(root, paths);
  const file = paths.envPath;
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  return { ...normalizeBrandEnv(fromFile), ...normalizeBrandEnv(process.env), __loadedFromFile: fromFile };
}

export function parseSummonKey(raw) {
  const fallback = { modifiers: 0x0003, key: "P", label: "Ctrl+Alt+P" }; // MOD_CONTROL|MOD_ALT
  if (!raw || typeof raw !== "string") return fallback;
  const parts = raw.split("+").map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 4) return fallback;
  let modifiers = 0;
  let key = null;
  const labels = [];
  for (const part of parts) {
    const p = part.toLowerCase();
    if (p === "ctrl" || p === "control") { modifiers |= 0x0002; labels.push("Ctrl"); }
    else if (p === "alt") { modifiers |= 0x0001; labels.push("Alt"); }
    else if (p === "shift") { modifiers |= 0x0004; labels.push("Shift"); }
    else if (p === "win" || p === "meta" || p === "super") { modifiers |= 0x0008; labels.push("Win"); }
    else if (/^[a-z0-9]$/i.test(part) || /^f([1-9]|1[0-2])$/i.test(part)) {
      if (key) return fallback;
      key = part.toUpperCase();
      labels.push(key);
    } else return fallback;
  }
  if (!key) return fallback;
  return { modifiers, key, label: labels.join("+") };
}

const env = loadEnv();

// #535: owner secrets may live in the OS credential store. Resolution is
if (secretStoreEnabled(env)) {
  try {
    const { dataDir: secretDataDir } = resolveStatePaths({ root: ROOT });
    for (const name of SECRET_NAMES) {
      if (env[name]) continue;
      const r = resolveSecret(name, { env, dataDir: secretDataDir, fileValue: "" });
      if (r.source === "keystore") env[name] = r.value;
    }
  } catch {  }
}
const statePaths = resolveStatePaths({ root: ROOT });
const dataDir = env.PINCH_DATA || statePaths.dataDir;
// Only the explicit Windows launcher enables the resident companion.
const desktopRequested = process.platform === "win32" && (process.env.QUASNOOZE_DESKTOP ?? process.env.PINCH_DESKTOP) === "1";

const list = (value) =>
  (value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const bool = (value, fallback = false) => {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
};

const workspaceRoots = list(env.PINCH_WORKSPACE).map((p) =>
  resolve(p.replace(/^~(?=$|[/\\])/, homedir()))
);

export const config = Object.freeze({
  root: ROOT,
  // PINCH_DATA exists so tests (and power users with a NAS) can move memory.
  dataDir,
  publicDir: join(ROOT, "public"),

  // Trusted local configuration, never chosen by the model or a chat message.
  memoryScope: env.QUASNOOZE_MEMORY_SCOPE || "user",
  ownerName: env.OWNER_NAME || "friend",
  timezone: env.OWNER_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,

  desktopRequested,
  host: desktopRequested ? "127.0.0.1" : env.PINCH_HOST || "0.0.0.0",
  // Was PINCH_HOST actually set? An empty key plus the *default* wildcard bind
  hostExplicit: Boolean(env.PINCH_HOST),
  port: Number(env.PINCH_PORT || 7777),
  authKey: env.PINCH_KEY || (desktopRequested ? randomBytes(32).toString("hex") : ""),

  llm: Object.freeze((() => {
    // LLM_PROVIDER names a preset (ollama, lmstudio, groq, gemini, …);
    const resolved = resolveProvider((env.LLM_PROVIDER || "ollama").toLowerCase(), env);
    return {
    provider: resolved.transport,
    cliPreset: resolved.transport === "cli" ? resolved.cliPreset : null,
    preset: resolved.preset,
    presetLabel: resolved.label,
    presetLocal: resolved.local,
    ollamaUrl: resolved.transport === "ollama" ? resolved.baseUrl : (env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, ""),
    ollamaModel: env.OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL,
    // Optional local-only route for image turns. Never used as a provider
    visionModel: String(env.VISION_MODEL || "").trim(),
    // Optional Ollama models for hybrid retrieval (dense embedding + cross-encoder rerank).
    embedModel: String(env.EMBED_MODEL || "bge-m3").trim(),
    rerankModel: String(env.RERANK_MODEL || "bge-reranker-v2-m3").trim(),
    ollamaThink: bool(env.OLLAMA_THINK, false),
    openaiBaseUrl: resolved.transport === "openai" ? resolved.baseUrl : (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, ""),
    openaiKey: resolved.transport === "openai" ? resolved.key : (env.OPENAI_API_KEY || ""),
    openaiModel: resolved.transport === "openai" ? resolved.model : (env.OPENAI_MODEL || "gpt-4.1-mini"),
    anthropicBaseUrl: resolved.transport === "anthropic" ? resolved.baseUrl : (env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, ""),
    anthropicKey: resolved.transport === "anthropic" ? resolved.key : (env.ANTHROPIC_API_KEY || ""),
    anthropicModel: resolved.transport === "anthropic" ? resolved.model : (env.ANTHROPIC_MODEL || "claude-sonnet-4-5"),
    geminiBaseUrl: resolved.transport === "gemini" ? resolved.baseUrl : (env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, ""),
    geminiKey: resolved.transport === "gemini" ? resolved.key : (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || ""),
    geminiModel: resolved.transport === "gemini" ? resolved.model : (env.GEMINI_MODEL || "gemini-2.5-flash"),
    // Which provider a turn may fall back to when the selected one fails. Empty by default:
    fallback: (env.LLM_FALLBACK || "").toLowerCase(),
    searchBackend: (env.WEB_SEARCH_BACKEND || "ddg").toLowerCase(),
    tavilyKey: env.TAVILY_API_KEY || "",
    braveKey: env.BRAVE_API_KEY || "",
    exaKey: env.EXA_API_KEY || "",
    searxngUrl: (env.SEARXNG_URL || "").trim(),
    // Hardware-aware per-turn model routing (#452): simple tasks prefer the
    modelRouting: !/^(0|false|off|no)$/i.test(env.PINCH_MODEL_ROUTING || ""),
    // How long Ollama keeps the active model resident (PINCH_KEEP_ALIVE).
    keepAlive: String(env.PINCH_KEEP_ALIVE || "").trim() || undefined,
    };
  })()),

  workspaceRoots: workspaceRoots.length ? workspaceRoots : [homedir()],
  // Optional user profile, like an about_me file: injected into the prompt.
  profilePath: env.PINCH_PROFILE || join(dataDir, "profile.md"),
  // Set PINCH_GUARD=off to silence the post-reply honesty check (not advised).
  disableGuard: /^(0|false|off|no)$/i.test(env.PINCH_GUARD || ""),
  // Set PINCH_FAST_PATH=off to send deterministic turns through the model again.
  fastPath: !/^(0|false|off|no)$/i.test(env.PINCH_FAST_PATH || ""),
  // Parallel tool execution: within one model round, independent read-only
  parallelTools: !/^(0|false|off|no)$/i.test(env.QUASNOOZE_PARALLEL_TOOLS || env.PINCH_PARALLEL_TOOLS || ""),
  // Issue #179: speculative voice prefill is an optimization, never a required
  speculativePrefetch: !/^(0|false|off|no)$/i.test(env.PINCH_SPECULATIVE_PREFETCH || env.QUASNOOZE_SPECULATIVE_PREFETCH || ""),
  // Opt-in (issue #108): the design-then-approve workflow. Off by default, so
  workflow: bool(env.PINCH_WORKFLOW, false),
  // Worktree coding mode is an explicit owner opt-in, separate from workflow designs.
  codingMode: bool(env.QUASNOOZE_CODING_MODE, false),
  summonKey: parseSummonKey(env.QUASNOOZE_SUMMON_KEY),
  autoApprove: desktopRequested ? false : bool(env.PINCH_AUTO_APPROVE, false),
  // Read-only shell commands run without a prompt; everything else still asks.
  riskTiers: !["0", "false", "off", "no"].includes(String(env.PINCH_RISK_TIERS || "").toLowerCase()),
  // Deterministic action lifecycle policy pipeline (off | standard | strict).
  harnessEvents: String(env.PINCH_HARNESS_EVENTS || "off").trim().toLowerCase(),
  configScanPaths: list(env.QUASNOOZE_CONFIG_SCAN_PATHS),
  configScanTools: list(env.QUASNOOZE_CONFIG_SCAN_TOOLS),
  // Clipboard read/write tools (behind per-call approval + preview). Set off to disable.
  clipboard: !/^(0|false|off|no)$/i.test(env.PINCH_CLIPBOARD || ""),
  // Extra hostnames the panel may be reached on (reverse proxy, tailnet).
  allowedHosts: list(env.PINCH_ALLOWED_HOSTS),
  // Credential-looking env vars a build may legitimately need.
  envPassthrough: list(env.PINCH_ENV_PASSTHROUGH),
  shellTimeoutMs: Number(env.PINCH_SHELL_TIMEOUT || 120) * 1000,
  // Context window, and how much of it to keep free for the reply. A 7B qwen
  scheduledRuns: !/^(0|false|off|no)$/i.test(env.PINCH_SCHEDULED_RUNS || ""),
  mcpSpec: env.PINCH_MCP || "",
  // Path to a JSON manifest of your own tools. Empty means none: nothing is
  customToolsPath: env.PINCH_TOOLS || "",
  // Optional data-only voice macros. Empty means none; no directory is scanned
  macrosPath: env.QUASNOOZE_MACROS || env.PINCH_MACROS || "",
  toolsDir: env.PINCH_TOOLS_DIR || "",
  // Instruction-only skill registry (issue #151). Disabled while empty. When
  skillsDir: env.QUASNOOZE_SKILLS_DIR || "",
  // Three modes: "auto" (default when a directory is configured — skills whose
  skillsMode: /^(?:auto|explicit)$/.test(String(env.QUASNOOZE_SKILLS_MODE ?? "").trim().toLowerCase())
    ? String(env.QUASNOOZE_SKILLS_MODE).trim().toLowerCase()
    : "off",
  mcpTrusted: env.PINCH_MCP_TRUSTED || "",
  // Task-scoped MCP view (issue #156): owner-approved allowlist such as
  // "files=read_file;docs=*". Empty = legacy mode (every started server's
  // tools offered, trusted servers skip approval). Non-empty = scoped mode:
  // only listed server/tools are offered and every call needs approval from
  // the originating session, including from trusted servers.
  mcpScopeSpec: env.QUASNOOZE_MCP_SCOPE || env.PINCH_MCP_SCOPE || "",
  numCtx: Number(env.PINCH_NUM_CTX || 8192),
  numPredict: Number(env.PINCH_NUM_PREDICT || 2048),
  // Daily spend cap in USD, enforced by src/control/gateway.js against the
  spendCapUsd: Number(env.QUASNOOZE_SPEND_CAP_USD || 5),
  // Task-ledger retention (issue #145): how long per-task execution records
  ledgerRetentionDays: Number(env.QUASNOOZE_LEDGER_RETENTION_DAYS || 30),
  ledgerMaxRecords: Number(env.QUASNOOZE_LEDGER_MAX_RECORDS || 100),

  telegram: Object.freeze({
    token: env.TELEGRAM_TOKEN || "",
    allowedIds: list(env.TELEGRAM_ALLOWED_IDS),
  }),
  discord: Object.freeze({
    token: env.DISCORD_BOT_TOKEN || "",
    channelIds: list(env.DISCORD_CHANNEL_IDS),
  }),
  slack: Object.freeze({
    token: env.SLACK_BOT_TOKEN || "",
    channelIds: list(env.SLACK_CHANNEL_IDS),
  }),
  matrix: Object.freeze({
    homeserver: String(env.MATRIX_HOMESERVER || "").trim(),
    accessToken: String(env.MATRIX_ACCESS_TOKEN || "").trim(),
    allowedSenders: list(env.MATRIX_ALLOWED_SENDERS),
  }),
  whatsapp: Object.freeze({
    enabled: bool(env.WHATSAPP_ENABLED, false),
    allowedNumbers: list(env.WHATSAPP_ALLOWED_NUMBERS),
  }),

  whisperUrl: (env.WHISPER_URL || "").replace(/\/$/, ""),
  // Optional local streaming speech (issue #134). Off by default: no stream, no
  voiceStream: bool(env.QUASNOOZE_VOICE_STREAM, false),
  voiceStreamUrl: (env.QUASNOOZE_VOICE_STREAM_URL || "").trim(),
  // Muted at startup is not a UI preference: the page never starts capture on
  voiceStreamMaxChunkBytes: Number(env.QUASNOOZE_VOICE_STREAM_CHUNK || 64 * 1024),
  // On-device process STT (issue #181): user-installed binary + own model,
  localSttEngine: String(env.QUASNOOZE_LOCAL_STT_ENGINE || "").trim().toLowerCase(),
  localSttBinary: String(env.QUASNOOZE_LOCAL_STT_BINARY || "").trim(),
  localSttModel: String(env.QUASNOOZE_LOCAL_STT_MODEL || "").trim(),
  localSttPartialMs: Number(env.QUASNOOZE_LOCAL_STT_PARTIAL_MS || 200),
});


export function hasRealBrain() {
  if (config.llm.provider === "mock") return false;
  if (config.llm.provider === "openai") return Boolean(config.llm.openaiKey);
  return true; // ollama is assumed reachable; server probes it at boot
}
