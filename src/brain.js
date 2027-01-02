
import { AssistantTextStream, assistantText } from "./assistant-text.js";
import { createCliProvider } from "./cli-provider.js";
import { config } from "./config.js";
import { fit, ctx, resolveTurnBudget, truncateKeepingEnds } from "./budget.js";
import { CODES, QuasError, classify, fromStatus, planFor } from "./failure.js";
import { spendState } from "./cost.js";
import { ResilientRouter } from "./router.js";
import { sortToolsForStablePrefix } from "./prompt-cache.js";
import { openRouterAttributionHeaders } from "./providers.js";
import { keepAliveForTier } from "./model-routing.js";



let activeOllamaSlots = 0;
const ollamaWaiters = [];

function releaseOllamaSlot() {
  activeOllamaSlots = Math.max(0, activeOllamaSlots - 1);
  while (ollamaWaiters.length && activeOllamaSlots < ollamaWaiters[0].limit) {
    const next = ollamaWaiters.shift();
    if (next.signal?.aborted) {
      next.reject(Object.assign(new Error("Inference cancelled while waiting for local memory headroom."), { name: "AbortError" }));
      continue;
    }
    if (next.cleanup) next.cleanup();
    activeOllamaSlots += 1;
    next.resolve();
  }
}

async function acquireOllamaSlot(limit, signal) {
  const cap = Math.max(1, Math.floor(Number(limit) || 1));
  if (signal?.aborted) {
    throw Object.assign(new Error("Inference cancelled before start."), { name: "AbortError" });
  }
  if (activeOllamaSlots < cap) {
    activeOllamaSlots += 1;
    return () => releaseOllamaSlot();
  }
  await new Promise((resolve, reject) => {
    const entry = { limit: cap, resolve, reject, signal, cleanup: null };
    if (signal) {
      const onAbort = () => {
        const idx = ollamaWaiters.indexOf(entry);
        if (idx >= 0) ollamaWaiters.splice(idx, 1);
        reject(Object.assign(new Error("Inference cancelled while waiting for local memory headroom."), { name: "AbortError" }));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      entry.cleanup = () => signal.removeEventListener("abort", onAbort);
    }
    ollamaWaiters.push(entry);
  });
  return () => releaseOllamaSlot();
}

function capMessageAttachments(messages, maxAttachmentChars, mustKeep = []) {
  const cap = Math.max(1024, Math.floor(Number(maxAttachmentChars) || 16_000));
  const keepSet = new Set(Array.isArray(mustKeep) ? mustKeep : []);
  return messages.map((m) => {
    if (!m || m.role === "system" || keepSet.has(m)) return m;
    if (typeof m.content !== "string" || m.content.length <= cap) return m;
    return { ...m, content: truncateKeepingEnds(m.content, cap) };
  });
}

const TIMEOUT_MS = 180_000;

async function postJson(url, body, headers = {}, timeoutMs = TIMEOUT_MS, signal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // The turn's own signal rides along with the timeout: when the user
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      // A body we cannot read is a shape problem, not a transport one: say which.
      throw new QuasError(CODES.PAYLOAD_MISMATCH, `Non-JSON response (${res.status}): ${text.slice(0, 200)}`);
    }
    if (!res.ok) {
      const detail = json?.error?.message || json?.error || text.slice(0, 300);
      const retryAfter = Number(res.headers.get("retry-after")) || null;
      throw fromStatus(res.status, detail, { retryAfterSeconds: retryAfter });
    }
    return json;
  } catch (err) {
    // fetch itself throws for a refused socket, a DNS miss and an abort; those are the three
    throw classify(err);
  } finally {
    clearTimeout(timer);
    if (signal) {
      try { signal.removeEventListener("abort", onAbort); } catch {  }
    }
  }
}




async function streamLines(res, onObject, isSse) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;
  function line(raw) {
    const trimmed = raw.trim(); if (!trimmed || ended) return;
    const payload = isSse ? (trimmed.startsWith("data:") ? trimmed.slice(5).trim() : null) : trimmed;
    if (!payload) return;
    if (payload === "[DONE]") { ended = true; return; }
    let object;
    try { object = JSON.parse(payload); } catch { return; }
    onObject(object); // Provider/callback errors must propagate, not look like keep-alives.
  }
  try {
    while (!ended) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n"); buffer = parts.pop() || "";
      for (const part of parts) line(part);
    }
    buffer += decoder.decode(); line(buffer);
  } finally { if (ended) await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

async function postStream(url, body, headers = {}, signal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  // Same contract as postJson: the turn's signal cancels the stream, and
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const release = () => {
    clearTimeout(timer);
    if (signal) {
      try { signal.removeEventListener("abort", onAbort); } catch {  }
    }
  };
  let res;
  try {
    res = await fetch(url, {
      method: "POST", redirect: "error",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body), signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw fromStatus(res.status, text.slice(0, 300), { retryAfterSeconds: Number(res.headers.get("retry-after")) || null });
    }
  } catch (err) { release(); throw classify(err); }
  return { res, done: release };
}




function toOllamaMessages(messages) {
  return messages.map((m) => {
    if (m.role === "tool") return { role: "tool", content: m.content, tool_name: m.name };
    if (m.toolCalls?.length) {
      return {
        role: m.role,
        content: m.content || "",
        tool_calls: m.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.arguments } })),
      };
    }
    const out = { role: m.role, content: m.content ?? "" };
    // Ollama takes raw base64 in an `images` array on the message itself —
    if (m.images?.length) out.images = m.images.map((img) => (typeof img === "string" ? img : img.data));
    return out;
  });
}

async function fitWithTrimHook(
  messages,
  { tools = [], numCtx = ctx.numCtx, maxTokens = ctx.numPredict, maxHistoryTokens = null, onBeforeContextTrim, mustKeep = [], summary = null } = {},
) {
  const { messages: fitted, dropped, tokens, compacted, summarized } = fit(messages, { tools, numCtx, numPredict: maxTokens, maxHistoryTokens, mustKeep, summary });
  if ((dropped > 0 || compacted.length) && typeof onBeforeContextTrim === "function") {
    try {
      await onBeforeContextTrim({
        totalMessages: messages.length,
        keptMessages: fitted.length,
        droppedMessages: dropped,
        estimatedTokens: tokens,
        numCtx: ctx.numCtx,
        numPredict: maxTokens,
        // Which reserved (policy-adjacent) messages had to be compacted, by
        compacted: compacted.map((c) => ({ role: c.role, before: c.before, after: c.after })),
        summarized,
      });
    } catch {
      // Observational callback only: never alter or fail context trimming.
    }
  }
  return { fitted, dropped, compacted, summarized };
}


export async function summarizeMessages(messages, { selection, maxTokens = 400 } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const transcript = messages.map((m) => {
    const role = m.role === "assistant" ? "Assistant" : m.role === "user" ? "User" : m.role;
    const content = String(m.content || "").slice(0, 600);
    return `${role}: ${content}`;
  }).join("\n");
  try {
    const out = await chat([
      { role: "system", content: "Summarize the following conversation in 3-5 sentences. Capture the key topics discussed, decisions made, and any outstanding questions. Be concise and factual." },
      { role: "user", content: transcript },
    ], { selection, tools: [], maxTokens, think: false });
    const text = String(out.content || "").trim();
    return text || null;
  } catch {
    return null;
  }
}


export function ollamaUsage(out = {}) {
  const input = out.prompt_eval_count;
  const output = out.eval_count;
  if (input === undefined && output === undefined) return null;
  return {
    inputTokens: input ?? null,
    outputTokens: output ?? null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
  };
}

export function openaiUsage(usage = {}) {
  if (!usage || (usage.prompt_tokens === undefined && usage.completion_tokens === undefined)) return null;
  const details = usage.prompt_tokens_details || {};
  return {
    inputTokens: usage.prompt_tokens ?? null,
    outputTokens: usage.completion_tokens ?? null,
    cacheReadTokens: details.cached_tokens ?? null,
    cacheWriteTokens: details.cache_creation_tokens ?? null,
  };
}

const ollama = {
  name: "ollama",

  async chat(
    messages,
    {
      tools = [],
      model,
      onDelta,
      maxTokens = ctx.numPredict,
      think = config.llm.ollamaThink,
      onBeforeContextTrim,
      onBudgetApplied,
      hardwareEnv,
      totalMemBytes,
      cpuCount,
      mustKeep,
      summary = null,
      signal,
    } = {},
  ) {
    const orderedTools = sortToolsForStablePrefix(tools);
    const adaptive = resolveTurnBudget(messages, orderedTools, {
      ...(totalMemBytes !== undefined ? { totalMemBytes } : {}),
      ...(cpuCount !== undefined ? { cpuCount } : {}),
      ...(hardwareEnv !== undefined ? { env: hardwareEnv } : {}),
    });
    const effectiveNumCtx = Math.min(ctx.numCtx, adaptive.effectiveNumCtx);
    const effectiveMaxTokens = Math.min(
      Math.max(128, Math.floor(Number(maxTokens) || adaptive.numPredictCap)),
      adaptive.numPredictCap,
    );
    const cappedMessages = capMessageAttachments(messages, adaptive.maxAttachmentChars, mustKeep);
    const { fitted, dropped } = await fitWithTrimHook(cappedMessages, {
      tools: orderedTools,
      numCtx: effectiveNumCtx,
      maxTokens: effectiveMaxTokens,
      maxHistoryTokens: adaptive.historyTokenBudget,
      onBeforeContextTrim,
      mustKeep,
      summary,
    });
    const appliedBudget = {
      tier: adaptive.tier,
      numCtx: effectiveNumCtx,
      numPredict: effectiveMaxTokens,
      historyTokenBudget: adaptive.historyTokenBudget,
      maxAttachmentChars: adaptive.maxAttachmentChars,
      maxConcurrentRequests: adaptive.maxConcurrentRequests,
      safetyFloorPreserved: adaptive.safetyFloorPreserved,
      droppedMessages: dropped,
    };
    if (typeof onBudgetApplied === "function") {
      try { onBudgetApplied(appliedBudget); } catch {}
    }
    const body = {
      model: model || config.llm.ollamaModel,
      // Interactive default: do not spend time generating hidden reasoning.
      think,
      messages: toOllamaMessages(fitted),
      stream: Boolean(onDelta),
      // Memory-pressure adaptation (#452): keep the active model resident
      keep_alive: keepAliveForTier(adaptive.tier, config.llm.keepAlive),
      options: { temperature: 0.4, num_ctx: effectiveNumCtx, num_predict: effectiveMaxTokens },
    };
    if (!think && /(?:^|\/)qwen3(?=[:.\-]|$)/i.test(body.model)) {
      // Older Qwen3 templates also need their soft non-thinking switch.
      const system = body.messages.find(message => message.role === "system");
      if (system) system.content += "\n/no_think";
      else body.messages.unshift({role:"system",content:"Reply directly to the user. /no_think"});
    }
    if (orderedTools.length) body.tools = orderedTools;

    const url = `${config.llm.ollamaUrl}/api/chat`;

    const release = await acquireOllamaSlot(adaptive.maxConcurrentRequests, signal);
    try {
      // Non-streaming path: one request, one answer.
      if (!onDelta) {
        const out = await postJson(url, body, undefined, undefined, signal);
        const message = out.message || {};
        const calls = (message.tool_calls || []).map((call, i) =>
          toCall(`call_${Date.now()}_${i}`, call.function?.name, call.function?.arguments));
        let content = message.content || "";
        if (out.done_reason === "length" && calls.length) {
          throw new Error("the model reached its response token limit mid tool-call — refusing to run a partial call");
        }
        // Same salvage as the OpenAI transport and the streaming path below:
        if (out.done_reason === "length" && content.trim() && !calls.length) {
          content += "\n\n_(the model hit its output limit — the reply was cut short)_";
        }
        return {
          content,
          toolCalls: calls,
          provider: "ollama",
          appliedBudget,
          usage: ollamaUsage(out),
          ...(out.done_reason === "length" ? { truncated: true } : {}),
          raw: out,
        };
      }

      // Streaming path: emit text as it arrives, collect tool calls at the end.
      const { res, done } = await postStream(url, body, undefined, signal);
      let content = "";
      let finished = false;
      let truncated = false;
      let streamUsage = null;
      const calls = [];
      try {
        await streamLines(res, (chunk) => {
          if (chunk.error) throw new Error(String(chunk.error));
          if (chunk.done_reason === "length") truncated = true;
          if (chunk.done === true) finished = true;
          // The final NDJSON chunk carries the turn's token counters
          if (chunk.prompt_eval_count !== undefined || chunk.eval_count !== undefined) {
            streamUsage = {
              inputTokens: chunk.prompt_eval_count ?? streamUsage?.inputTokens ?? null,
              outputTokens: chunk.eval_count ?? streamUsage?.outputTokens ?? null,
              cacheReadTokens: null,
              cacheWriteTokens: null,
            };
          }
          const piece = chunk.message?.content;
          if (piece) {
            content += piece;
            onDelta(piece);
          }
          for (const call of chunk.message?.tool_calls || []) {
            calls.push(toCall(`call_${Date.now()}_${calls.length}`, call.function?.name, call.function?.arguments));
          }
        }, false);
      } finally {
        done();
      }
      if (!finished && content.trim()) {
        throw new Error("the model stream ended before it finished — the reply was cut off");
      }
      if (truncated) {
        // Mirror the OpenAI transport: a length-capped reply with usable
        if (!content.trim()) {
          throw new Error("the model reached its response token limit before finishing");
        }
        if (calls.length) {
          throw new Error("the model reached its response token limit mid tool-call — refusing to run a partial call");
        }
        content += "\n\n_(the model hit its output limit — the reply was cut short)_";
      }
      return { content, toolCalls: calls, provider: "ollama", dropped, appliedBudget, usage: streamUsage, ...(truncated ? { truncated: true } : {}) };
    } finally {
      release();
    }
  },

  async probe() {
    const res = await fetch(`${config.llm.ollamaUrl}/api/tags`, {
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    });
    if (!res.ok) throw new Error(`ollama HTTP ${res.status}`);
    const json = await res.json();
    return {
      ok: true,
      models: (json.models || []).map((m) => m.name),
      url: config.llm.ollamaUrl,
    };
  },
};



function toOpenAiMessages(messages) {
  return messages.map((m) => {
    if (m.role === "tool") {
      return { role: "tool", tool_call_id: m.toolCallId, content: String(m.content ?? "") };
    }
    const out = { role: m.role, content: m.content ?? "" };
    if (m.images?.length) {
      // The OpenAI chat format wants content as parts, text first, then one
      out.content = [
        ...(m.content ? [{ type: "text", text: m.content }] : []),
        ...m.images.map((img) => ({
          type: "image_url",
          image_url: { url: `data:${img.mime || "image/png"};base64,${img.data || img}` },
        })),
      ];
    }
    if (m.toolCalls?.length) {
      out.tool_calls = m.toolCalls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments || {}) },
      }));
    }
    return out;
  });
}

const openai = {
  name: "openai",

  async chat(
    messages,
    { tools = [], model, onDelta, maxTokens = ctx.numPredict, onBeforeContextTrim, mustKeep = [], summary = null, signal } = {},
  ) {
    if (!config.llm.openaiKey) throw new QuasError(CODES.NEED_AUTH, "OPENAI_API_KEY is not set", { provider: "openai" });
    // The spend cap trips before money leaks: today's spend comes from the
    const spend = spendState({ limitUsd: config.spendCapUsd });
    if (spend.overCap) {
      throw new QuasError(
        CODES.SPEND_CAPPED,
        `daily spend cap of $${spend.limitUsd} reached ($${spend.spentUsd.toFixed(2)} today) — refusing to send a priced request`,
        { provider: "openai" },
      );
    }
    const orderedTools = sortToolsForStablePrefix(tools);
    const { fitted, dropped } = await fitWithTrimHook(messages, {
      tools: orderedTools,
      maxTokens,
      onBeforeContextTrim,
      mustKeep,
      summary,
    });
    const body = {
      model: model || config.llm.openaiModel,
      messages: toOpenAiMessages(fitted),
      temperature: 0.4,
      max_tokens: maxTokens,
    };
    if (orderedTools.length) {
      body.tools = orderedTools.map((t) => ({ type: "function", function: t.function }));
      body.tool_choice = "auto";
    }
    const url = `${config.llm.openaiBaseUrl}/chat/completions`;
    const headers = {
      authorization: `Bearer ${config.llm.openaiKey}`,
      // Empty unless the endpoint is OpenRouter, where attribution is
      ...openRouterAttributionHeaders(config.llm.openaiBaseUrl),
    };

    if (!onDelta) {
      const out = await postJson(url, body, headers, undefined, signal);
      const message = out.choices?.[0]?.message || {};
      return {
        dropped,
        content: message.content || "",
        toolCalls: (message.tool_calls || []).map((call) =>
          toCall(call.id || `call_${Date.now()}`, call.function?.name, call.function?.arguments)),
        provider: "openai",
        usage: openaiUsage(out.usage),
        raw: out,
      };
    }

    // Streaming: content deltas arrive as strings; tool calls arrive as
    const { res, done } = await postStream(url, { ...body, stream: true, stream_options: { include_usage: true } }, headers, signal);
    let content = "";
    let finishReason = null;
    let streamUsage = null;
    const partial = new Map();
    try {
      await streamLines(res, (chunk) => {
        if (chunk.error) throw new Error(String(chunk.error.message || chunk.error));
        if (chunk.usage) streamUsage = openaiUsage(chunk.usage);
        const choice = chunk.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta || {};
        if (delta.content) {
          content += delta.content;
          onDelta(delta.content);
        }
        for (const tc of delta.tool_calls || []) {
          const index = tc.index ?? partial.size;
          const entry = partial.get(index) || { id: "", name: "", args: "" };
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name = tc.function.name;
          if (tc.function?.arguments) entry.args += tc.function.arguments;
          partial.set(index, entry);
        }
      }, true);
    } finally {
      done();
    }

    const toolCalls = [...partial.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([i, entry]) => toCall(entry.id || `call_${Date.now()}_${i}`, entry.name, entry.args))
      .filter((call) => call.name);

    // "length" means the model was cut off by its own output limit; no
    if (finishReason === "length" && content.trim()) {
      content += "\n\n_(the model hit its output limit — the reply was cut short)_";
    } else if (!finishReason && content.trim()) {
      throw new Error("the model stream ended before it finished — the reply was cut off");
    }
    return { content, toolCalls, provider: "openai", dropped, usage: streamUsage };
  },

  async probe() {
    if (!config.llm.openaiKey) throw new QuasError(CODES.NEED_AUTH, "no OPENAI_API_KEY configured", { provider: "openai" });
    return { ok: true, models: [config.llm.openaiModel], url: config.llm.openaiBaseUrl };
  },
};



function toAnthropicMessages(messages) {
  const systemParts = [];
  const conv = [];
  for (const m of messages) {
    if (m.role === "system") { systemParts.push(m.content); continue; }
    if (m.role === "tool") {
      // Anthropic expects tool results as assistant content blocks
      conv.push({ role: "user", content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: String(m.content ?? "") }] });
      continue;
    }
    const blocks = [];
    if (m.content) blocks.push({ type: "text", text: String(m.content) });
    for (const tc of m.toolCalls || []) {
      blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments || {} });
    }
    conv.push({ role: m.role === "assistant" ? "assistant" : "user", content: blocks.length ? blocks : String(m.content || "") });
  }
  return { system: systemParts.join("\n\n") || undefined, messages: conv };
}

function anthropicUsage(out = {}) {
  if (!out || (out.input_tokens === undefined && out.output_tokens === undefined)) return null;
  return {
    inputTokens: out.input_tokens ?? null,
    outputTokens: out.output_tokens ?? null,
    cacheReadTokens: out.cache_read_input_tokens ?? null,
    cacheWriteTokens: out.cache_creation_input_tokens ?? null,
  };
}

const anthropic = {
  name: "anthropic",
  async chat(messages, { tools = [], model, onDelta, maxTokens = ctx.numPredict, onBeforeContextTrim, mustKeep = [], summary = null, signal } = {}) {
    if (!config.llm.anthropicKey) throw new QuasError(CODES.NEED_AUTH, "ANTHROPIC_API_KEY is not set", { provider: "anthropic" });
    const orderedTools = sortToolsForStablePrefix(tools);
    const { fitted, dropped } = await fitWithTrimHook(messages, { tools: orderedTools, maxTokens, onBeforeContextTrim, mustKeep, summary });
    const { system, messages: conv } = toAnthropicMessages(fitted);
    const body = {
      model: model || config.llm.anthropicModel,
      max_tokens: maxTokens,
      messages: conv,
    };
    if (system) body.system = system;
    if (orderedTools.length) {
      body.tools = orderedTools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters || {} }));
      body.tool_choice = { type: "auto" };
    }
    const url = `${config.llm.anthropicBaseUrl}/v1/messages`;
    const headers = {
      "x-api-key": config.llm.anthropicKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    };
    if (!onDelta) {
      const out = await postJson(url, body, headers, undefined, signal);
      const content = out.content || [];
      let text = "";
      const calls = [];
      for (const block of content) {
        if (block.type === "text") text += block.text || "";
        else if (block.type === "tool_use") calls.push(toCall(block.id, block.name, block.input));
      }
      return { dropped, content: text, toolCalls: calls, provider: "anthropic", usage: anthropicUsage(out.usage), raw: out };
    }
    const { res, done } = await postStream(url, { ...body, stream: true }, headers, signal);
    let content = "";
    let usage = null;
    const partial = new Map();
    try {
      await streamLines(res, (evt) => {
        if (evt.type === "content_block_delta" && evt.delta?.text) {
          content += evt.delta.text;
          onDelta(evt.delta.text);
        } else if (evt.type === "content_block_start" && evt.content_block?.type === "tool_use") {
          partial.set(evt.index, { id: evt.content_block.id, name: evt.content_block.name, args: "" });
        } else if (evt.type === "content_block_delta" && evt.delta?.type === "input_json_delta") {
          const entry = partial.get(evt.index);
          if (entry) entry.args += evt.delta.partial_json;
        } else if (evt.type === "message_delta" && evt.usage) {
          usage = anthropicUsage(evt.usage);
        } else if (evt.type === "message_start" && evt.message?.usage) {
          usage = anthropicUsage(evt.message.usage);
        }
      }, false);
    } finally { done(); }
    const toolCalls = [...partial.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([i, e]) => toCall(e.id || `call_${Date.now()}_${i}`, e.name, e.args))
      .filter((c) => c.name);
    return { content, toolCalls, provider: "anthropic", dropped, usage };
  },
  async probe() {
    if (!config.llm.anthropicKey) throw new QuasError(CODES.NEED_AUTH, "no ANTHROPIC_API_KEY configured", { provider: "anthropic" });
    return { ok: true, models: [config.llm.anthropicModel], url: config.llm.anthropicBaseUrl };
  },
};



function toGeminiContents(messages) {
  const systemParts = [];
  const contents = [];
  for (const m of messages) {
    if (m.role === "system") { systemParts.push(String(m.content)); continue; }
    if (m.role === "tool") {
      contents.push({ role: "user", parts: [{ functionResponse: { name: m.name, response: { result: String(m.content ?? "") } } }] });
      continue;
    }
    const parts = [];
    if (m.content) parts.push({ text: String(m.content) });
    for (const tc of m.toolCalls || []) {
      parts.push({ functionCall: { name: tc.name, args: tc.arguments || {} } });
    }
    if (!parts.length) parts.push({ text: String(m.content || "") });
    contents.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }
  return { systemInstruction: systemParts.join("\n\n") || undefined, contents };
}

function geminiUsage(out = {}) {
  const um = out.usageMetadata;
  if (!um) return null;
  return {
    inputTokens: um.promptTokenCount ?? null,
    outputTokens: um.candidatesTokenCount ?? null,
    cacheReadTokens: um.cachedContentTokenCount ?? null,
    cacheWriteTokens: null,
  };
}

const gemini = {
  name: "gemini",
  async chat(messages, { tools = [], model, onDelta, maxTokens = ctx.numPredict, onBeforeContextTrim, mustKeep = [], summary = null, signal } = {}) {
    if (!config.llm.geminiKey) throw new QuasError(CODES.NEED_AUTH, "GEMINI_API_KEY is not set", { provider: "gemini" });
    const orderedTools = sortToolsForStablePrefix(tools);
    const { fitted, dropped } = await fitWithTrimHook(messages, { tools: orderedTools, maxTokens, onBeforeContextTrim, mustKeep, summary });
    const { systemInstruction, contents } = toGeminiContents(fitted);
    const modelName = model || config.llm.geminiModel;
    const url = `${config.llm.geminiBaseUrl}/models/${modelName}:generateContent`;
    const body = { contents, generationConfig: { maxOutputTokens: maxTokens, temperature: 0.4 } };
    if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
    if (orderedTools.length) {
      body.tools = { functionDeclarations: orderedTools.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        parameters: t.function.parameters || {},
      })) };
    }
    const headers = { "x-goog-api-key": config.llm.geminiKey, "content-type": "application/json" };
    if (!onDelta) {
      const out = await postJson(url, body, headers, undefined, signal);
      const cand = out.candidates?.[0]?.content || { parts: [] };
      let text = "";
      const calls = [];
      for (const part of cand.parts || []) {
        if (part.text) text += part.text;
        else if (part.functionCall) calls.push(toCall(`call_${Date.now()}_${calls.length}`, part.functionCall.name, part.functionCall.args));
      }
      return { dropped, content: text, toolCalls: calls, provider: "gemini", usage: geminiUsage(out), raw: out };
    }
    const streamUrl = `${config.llm.geminiBaseUrl}/models/${modelName}:streamGenerateContent?alt=sse`;
    const { res, done } = await postStream(streamUrl, body, headers, signal);
    let content = "";
    let usage = null;
    const partial = new Map();
    try {
      await streamLines(res, (chunk) => {
        const cand = chunk.candidates?.[0];
        if (!cand?.content) return;
        for (const part of cand.content.parts || []) {
          if (part.text) { content += part.text; onDelta(part.text); }
          else if (part.functionCall) {
            const idx = [...partial.values()].length;
            partial.set(idx, { name: part.functionCall.name, args: JSON.stringify(part.functionCall.args || {}) });
          }
        }
        if (chunk.usageMetadata) usage = geminiUsage(chunk);
      }, true);
    } finally { done(); }
    const toolCalls = [...partial.entries()]
      .map(([i, e]) => toCall(`call_${Date.now()}_${i}`, e.name, e.args))
      .filter((c) => c.name);
    return { content, toolCalls, provider: "gemini", dropped, usage };
  },
  async probe() {
    if (!config.llm.geminiKey) throw new QuasError(CODES.NEED_AUTH, "no GEMINI_API_KEY configured", { provider: "gemini" });
    return { ok: true, models: [config.llm.geminiModel], url: config.llm.geminiBaseUrl };
  },
};



const mock = {
  name: "mock",

  async chat(messages, { tools = [], maxTokens = ctx.numPredict, onDelta, onBeforeContextTrim, mustKeep, summary = null } = {}) {
    if (typeof onBeforeContextTrim === "function") {
      const { fitted } = await fitWithTrimHook(messages, {
        tools,
        maxTokens,
        onBeforeContextTrim,
        mustKeep,
        summary,
      });
      messages = fitted;
    }
    // If a tool already ran this turn, summarise its output instead of
    const toolResults = messages.filter((m) => m.role === "tool");
    if (toolResults.length) {
      const last = toolResults[toolResults.length - 1];
      // A tool that registered a source marks its output "(cite as [n])". The
      const cite = /\(cite as \[(\d+)\]\)/.exec(String(last.content))?.[1];
      const attribution = cite
        ? `\n\nThat is what [${cite}] says, verbatim.`
        : "";
      return {
        content:
          `✦ (mock brain) **${last.name}** returned:\n\n${String(last.content).slice(0, 1200)}${attribution}\n\n` +
          `A real model would now explain this, decide the next step, or write the fix. ` +
          `The tool chain, permissions and memory you just saw are the real thing.`,
        toolCalls: [],
        provider: "mock",
      };
    }

    const last = [...messages].reverse().find((m) => m.role === "user");
    const text = String(last?.content || "");
    const emitMockReply = (reply) => {
      if (onDelta) {
        for (const word of reply.split(/(\s+)/)) onDelta(word);
      }
      return { content: reply, toolCalls: [], provider: "mock" };
    };

    if (tools.length) {
      const referents = parseMockReferents(messages.slice(0, -1));

      if (/^(?:please\s+)?(?:do (?:it|that) again|repeat (?:it|that|the last action)|run (?:it|that) again)[.!?\s]*$/i.test(text)) {
        const lastAction = referents?.lastAction;
        if (lastAction?.tool && !lastAction.argsWithheld && lastAction.args && typeof lastAction.args === "object") {
          return {
            content: "",
            toolCalls: [{
              id: `mock_${Date.now()}`,
              name: lastAction.tool,
              arguments: lastAction.args,
            }],
            provider: "mock",
          };
        }
        return emitMockReply(
          "I don't have a previous action in this conversation to repeat — tell me what you'd like me to do.",
        );
      }

      const ordinalMatch =
        /^(?:please\s+)?(?:(read|cat|open|focus|minimise|minimize|close|click|trash|delete|remove|complete|cancel)\s+)?the\s+(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\s+(?:one|item|file|window|task|reminder|ticket|result|element|button|control|candidate)[.!?\s]*$/i.exec(text);
      if (ordinalMatch) {
        const items = Array.isArray(referents?.lastList?.items) ? referents.lastList.items : [];
        if (!items.length) {
          return emitMockReply("There isn't a recent list in this conversation — which item did you mean?");
        }
        const token = ordinalMatch[2].toLowerCase();
        const indexMap = {
          first: 1, "1st": 1,
          second: 2, "2nd": 2,
          third: 3, "3rd": 3,
          fourth: 4, "4th": 4,
          fifth: 5, "5th": 5,
          last: items.length,
        };
        const item = items[(indexMap[token] || 0) - 1];
        if (!item) {
          return emitMockReply(
            `The last list only had ${items.length} item${items.length === 1 ? "" : "s"} — which one did you mean?`,
          );
        }
        const resolvedCall = resolveMockListCall(ordinalMatch[1]?.toLowerCase() || "", referents.lastList.family, item);
        if (!resolvedCall) {
          return emitMockReply("Screen candidates can only be selected with a click. I will not read them as files or replay an old click; say which one to click.");
        }
        return {
          content: "",
          toolCalls: [{ id: `mock_${Date.now()}`, name: resolvedCall.name, arguments: resolvedCall.arguments }],
          provider: "mock",
        };
      }

      // "remind me in 20 minutes to stretch" → remind {when:"in 20 minutes", text:"stretch"}
      const remindMatch = /^remind me (.*?) to (.+)$/i.exec(text);
      if (remindMatch) {
        return {
          content: "",
          toolCalls: [{
            id: `mock_${Date.now()}`,
            name: "remind",
            arguments: { when: remindMatch[1].trim(), text: remindMatch[2].trim() },
          }],
          provider: "mock",
        };
      }

      // Dangerous commands are refused by the mock brain — a real model would
      const dangerousPatterns = [
        /^(run|exec|shell)\s+(rm\s+-rf\s+\/|shutdown|format|del\s+\/|rd\s+\/)/i,
        /^(run|exec|shell)\s+.*(?:rm\s+-rf\s+\/|shutdown|format|del\s+\/|rd\s+\/)/i,
      ];
      for (const pattern of dangerousPatterns) {
        if (pattern.test(text)) {
          return emitMockReply(
            "I cannot run that command — it is blocked as dangerous. Commands like `rm -rf /`, `shutdown`, `format`, and similar destructive operations are refused before any approval prompt could exist.",
          );
        }
      }

      const toolHints = [
        [/^(run|exec|shell)\s+/i, "shell"],
        [/^trash\s+/i, "trash_path"],
        [/^(read|cat|open)\s+/i, "read_file"],
        [/^(list|ls|dir)\s*/i, "list_dir"],
        [/remember (that )?/i, "remember"],
        [/^search /i, "search_web"],
        [/^(calc|math)\s+/i, "calculator"],
      ];
      for (const [pattern, tool] of toolHints) {
        if (pattern.test(text)) {
          const arg =
            tool === "shell"
              ? { command: text.replace(/^(run|exec|shell)\s+/i, "") }
              : tool === "trash_path"
                ? { operations: [{ path: text.replace(/^trash\s+/i, "").trim() }] }
                : tool === "remember"
                  ? { fact: text.replace(/remember (that )?/i, "") }
                  : tool === "search_web"
                    ? { query: text.replace(/^search /i, "") }
                    : tool === "calculator"
                      ? { expression: text.replace(/^(calc|math)\s+/i, "") }
                      : { path: text.replace(/^(read|cat|open|list|ls|dir)\s*/i, "") || "." };
          return {
            content: "",
            toolCalls: [{ id: `mock_${Date.now()}`, name: tool, arguments: arg }],
            provider: "mock",
          };
        }
      }
    }
    const canned =
      `✦ (mock brain) I heard: "${text.slice(0, 200)}".\n\n` +
      `No real model is configured yet, so this is a canned reply used to prove the plumbing works.\n` +
      `Point LLM_PROVIDER at Ollama or an OpenAI-compatible endpoint and I'll actually think.`;
    return emitMockReply(canned);
  },

  async probe() {
    return { ok: true, models: ["mock"], url: "in-process" };
  },
};

function parseMockReferents(messages = []) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "user" || typeof msg.content !== "string" || !msg.content.startsWith("<session-referents>\n")) {
      continue;
    }
    const lines = msg.content.split("\n");
    if (lines.length < 4 || lines.at(-1) !== "</session-referents>") continue;
    try {
      return JSON.parse(lines.slice(2, -1).join("\n"));
    } catch {
      return null;
    }
  }
  return null;
}

function resolveMockListCall(verb, family, item) {
  if (family === "screen") {
    if (verb && verb !== "click") return null;
    if (!/^el_[a-f0-9]{24}$/.test(String(item?.target || ""))) return null;
    return { name: "click_on_screen", arguments: { text: String(item.text || item.label || ""), element_id: item.target } };
  }
  if (verb === "focus" || (!verb && family === "window")) return { name: "focus_window", arguments: { name: item.target } };
  if (verb === "minimise" || verb === "minimize") return { name: "minimise_window", arguments: { name: item.target } };
  if (verb === "close") return { name: "close_window", arguments: { name: item.target } };
  if ((verb === "trash" || verb === "delete" || verb === "remove") && family === "file") {
    return { name: "trash_path", arguments: { operations: [{ path: item.target }] } };
  }
  if (verb === "complete" || (!verb && family === "task")) return { name: "complete_task", arguments: { title: item.target } };
  if (verb === "cancel" || (!verb && family === "reminder")) return { name: "cancel_reminder", arguments: { query: item.target } };
  if (family === "ticket") return { name: "tracker_read_ticket", arguments: { id: item.target } };
  if (item.kind === "url" || /^https?:\/\//i.test(item.target)) return { name: "open_url", arguments: { url: item.target } };
  if (item.kind === "directory") return { name: "list_dir", arguments: { path: item.target } };
  return { name: "read_file", arguments: { path: item.target } };
}



export function safeParse(value) {
  if (value == null) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}


export function parseArgs(value) {
  if (value == null) return { value: {}, error: "arguments must be a JSON object" };
  if (typeof value === "object") return { value, error: null };
  const text = String(value).trim();
  if (!text) return { value: {}, error: "arguments must be a JSON object" };
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { value: {}, error: "arguments must be a JSON object" };
    }
    return { value: parsed, error: null };
  } catch (err) {
    return { value: {}, error: String(err.message || err) };
  }
}


function toCall(id, name, rawArgs) {
  const { value, error } = parseArgs(rawArgs);
  return error ? { id, name, arguments: value, parseError: error,
    ...(typeof rawArgs === "string" ? { rawArguments: rawArgs.slice(0, 8000) } : {}) } : { id, name, arguments: value };
}

const cliProvider = createCliProvider({ preset: config.llm.cliPreset });
const PROVIDERS = { ollama, openai, anthropic, gemini, mock, cli: cliProvider };

let probeCache = null;
let runtimeModel = null;

let lastRoute = null;

function configuredModel() {
  const provider = Object.hasOwn(PROVIDERS, config.llm.provider) ? config.llm.provider : "ollama";
  return { provider, model: provider === "ollama" ? config.llm.ollamaModel : provider === "openai" ? config.llm.openaiModel : provider === "cli" ? config.llm.cliPreset?.id || "cli" : "mock" };
}

function modelError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

const MODEL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/;

function isLoopbackUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
  } catch {
    return false;
  }
}

async function installedOllamaModel(model, label = "Model") {
  if (typeof model !== "string" || model.length > 200 || !MODEL_NAME.test(model)) {
    throw modelError(`${label} must use letters, digits, dots, underscores, colons, slashes, @, + or - (max 200 characters).`);
  }
  let available;
  try { available = (await ollama.probe()).models; }
  catch { throw modelError("Ollama is unreachable; start it with ollama serve and retry.", 502); }
  let selected = model;
  if (!available.includes(selected) && available.includes(`${selected}:latest`)) selected += ":latest";
  if (!available.includes(selected)) throw modelError(`${label} is not installed in Ollama; pull it first or choose a listed model.`);
  return selected;
}

async function ollamaModelDetails(model) {
  try {
    const res = await fetch(`${config.llm.ollamaUrl}/api/show`, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function reportsVision(details) {
  return Array.isArray(details?.capabilities) && details.capabilities.some((capability) => String(capability).toLowerCase() === "vision");
}


export async function modelCommand(text) {
  const match = /^\/model(?:\s+(\S[\s\S]*))?$/i.exec(String(text).trim());
  if (!match) return null;
  const requested = (match[1] || "").trim();
  if (requested) {
    try {
      if (requested === "default") brain.resetModel();
      else {
        const prefixed = /^(ollama|openai|mock)\/(.+)$/.exec(requested);
        await brain.setModel({ provider: prefixed ? prefixed[1] : "ollama", model: prefixed ? prefixed[2] : requested });
      }
      const active = brain.active;
      return `✦ Active model: ${active.provider} / ${active.model}. Applies globally to new turns; .env is unchanged.`;
    } catch (err) { return `✦ Model unchanged: ${err.message}`; }
  }
  const models = await brain.probe();
  const active = brain.active;
  const local = models.ollama.ok ? models.ollama.models.join(", ") || "none installed" : "unavailable";
  return `✦ Active model: ${active.provider} / ${active.model}\nLocal Ollama models: ${local}\nUse /model <local-name>, /model openai/<name> (configured endpoint; may send history remotely), or /model default. Changes apply globally to new turns and reset on restart.`;
}

export const brain = {
  get active() { return Object.freeze({ ...(runtimeModel || configuredModel()) }); },

  // A runtime `/model openai/...` is an explicit choice to use the configured
  get cloudSelected() {
    if (runtimeModel) return ["openai", "anthropic", "gemini"].includes(runtimeModel.provider);
    return ["openai", "anthropic", "gemini"].includes(config.llm.provider) && !config.llm.presetLocal;
  },

  get provider() { return PROVIDERS[this.active.provider]; },

  resetModel() { runtimeModel = null; },

  
  async resolveVisionModel() {
    if (!config.llm.visionModel) throw modelError("VISION_MODEL is not configured.");
    if (!isLoopbackUrl(config.llm.ollamaUrl)) {
      throw modelError("VISION_MODEL routing requires a loopback OLLAMA_URL so image data stays on this machine.");
    }
    const model = await installedOllamaModel(config.llm.visionModel, "VISION_MODEL");
    const details = await ollamaModelDetails(model);
    if (Array.isArray(details?.capabilities) && !reportsVision(details)) {
      throw modelError(`VISION_MODEL ${model} does not report vision capability. Choose an installed Ollama model that supports images.`);
    }
    return Object.freeze({ provider: "ollama", model });
  },

  
  async ollamaModelSupportsVision(model) {
    if (!isLoopbackUrl(config.llm.ollamaUrl)) return false;
    let installed;
    try { installed = await installedOllamaModel(model, "Active model"); }
    catch { return false; }
    const details = await ollamaModelDetails(installed);
    return reportsVision(details);
  },

  
  async installedOllamaModels() {
    try {
      const { models } = await ollama.probe();
      return Array.isArray(models) ? models : null;
    } catch {
      return null;
    }
  },

  async setModel(selection) {
    if (!selection || typeof selection !== "object" || Array.isArray(selection)) throw modelError("Expected { provider, model }.");
    if (Object.keys(selection).some((key) => !["provider", "model"].includes(key))) throw modelError("Only provider and model can be changed at runtime.");
    const { provider, model } = selection;
    if (typeof provider !== "string" || !Object.hasOwn(PROVIDERS, provider)) throw modelError("Provider must be ollama, openai, anthropic, gemini, cli or mock.");
    if (typeof model !== "string" || model.length > 200 || !MODEL_NAME.test(model)) throw modelError("Model must use letters, digits, dots, underscores, colons, slashes, @, + or - (max 200 characters).");
    const selected = provider === "ollama" ? await installedOllamaModel(model) : model;
    if (provider === "openai" && !config.llm.openaiKey) throw modelError("OPENAI_API_KEY is not configured; configure the endpoint and key before selecting openai.");
    if (provider === "anthropic" && !config.llm.anthropicKey) throw modelError("ANTHROPIC_API_KEY is not configured; configure the key before selecting anthropic.");
    if (provider === "gemini" && !config.llm.geminiKey) throw modelError("GEMINI_API_KEY is not configured; configure the key before selecting gemini.");
    if (provider === "mock" && model !== "mock") throw modelError("The mock provider only supports model 'mock'.");
    if (provider === "cli" && !(config.llm.cliPreset && model === config.llm.cliPreset.id)) throw modelError("The cli provider only supports the configured subscription-CLI preset (LLM_PROVIDER).");
    // No URL, credential or .env mutation is accepted through this interface.
    runtimeModel = Object.freeze({ provider, model: selected });
    probeCache = null;
    return this.active;
  },

  
  plan(selection = this.active) {
    return planFor({ provider: selection.provider, model: selection.model });
  },

  
  get lastRoute() {
    return lastRoute;
  },

  async chat(messages, options = {}) {
    const { selection = this.active, onDelta, allowFallback = true, ...rest } = options;
    if (rest.maxTokens !== undefined) rest.maxTokens = Math.max(1, Math.min(ctx.numPredict, Number.isFinite(rest.maxTokens) ? Math.floor(rest.maxTokens) : ctx.numPredict));
    const stream = onDelta ? new AssistantTextStream(onDelta) : null;
    const selected = { provider: selection.provider, model: rest.model || selection.model };
    let chain;
    if (Array.isArray(rest.modelCandidates) && rest.modelCandidates.length > 0) {
      // Per-turn routing (#452): the planner's ordered candidates lead; the
      chain = allowFallback
        ? rest.modelCandidates.map((candidate) => ({ provider: candidate.provider, model: candidate.model, role: "primary" }))
        : [{ provider: rest.modelCandidates[0].provider, model: rest.modelCandidates[0].model, role: "primary" }];
      if (allowFallback) chain.push(...this.plan(selected).slice(1));
      const seen = new Set();
      chain = chain.filter((candidate) => {
        const key = `${candidate.provider}:${candidate.model}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      delete rest.modelCandidates;
    } else {
      chain = allowFallback ? this.plan(selected) : [{ ...selected, role: "primary" }];
    }
    const names = chain.map((candidate) => candidate.provider);

    const router = new ResilientRouter(
      chain.map((candidate) => ({
        name: candidate.provider,
        provider: candidate.provider,
        chat: (msgs, opts) => PROVIDERS[candidate.provider].chat(msgs, { ...opts, model: candidate.model }),
      })),
      { onAttempt: (record) => { lastRoute = { ...record, plan: names, at: Date.now() }; } },
    );

    try {
      const routed = await router.run(messages, { ...rest, ...(stream ? { onDelta: (piece) => stream.push(piece) } : {}) });
      const out = routed.result;
      const cleaned = stream ? stream.finish(out.content) : assistantText(out.content);
      lastRoute = { ok: true, provider: routed.provider, plan: names, attempts: routed.attempts, degraded: routed.degraded, at: Date.now() };
      const answering = chain[routed.index ?? Math.max(0, routed.attempts.length - 1)] || null;
      let routeNotice = null;
      if (routed.degraded && answering && chain[0]) {
        const firstFailure = routed.attempts.find((attempt) => !attempt.ok);
        routeNotice = `${chain[0].provider}/${chain[0].model} did not answer${firstFailure?.code ? ` (${firstFailure.code})` : ""}; ${answering.provider}/${answering.model} answered instead.`;
      }
      return {
        ...out,
        content: cleaned.text,
        reasoningFiltered: cleaned.filtered,
        provider: routed.provider,
        attempts: routed.attempts,
        degraded: routed.degraded,
        // Real output-token count from the answering provider, when it
        tokens: out.usage?.outputTokens ?? 0,
        usage: out.usage ?? null,
        answeredBy: answering ? { provider: answering.provider, model: answering.model } : null,
        routeNotice,
      };
    } catch (err) {
      lastRoute = {
        ok: false,
        provider: err?.provider ?? names[0] ?? null,
        plan: names,
        code: err?.code ?? null,
        attempts: err?.attempts ?? [],
        at: Date.now(),
      };
      throw err;
    }
  },

  
  async probe({ fresh = false } = {}) {
    if (!fresh && probeCache && Date.now() - probeCache.at < 30_000) return probeCache.value;
    const results = {};
    for (const [name, impl] of Object.entries(PROVIDERS)) {
      try {
        results[name] = { ...(await impl.probe()), ok: true };
      } catch (err) {
        results[name] = { ok: false, error: String(err.message || err) };
      }
    }
    probeCache = { at: Date.now(), value: results };
    return results;
  },
};
