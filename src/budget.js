/**
 * budget.js — what a turn is allowed to cost, in tokens, before it is sent.
 *
 * Nothing enforced this before. `num_ctx` was a hard-coded 8192, the tool
 * schemas alone are ~2 000 tokens, the system prompt ~800, and an attachment
 * up to ~4 400 — so one long document plus a modest history overflowed the
 * window, and Ollama truncates from the *front*, which deletes the system
 * prompt first. The personality, the "never claim what you did not do"
 * instruction and the honesty contract all vanish silently, and they vanish
 * exactly when the user attached something long, which is when instructions
 * matter most.
 *
 * So: reserve room for the answer, never drop the system message, and drop
 * whole old messages from the middle — saying so in the transcript — until the
 * rest fits.
 *
 * `mustKeep` is the newer half of the same rule (issue #151). A message the
 * turn has already classified as *policy-adjacent data* — the owner-approved
 * task notes injected for this turn — is not history: dropping it silently the
 * moment a conversation gets long is the failure this file was written to stop,
 * one layer up. Those messages are budgeted for first and compensated for by
 * dropping MORE history, and if the budget still cannot hold them they are
 * compacted from the middle so their first and last lines (the limits, and the
 * owner's approved constraints) survive. Truncation that keeps the caveat and
 * throws away the middle is honest; a half-kept instruction block is not.
 */
import { cpus, totalmem } from "node:os";
import { config } from "./config.js";
import { computeAdaptiveBudget } from "./hardware-profile.js";

/** ~3.6 chars/token is close enough for English and JSON on llama-family
 *  tokenisers, and an estimate that is 20 % wrong still beats no budget. */
export const approxTokens = (text) => Math.ceil(String(text ?? "").length / 3.6);

export const ctx = {
  get numCtx() {
    return Number(config.numCtx) || 8192;
  },
  get numPredict() {
    return Number(config.numPredict) || 2048;
  },
};

/** The fixed overhead of one request: system prompt + tool schemas. */
export function fixedCost(messages, tools = []) {
  const system = messages.find((m) => m.role === "system");
  return approxTokens(system?.content || "") + approxTokens(tools.length ? JSON.stringify(tools) : "");
}

/**
 * Coordinate runtime turn budgets with detected RAM/CPU headroom without
 * altering default config.numCtx (8192) or dropping system/tool safety prompts.
 */
export function resolveTurnBudget(messages = [], tools = [], {
  totalMemBytes = totalmem(),
  cpuCount = cpus().length,
  env = process.env,
} = {}) {
  const fixed = fixedCost(messages, tools);
  return computeAdaptiveBudget({ totalMemBytes, cpuCount, env, fixedTokens: fixed });
}

/**
 * Keep the first and last parts of a long string, cut in the middle.
 *
 * "Middle" is where a long note's redundancy lives; the ends are where writers
 * put the frame — the limits, the closing tag, the approved constraints. The
 * marker is plain text so the model can see that something was cut and can say
 * so rather than assuming it read everything.
 */
export function truncateKeepingEnds(text, maxChars, marker = "\n[…middle omitted to fit the context window…]\n") {
  const value = String(text ?? "");
  if (value.length <= maxChars) return value;
  if (maxChars <= marker.length + 40) return "";
  const room = maxChars - marker.length;
  const head = Math.ceil(room * 0.6);
  const tail = room - head;
  let headText = value.slice(0, head);
  // Never cut inside a markup tag. Half of `<instruction-skill id="…"` teaches
  const lastOpen = headText.lastIndexOf("<");
  if (lastOpen !== -1 && headText.indexOf(">", lastOpen) === -1) {
    const lastNewline = headText.lastIndexOf("\n");
    headText = lastNewline > 0 ? headText.slice(0, lastNewline) : headText.slice(0, lastOpen);
  }
  return `${headText}${marker}${tail > 0 ? value.slice(-tail) : ""}`;
}

const costOf = (message) =>
  approxTokens(message?.content) + (message?.toolCalls?.length ? approxTokens(JSON.stringify(message.toolCalls)) : 0) + 8;

/**
 * Decide whether a conversation is long enough that summarization is worth
 * a model call. Adaptive, not every turn: compaction rewrites the shared
 * prompt prefix and kills the provider's cache, so it fires only when the
 * history is genuinely large — both a message-count floor and a token
 * threshold must be exceeded. Below that, the plain "omitted" marker is
 * cheaper and does not break the cache.
 *
 * @param {Array} sessionMessages the session's raw message list
 * @param {{numCtx?: number}} [opts]
 * @returns {boolean}
 */
export function shouldSummarize(sessionMessages, { numCtx = ctx.numCtx } = {}) {
  const count = Array.isArray(sessionMessages) ? sessionMessages.filter((m) => m.role === "user" || m.role === "assistant").length : 0;
  if (count < 12) return false;
  // Estimate: if the history alone exceeds 40% of the context window, the
  // dropped portion is large enough to summarize rather than just omit.
  const estimatedTokens = sessionMessages.reduce((n, m) => n + approxTokens(m?.content) + 8, 0);
  return estimatedTokens > numCtx * 0.4;
}

/**
 * Trim `messages` until it fits, keeping the system prompt, every `mustKeep`
 * message, and the newest turns.
 *
 * @param {Array} messages provider-neutral history, system message first
 * @param {{tools?: Array, numCtx?: number, numPredict?: number, mustKeep?: Array<object>, summary?: string}} [opts]
 *   `mustKeep` holds message objects (by identity) that this turn already
 *   decided it needs — they are reserved before history and never dropped for
 *   history's sake. They may still be compacted, never silently removed.
 *   `summary` is a model-generated summary of the messages that will be
 *   dropped. When provided and messages are actually dropped, it replaces
 *   the plain "omitted" marker with a provenance-tagged summary message,
 *   giving the model context about what was discussed instead of just saying
 *   it was omitted.
 * @returns {{messages: Array, dropped: number, tokens: number, compacted: Array<object>, overflow: boolean, summarized: boolean}}
 */
export function fit(messages, { tools = [], numCtx = ctx.numCtx, numPredict = ctx.numPredict, mustKeep = [], reserveFlexible = true, maxHistoryTokens = null, summary = null } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: messages || [], dropped: 0, tokens: 0, compacted: [], overflow: false };
  }

  const system = messages[0]?.role === "system" ? messages[0] : null;
  const rest = system ? messages.slice(1) : messages.slice();
  const toolsTokens = tools.length ? approxTokens(JSON.stringify(tools)) : 0;
  const systemTokens = approxTokens(system?.content || "");

  // Leave room for the reply as well as the prompt; a prompt that exactly fills
  let budget = numCtx - numPredict - systemTokens - toolsTokens;

  const keepList = (Array.isArray(mustKeep) ? mustKeep : []).filter((m) => m && rest.includes(m));
  // The turn being answered is never optional. It used to be possible for the
  const current = rest.length ? rest[rest.length - 1] : null;
  const reserved = [...keepList];
  if (current && !reserved.includes(current)) reserved.push(current);
  const reservedSet = new Set(reserved);

  const compacted = [];
  const shrink = (message) => {
    const before = String(message.content ?? "");
    const room = Math.max(240, Math.floor(Math.max(0, budget) * 3.6 * 0.6));
    const after = truncateKeepingEnds(before, room);
    if (after === before) return message;
    const copy = { ...message, content: after };
    compacted.push({ role: message.role, before: before.length, after: after.length });
    return copy;
  };

  let reservedCost = reserved.reduce((n, m) => n + costOf(m), 0);
  let reservedMessages = reserved;
  if (reservedCost > budget && reserveFlexible) {
    // Policy-adjacent data (the owner's notes) yields before the question does:
    const questionCost = current ? costOf(current) : 0;
    const roomForNotes = Math.max(0, budget - questionCost);
    const out = [];
    let spent = 0;
    for (const message of reserved) {
      if (message === current) continue;
      const room = Math.max(0, roomForNotes - spent);
      const before = String(message.content ?? "");
      const after = truncateKeepingEnds(before, Math.floor(room * 3.6));
      if (after !== before) {
        const copy = { ...message, content: after };
        compacted.push({ role: message.role, before: before.length, after: after.length });
        out.push(copy);
        spent += costOf(copy);
      } else {
        out.push(message);
        spent += costOf(message);
      }
    }
    if (current) out.push(current);
    reservedMessages = out;
    reservedCost = out.reduce((n, m) => n + costOf(m), 0);
    if (reservedCost > budget) {
      // Even the question alone will not fit: keep its ends and say so.
      const patched = reservedMessages.map((m) => (m === current ? shrink(m) : m));
      reservedMessages = patched;
      reservedCost = patched.reduce((n, m) => n + costOf(m), 0);
    }
  }
  // original message -> the message that will actually be sent for it. Ordered
  const shrinkFor = new Map(reservedMessages.map((m, i) => [reserved[i], m]));
  const emitted = new Map(reserved.map((m) => [m, shrinkFor.get(m) ?? m]));
  budget -= reservedCost;
  if (Number.isFinite(maxHistoryTokens) && maxHistoryTokens >= 0) {
    budget = Math.min(budget, Math.floor(maxHistoryTokens));
  }

  const kept = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    if (reservedSet.has(rest[i])) continue; // reserved already, never counted twice
    const cost = costOf(rest[i]);
    // Stop at the first message that does not fit: the kept window must stay
    if (cost > budget) break;
    budget -= cost;
    kept.unshift(rest[i]);
  }
  // A tool result whose assistant tool_calls message was trimmed is not valid
  while (kept.length && kept[0].role === "tool") kept.shift();

  const keptSet = new Set(kept);
  const droppedMessages = rest.filter((m) => !keptSet.has(m) && !reservedSet.has(m));
  const dropped = droppedMessages.length;
  const summarized = Boolean(summary) && dropped > 0;
  const out = system ? [system] : [];
  // Reserved messages keep their original order relative to the kept history:
  let announced = false;
  for (const message of rest) {
    if (emitted.has(message)) {
      out.push(emitted.get(message));
      continue;
    }
    if (keptSet.has(message)) {
      out.push(message);
      continue;
    }
    if (dropped > 0 && out.length && !announced) {
      announced = true;
      if (summarized) {
        // A model-generated summary of the dropped messages replaces the
        // plain omission marker. Provenance-tagged so the model knows this
        // is derived data, not a verbatim transcript — consistent with the
        // honesty discipline.
        out.push({
          role: "user",
          content: `[Summary of earlier conversation — generated, not verbatim]\n${summary}`,
        });
      } else {
        out.push({
          role: "user",
          content: `[${dropped} earlier message${dropped === 1 ? "" : "s"} omitted to fit the context window]`,
        });
      }
    }
  }

  const tokens = out.reduce((n, m) => n + costOf(m), 0) + toolsTokens;
  return {
    messages: out,
    dropped,
    tokens,
    compacted,
    overflow: systemTokens + toolsTokens > numCtx - numPredict,
    summarized,
  };
}
