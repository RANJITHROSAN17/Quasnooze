

import { DEFAULT_OLLAMA_MODEL } from "./model-choice.js";
import { resolveCliPreset } from "./cli-provider.js";

export const PROVIDER_PRESETS = Object.freeze({
  // ── local first: no key, no account, nothing leaves the machine ──────
  ollama: Object.freeze({
    label: "Ollama (local)", transport: "ollama", local: true,
    baseUrl: "http://127.0.0.1:11434", keyEnv: null, defaultModel: DEFAULT_OLLAMA_MODEL,
    note: "Default. Runs models on your machine; the native Ollama provider, not the compatible transport.",
  }),
  lmstudio: Object.freeze({
    label: "LM Studio (local)", transport: "openai", local: true,
    baseUrl: "http://127.0.0.1:1234/v1", keyEnv: "LMSTUDIO_API_KEY", defaultKey: "lm-studio", defaultModel: "local-model",
    note: "LM Studio's local server ignores the key; the placeholder satisfies the transport.",
  }),
  llamacpp: Object.freeze({
    label: "llama.cpp server (local)", transport: "openai", local: true,
    baseUrl: "http://127.0.0.1:8080/v1", keyEnv: "LLAMACPP_API_KEY", defaultKey: "llama-cpp", defaultModel: "local-model",
    note: "llama-server --host 127.0.0.1. Key placeholder satisfies the transport.",
  }),
  vllm: Object.freeze({
    label: "vLLM (local/self-hosted)", transport: "openai", local: true,
    baseUrl: "http://127.0.0.1:8000/v1", keyEnv: "VLLM_API_KEY", defaultKey: "vllm", defaultModel: "local-model",
    note: "Self-hosted GPU serving. Point OPENAI_BASE_URL at your deployment if it is not local.",
  }),
  // ── cloud, bring your own key ─────────────────────────────────────────
  openai: Object.freeze({
    label: "OpenAI", transport: "openai", local: false,
    baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY", defaultModel: "gpt-4.1-mini",
    note: "The original OpenAI-compatible endpoint.",
  }),
  anthropic: Object.freeze({
    label: "Anthropic (Claude)", transport: "anthropic", local: false,
    baseUrl: "https://api.anthropic.com", keyEnv: "ANTHROPIC_API_KEY", defaultModel: "claude-sonnet-4-5",
    note: "Native Anthropic Messages API. Exposes extended thinking and prompt caching (cache_control).",
  }),
  gemini: Object.freeze({
    label: "Google Gemini", transport: "gemini", local: false,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta", keyEnv: "GEMINI_API_KEY", keyEnvFallback: "GOOGLE_API_KEY", defaultModel: "gemini-2.5-flash",
    note: "Native Gemini generateContent API. Exposes thought signatures and cached content.",
  }),
  groq: Object.freeze({
    label: "Groq", transport: "openai", local: false,
    baseUrl: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY", defaultModel: "llama-3.3-70b-versatile",
    note: "Hosted open models on Groq LPUs.",
  }),
  openrouter: Object.freeze({
    label: "OpenRouter", transport: "openai", local: false,
    baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", defaultModel: "openai/gpt-4.1-mini",
    note: "One key, many providers; model names are provider-prefixed.",
  }),
  mistral: Object.freeze({
    label: "Mistral AI", transport: "openai", local: false,
    baseUrl: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY", defaultModel: "mistral-small-latest",
    note: "",
  }),
  deepseek: Object.freeze({
    label: "DeepSeek", transport: "openai", local: false,
    baseUrl: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY", defaultModel: "deepseek-chat",
    note: "",
  }),
  together: Object.freeze({
    label: "Together AI", transport: "openai", local: false,
    baseUrl: "https://api.together.xyz/v1", keyEnv: "TOGETHER_API_KEY", defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    note: "",
  }),
  xai: Object.freeze({
    label: "xAI (Grok)", transport: "openai", local: false,
    baseUrl: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY", defaultModel: "grok-4-fast",
    note: "",
  }),
  // Subscription agent CLIs (#533): transport "cli" — the user's own
  "claude-code": Object.freeze({ label: "Claude Code (subscription CLI)", transport: "cli", cliPreset: "claude-code", local: false }),
  "codex": Object.freeze({ label: "Codex (subscription CLI)", transport: "cli", cliPreset: "codex", local: false }),
  "gemini-cli": Object.freeze({ label: "Gemini CLI (subscription CLI)", transport: "cli", cliPreset: "gemini-cli", local: false }),
  "cursor-cli": Object.freeze({ label: "Cursor Agent CLI (subscription)", transport: "cli", cliPreset: "cursor-cli", local: false }),
  "copilot-cli": Object.freeze({ label: "GitHub Copilot CLI (subscription)", transport: "cli", cliPreset: "copilot-cli", local: false }),
  mock: Object.freeze({
    label: "Mock (offline demo/tests)", transport: "mock", local: true,
    baseUrl: "", keyEnv: null, defaultModel: "mock",
    note: "Canned brain. No model, no network — for demos and tests.",
  }),
});


// OpenRouter app identity (HTTP-Referer): must match the live project site.
export const OPENROUTER_APP_URL = "https://ranjithrosan17.github.io/Quasnooze/";
export const OPENROUTER_APP_TITLE = "Quasnooze";
export const OPENROUTER_APP_CATEGORIES = "personal-agent,cli-agent";


export function isOpenRouterBaseUrl(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  } catch {
    return false;
  }
}


export function openRouterAttributionHeaders(baseUrl) {
  if (!isOpenRouterBaseUrl(baseUrl)) return {};
  return Object.freeze({
    "HTTP-Referer": OPENROUTER_APP_URL,
    "X-OpenRouter-Title": OPENROUTER_APP_TITLE,
    // Legacy alias, still accepted by OpenRouter for older clients.
    "X-Title": OPENROUTER_APP_TITLE,
    "X-OpenRouter-Categories": OPENROUTER_APP_CATEGORIES,
  });
}


export function providerPreset(name) {
  const id = String(name || "").toLowerCase().trim();
  return Object.hasOwn(PROVIDER_PRESETS, id) ? { id, ...PROVIDER_PRESETS[id] } : null;
}


export function resolveProvider(requested, env = {}) {
  const preset = providerPreset(requested) || providerPreset("ollama");
  if (preset.transport === "ollama") {
    return Object.freeze({
      preset: preset.id, label: preset.label, transport: "ollama", local: true,
      baseUrl: (env.OLLAMA_URL || preset.baseUrl).replace(/\/$/, ""),
      key: "", keyEnv: null,
      model: env.OLLAMA_MODEL || preset.defaultModel,
    });
  }
  if (preset.transport === "cli") {
    return Object.freeze({
      preset: preset.id, label: preset.label, transport: "cli", local: false,
      baseUrl: "", key: "", keyEnv: null, model: preset.cliPreset,
      cliPreset: resolveCliPreset(preset.cliPreset, env),
    });
  }
  if (preset.transport === "mock") {
    return Object.freeze({
      preset: preset.id, label: preset.label, transport: "mock", local: true,
      baseUrl: "", key: "", keyEnv: null, model: "mock",
    });
  }
  if (preset.transport === "anthropic") {
    const key = (preset.keyEnv && env[preset.keyEnv]) || env.OPENAI_API_KEY || "";
    const model = env[`${preset.id.toUpperCase()}_MODEL`] || env.ANTHROPIC_MODEL || preset.defaultModel;
    return Object.freeze({
      preset: preset.id, label: preset.label, transport: "anthropic", local: false,
      baseUrl: (env.ANTHROPIC_BASE_URL || preset.baseUrl).replace(/\/$/, ""),
      key, keyEnv: preset.keyEnv,
      model,
    });
  }
  if (preset.transport === "gemini") {
    const key = (preset.keyEnv && env[preset.keyEnv]) || (preset.keyEnvFallback && env[preset.keyEnvFallback]) || env.OPENAI_API_KEY || "";
    const model = env[`${preset.id.toUpperCase()}_MODEL`] || env.GEMINI_MODEL || preset.defaultModel;
    return Object.freeze({
      preset: preset.id, label: preset.label, transport: "gemini", local: false,
      baseUrl: (env.GEMINI_BASE_URL || preset.baseUrl).replace(/\/$/, ""),
      key, keyEnv: preset.keyEnv,
      model,
    });
  }
  const key = (preset.keyEnv && env[preset.keyEnv])
    || (preset.keyEnvFallback && env[preset.keyEnvFallback])
    || env.OPENAI_API_KEY
    || preset.defaultKey
    || "";
  const specificModel = preset.keyEnv
    ? env[`${preset.id.toUpperCase()}_MODEL`]
    : "";
  return Object.freeze({
    preset: preset.id, label: preset.label, transport: "openai", local: Boolean(preset.local),
    baseUrl: (env.OPENAI_BASE_URL || preset.baseUrl).replace(/\/$/, ""),
    key, keyEnv: preset.keyEnv,
    model: specificModel || env.OPENAI_MODEL || preset.defaultModel,
  });
}


export function providerCatalogue(env = {}, activePreset = "") {
  return Object.entries(PROVIDER_PRESETS).map(([id, preset]) => {
    const resolved = resolveProvider(id, env);
    return {
      id,
      label: preset.label,
      transport: preset.transport,
      kind: id === "mock" ? "demo" : preset.transport === "cli" ? "subscription CLI" : preset.local ? "local" : "cloud",
      baseUrl: resolved.baseUrl,
      keyEnv: preset.keyEnv || null,
      configured: preset.transport === "mock" ? true : preset.transport === "ollama" ? true : Boolean(resolved.key),
      defaultModel: resolved.model,
      active: id === activePreset,
      note: preset.note,
    };
  });
}

export function renderProviderCatalogue(rows) {
  const lines = ["Brain providers — select with LLM_PROVIDER=<id>. Cloud presets send history to that provider; local ones do not.", ""];
  for (const row of rows) {
    const mark = row.active ? "●" : "○";
    const key = row.kind === "cloud" ? (row.configured ? `${row.keyEnv} set` : `${row.keyEnv} missing`) : row.kind === "local" ? "no key needed" : row.kind === "subscription CLI" ? "uses your signed-in CLI; no API key" : "canned";
    lines.push(`${mark} ${row.id.padEnd(11)} ${row.label} — ${row.kind} · ${key} · default ${row.defaultModel}`);
  }
  return lines.join("\n");
}
