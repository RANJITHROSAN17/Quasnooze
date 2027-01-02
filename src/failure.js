
import { config } from "./config.js";

export const CODES = Object.freeze({
  
  RATE_LIMITED: "RATE_LIMITED",
  
  NEED_AUTH: "NEED_AUTH",
  
  UNREACHABLE: "UNREACHABLE",
  
  TIMEOUT: "TIMEOUT",
  
  UPSTREAM_BROKEN: "UPSTREAM_BROKEN",
  
  PAYLOAD_MISMATCH: "PAYLOAD_MISMATCH",
  
  BAD_INPUT: "BAD_INPUT",
  
  CONTEXT_LIMIT: "CONTEXT_LIMIT",
  
  STREAM_CUT: "STREAM_CUT",
  
  SPEND_CAPPED: "SPEND_CAPPED",
});


export const FINAL_CODES = Object.freeze(new Set([
  CODES.BAD_INPUT,
  CODES.PAYLOAD_MISMATCH,
  CODES.CONTEXT_LIMIT,
  CODES.STREAM_CUT,
]));


export const HINTS = Object.freeze({
  [CODES.RATE_LIMITED]: "The provider reported a rate limit. Wait for its retry window; a local model is not rate limited.",
  [CODES.NEED_AUTH]: "The provider rejected the credential. Check the key in .env (pinch setup). A local Ollama model needs no key.",
  [CODES.UNREACHABLE]: "Nothing answered at that address. For Ollama: ollama serve. For a cloud endpoint: check OPENAI_BASE_URL.",
  [CODES.TIMEOUT]: "The provider accepted the request and then went quiet. Try once more; if it repeats, switch model or provider.",
  [CODES.UPSTREAM_BROKEN]: "The provider failed on its side, or sent something unreadable. Another provider may answer right now.",
  [CODES.PAYLOAD_MISMATCH]: "The reply did not match the shape this version expects — usually a provider or model change, not a network fault. Do not retry in a loop; pinch doctor shows what the endpoint actually returns.",
  [CODES.BAD_INPUT]: "The request was rejected as invalid. Sending the same turn to another provider will not fix it.",
  [CODES.CONTEXT_LIMIT]: "The conversation is longer than the model's window. Start a new session, or attach less.",
  [CODES.STREAM_CUT]: "The reply had already started on screen, so it was not asked again elsewhere — that would print the beginning twice. Ask again for a whole answer.",
  [CODES.SPEND_CAPPED]: "The daily spend cap tripped before this request was sent. Local models are free and keep answering; raise QUASNOOZE_SPEND_CAP_USD if the cap was expected to cover it.",
});


export class QuasError extends Error {
  constructor(code, message, { provider = null, status = 0, attempts = [], retryAfterSeconds = null, cause = null } = {}) {
    super(message);
    this.name = "QuasError";
    this.code = code;
    this.provider = provider;
    this.status = status;
    this.attempts = attempts;
    this.retryAfterSeconds = retryAfterSeconds;
    if (cause) this.cause = cause;
  }

  
  get final() {
    return FINAL_CODES.has(this.code);
  }

  get hint() {
    return HINTS[this.code] || HINTS[CODES.UPSTREAM_BROKEN];
  }

  
  toJSON() {
    return {
      ok: false,
      code: this.code,
      message: this.message,
      hint: this.hint,
      provider: this.provider,
      status: this.status || undefined,
      final: this.final,
      attempts: this.attempts,
    };
  }
}


export function fromStatus(status, detail = "", { provider = null, retryAfterSeconds = null } = {}) {
  const message = `HTTP ${status}: ${detail || "no detail"}`;
  const code =
    status === 429 ? CODES.RATE_LIMITED
      : status === 401 || status === 403 ? CODES.NEED_AUTH
        : status === 400 || status === 422 ? CODES.BAD_INPUT
          : status === 408 || status === 504 ? CODES.TIMEOUT
            : CODES.UPSTREAM_BROKEN;
  return new QuasError(code, message, { provider, status, retryAfterSeconds });
}


export function classify(err, { provider = null } = {}) {
  if (err instanceof QuasError) return provider && !err.provider ? new QuasError(err.code, err.message, { provider, status: err.status, attempts: err.attempts }) : err;
  const message = String(err?.message || err || "unknown failure");
  if (err?.name === "AbortError") return new QuasError(CODES.TIMEOUT, message, { provider, cause: err });
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ECONNRESET|fetch failed|socket hang up/i.test(message)) {
    return new QuasError(CODES.UNREACHABLE, message, { provider, cause: err });
  }
  if (/\b(429|rate.?limit)/i.test(message)) return new QuasError(CODES.RATE_LIMITED, message, { provider, cause: err });
  if (/\b(401|403)\b|unauthori[sz]ed|invalid.?api.?key|no OPENAI_API_KEY|is not set/i.test(message)) {
    return new QuasError(CODES.NEED_AUTH, message, { provider, cause: err });
  }
  if (/non-json|unexpected token|payload|schema/i.test(message)) {
    return new QuasError(CODES.PAYLOAD_MISMATCH, message, { provider, cause: err });
  }
  if (/timed out|timeout/i.test(message)) return new QuasError(CODES.TIMEOUT, message, { provider, cause: err });
  return new QuasError(CODES.UPSTREAM_BROKEN, message, { provider, cause: err });
}


export function planFor(selection, cfg = config) {
  const primary = { provider: selection.provider, model: selection.model, role: "primary" };
  const wanted = String(cfg.llm.fallback || "").toLowerCase();
  const known = new Set(["ollama", "openai", "anthropic", "gemini"]);
  const usable = (provider) =>
    provider !== selection.provider &&
    known.has(provider) &&
    (provider !== "openai" || Boolean(cfg.llm.openaiKey)) &&
    (provider !== "anthropic" || Boolean(cfg.llm.anthropicKey)) &&
    (provider !== "gemini" || Boolean(cfg.llm.geminiKey));

  if (!wanted || wanted === "off" || wanted === "none") return [primary];
  if (wanted === "ollama" || wanted === "openai" || wanted === "anthropic" || wanted === "gemini") {
    if (!usable(wanted)) return [primary];
    const model = wanted === "ollama" ? cfg.llm.ollamaModel
      : wanted === "openai" ? cfg.llm.openaiModel
      : wanted === "anthropic" ? cfg.llm.anthropicModel
      : cfg.llm.geminiModel;
    return [primary, { provider: wanted, model, role: "fallback" }];
  }
  return [primary];
}
