
import { formatActionPreview } from "./action-preview.js";
import { personaCommand } from "./personas.js";
import { randomUUID } from "node:crypto";
import { opendir } from "node:fs/promises";
import { join, relative } from "node:path";
import { freemem, totalmem, uptime } from "node:os";
import { brain } from "./brain.js";
import { runAgent, answerApproval, pendingApprovalsFor } from "./agent.js";
import { config } from "./config.js";
import { resolveInWorkspace } from "./tools.js";
import { parseWhen, formatClock } from "./timeparse.js";
import { addReminder } from "./store.js";
import { normalizeStages } from "./telemetry.js";
import { validateWakePhrase, parseTimerCommand, formatTimerCountdown, createVoiceProviderRegistry, validateVoiceProviderSelection, buildVoiceSelectionMessage } from "./voice/providers.js";
import { analyzeVoiceAmbiguity, resolveDisambiguationReply, CLARIFICATION_TTL_MS } from "./voice/disambiguate.js";

const SESSION = "desktop-resident";
const APPS = new Map([["calculator", "calculator"], ["calc", "calculator"], ["notepad", "notepad"], ["file explorer", "explorer"], ["explorer", "explorer"]]);
const SITES = new Map([["github", "https://github.com/"], ["youtube", "https://www.youtube.com/"], ["google", "https://www.google.com/"]]);

function stripTrailingPunct(str) {
  let end = str.length;
  while (end > 0) {
    const ch = str[end - 1];
    if (ch !== "." && ch !== "!" && ch !== "?") break;
    end -= 1;
  }
  return end === str.length ? str : str.slice(0, end);
}

export function desktopIntent(input) {
  const trimmed = input.trim();
  const text = /^open https:\/\//i.test(trimmed) ? trimmed : stripTrailingPunct(trimmed);
  if (/^\/persona(?:\s|$)/i.test(text)) return {kind:"persona"};
  const lower = text.toLowerCase();
  if (/^(?:what(?:'s| is) the )?time$/.test(lower) || lower === "what time is it") return { kind: "time" };
  if (["system status", "computer status", "status"].includes(lower)) return { kind: "system" };
  if (["mute", "stop listening", "mute microphone"].includes(lower)) return { kind: "mute" };
  if (["read clipboard", "read my clipboard"].includes(lower)) return { kind: "native", action: "clipboard" };
  const open = /^open (.+)$/i.exec(text);
  if (open) {
    const target = open[1].toLowerCase();
    if (APPS.has(target)) return { kind: "native", action: APPS.get(target) };
    const candidate = SITES.get(target) || open[1];
    try {
      const url = new URL(candidate);
      if (url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2000) return { kind: "native", action: "url", url: url.href };
    } catch {  }
    return { kind: "unsupported-open" };
  }
  const reminder = /^remind me (.+?) to (.+)$/i.exec(text);
  if (reminder) return { kind: "reminder", when: reminder[1], text: reminder[2] };
  const timer = parseTimerCommand(text);
  if (timer) return { kind: "timer", durationMs: timer.durationMs, label: timer.label };
  const find = /^find (?:file )?(.+)$/i.exec(text);
  if (find) return { kind: "find", query: find[1] };
  return { kind: "agent" };
}


export async function findDesktopFiles(query, { roots = config.workspaceRoots, limit = 2000, guard = resolveInWorkspace } = {}) {
  if (!query.trim() || query.length > 120 || /[\\/\x00-\x1f]/.test(query)) return "Use a short filename, not a path.";
  const matches = [];
  let visited = 0;
  const started = Date.now();
  const queue = roots.map((root) => ({ root, path: root, depth: 0 }));
  while (queue.length && visited < limit && Date.now() - started < 1000 && matches.length < 20) {
    const current = queue.shift();
    try {
      const directory = await opendir(guard(current.path));
      for await (const entry of directory) {
        if (visited >= limit || Date.now() - started >= 1000 || matches.length >= 20) break;
        visited++;
        if (entry.isSymbolicLink() || entry.name.startsWith(".") || ["node_modules", "AppData", "Windows"].includes(entry.name)) continue;
        const path = join(current.path, entry.name);
        try { guard(path); } catch { continue; }
        if (entry.isFile() && entry.name.toLowerCase().includes(query.toLowerCase())) matches.push(relative(current.root, path));
        if (entry.isDirectory() && current.depth < 4) queue.push({ ...current, path, depth: current.depth + 1 });
      }
    } catch {  }
  }
  return `${matches.length ? matches.join("\n") : "No matching files in this bounded search."}\nSearched ${Math.min(visited, limit)} entries, up to 4 folder levels; hidden folders, symlinks and protected paths excluded. This is not a full-disk search.`;
}

export class DesktopRuntime {
  constructor({ agent = runAgent, selection = () => brain.active, finder = findDesktopFiles } = {}) {
    this.agent = agent; this.selection = selection; this.finder = finder;
    this.epoch = 0; this.retryHost = null;
    this.bridge = null; this.busy = false; this.approval = null;
    this.state = { available: false, phase: "not-running", mic: false, wakePhrase: "hey quasnooze", voice: "Windows companion not running", voiceSelection: null, text: "Run npm run desktop on Windows.", lastMs: null };
    this.recent = []; this.notices = [];
    this.timers = [];
    this.pendingClarification = null;
    this.voiceProviders = createVoiceProviderRegistry();
  }
  snapshot() { return { ...this.state, timers: this.timers.map((t) => ({ ...t })), voiceProviders: this.voiceProviders.getActive(), audioAgeMs: this.state.audioUpdatedAt ? Date.now() - this.state.audioUpdatedAt : null, ...(this.state.speech ? { speech: { ...this.state.speech } } : {}), busy: this.busy, approval: this.approval ? { ...this.approval } : null, recent: this.recent.map((r) => ({ ...r })) }; }
  setWakePhrase(phrase) {
    const check = validateWakePhrase(phrase);
    if (!check.ok) throw Object.assign(new Error(check.error), { status: 400 });
    this.update({ wakePhrase: check.phrase });
    this.bridge?.send({ op: "set-wake", phrase: check.phrase });
    return { ok: true, wakePhrase: check.phrase, core: check.core };
  }
  syncTimers() {
    const now = Date.now();
    this.timers = this.timers.filter((t) => t.endsAt > now).slice(0, 8);
    this.bridge?.send({ op: "timers", items: this.timers.map((t) => ({ id: t.id, label: t.label, endsAt: t.endsAt })) });
    return this.timers;
  }
  addTimer(durationMs, label = "Timer") {
    const ms = Math.round(Number(durationMs));
    if (!Number.isFinite(ms) || ms < 1_000 || ms > 24 * 3_600_000) throw Object.assign(new Error("Timer must be between 1 second and 24 hours."), { status: 400 });
    const entry = { id: `t_${randomUUID().slice(0, 8)}`, label: String(label || "Timer").slice(0, 40), endsAt: Date.now() + ms };
    this.timers = [...this.timers.filter((t) => t.endsAt > Date.now()), entry].slice(-8);
    this.syncTimers();
    return entry;
  }
  dictation(event) {
    if (!this.bridge || !event || typeof event.text !== "string") return false;
    const text = event.text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, 2000).trim();
    if (!text) return false;
    const status = ["typed", "refused", "preview", "pasted", "cancelled"].includes(event.status) ? event.status : "typed";
    this.update({ lastDictation: { status, text: status === "typed" || status === "pasted" ? text.slice(0, 200) : "", detail: String(event.detail || "").slice(0, 240), at: Date.now() } });
    return true;
  }
  update(patch) { Object.assign(this.state, patch); this.bridge?.send({ op: "state", ...patch }); }
  attach(bridge) { this.epoch++; this.bridge = bridge; this.update({ available: true, mic: false, micUnknown: false, voice: "Windows companion connected; microphone muted", audioLevel: null, audioUpdatedAt: null, speech: null, draft: "", phase: "muted", text: this.state.interruptedOutcome === "unknown" ? "Reconnected muted. Previous side-effect outcome unknown; inspect before issuing another request. Nothing was replayed." : "Ready. Local wake listening is off until you enable it." }); }
  detach() {
    this.epoch++; this.bridge = null;
    for (const pending of pendingApprovalsFor(SESSION)) answerApproval(pending.id, false);
    this.approval = null; this.notices = [];
    if (this.busy) this.state.interruptedOutcome = "unknown";
    this.update({ available: false, phase: "not-running", mic: false, micUnknown: true, audioLevel: null, audioUpdatedAt: null, speech: null, draft: "", voice: "Companion disconnected", text: this.busy ? "Connection lost. Side-effect outcome unknown; inspect before issuing a new request. Nothing will be replayed." : "Companion disconnected." });
  }
  approve(id, allowed) {
    if (typeof allowed !== "boolean" || this.approval?.id !== id || !pendingApprovalsFor(SESSION).some((p) => p.id === id)) return false;
    const ok = answerApproval(id, allowed); this.approval = null; return ok;
  }
  audio(level) {
    if (!this.bridge || !this.state.mic || !Number.isFinite(level) || level < 0 || level > 100) return false;
    this.update({ audioLevel: Math.round(level), audioUpdatedAt: Date.now() }); return true;
  }
  recognition(event) {
    if (!this.bridge || !["permission", "denied", "stopping", "listening", "hearing", "heard", "one-shot", "rejected", "timeout", "error", "audio-problem"].includes(event.status)) return false;
    const speech = { status: event.status, detail: String(event.detail || "").slice(0, 600), text: String(event.text || "").slice(0, 2000), confidence: Number.isFinite(event.confidence) ? Math.max(0, Math.min(1, event.confidence)) : null };
    this.update({ speech, ...(event.status === "error" && !this.busy ? { phase: "attention" } : {}) });
    return true;
  }
  control(action) {
    if (action === "retry" && this.retryHost) { this.retryHost(); return this.snapshot(); }
    if (!this.bridge) throw Object.assign(new Error("Windows companion is not running."), { status: 503 });
    if (!["mute", "listen", "dictate", "stop-voice", "show", "summon", "chat", "settings", "new-chat"].includes(action)) throw Object.assign(new Error("Unknown desktop control."), { status: 400 });
    this.bridge.send({ op: action });
    return this.snapshot();
  }
  
  async selectVoiceProviders(input) {
    let selection;
    try {
      selection = validateVoiceProviderSelection(input);
    } catch (err) {
      throw Object.assign(new Error(err.message), { status: 400 });
    }
    if (!this.bridge) {
      throw Object.assign(new Error("Windows companion is not running; provider selection was not applied anywhere."), { status: 503, code: "UNREACHABLE" });
    }
    const requested = { wake: selection.wake, stt: selection.stt, tts: selection.tts, language: selection.language };
    const record = (status, detail, code = null) => ({
      ...requested, status, detail, ...(code ? { code } : {}), at: new Date().toISOString(),
    });
    this.update({ voiceSelection: record("applying", "Sending selection to the Windows companion…") });
    try {
      if (typeof this.bridge.voiceSelection !== "function") {
        const err = new Error("The connected companion build does not support provider selection. Update the companion; no engine was changed.");
        err.code = "UNSUPPORTED";
        throw err;
      }
      const confirmed = await this.bridge.voiceSelection(buildVoiceSelectionMessage(selection));
      for (const kind of ["wake", "stt", "tts"]) this.voiceProviders.select(selection[kind], { language: selection.language });
      const applied = record("selected", String(confirmed?.text || "Companion confirmed the selected voice engines.").slice(0, 300));
      this.update({ voiceSelection: applied });
      return { ok: true, selection: applied, active: this.voiceProviders.getActive() };
    } catch (err) {
      const code = typeof err?.code === "string" && err.code ? err.code.slice(0, 40) : "UNAVAILABLE";
      const detail = String(err?.message || "Provider selection failed.").slice(0, 300);
      this.update({ voiceSelection: record("unavailable", detail, code) });
      throw Object.assign(new Error(detail), { status: code === "ENGINE_UNAVAILABLE" ? 422 : 503, code });
    }
  }
  
  previewVoice(text) {
    const phrase = String(text || "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!phrase) throw Object.assign(new Error("Voice preview needs a phrase to speak."), { status: 400, code: "BAD_REQUEST" });
    if (!this.bridge) throw Object.assign(new Error("Windows companion is not running; voice preview not sent."), { status: 503, code: "UNREACHABLE" });
    this.bridge.send({ op: "speaking", text: phrase });
    return { ok: true, text: phrase, tts: this.voiceProviders.getActive().tts };
  }
  
  async media(action, level) {
    if (!this.bridge) throw Object.assign(new Error("Windows companion is not running."), { status: 503 });
    return this.bridge.action({ action: "media", media: action, ...(level !== undefined ? { level } : {}) });
  }
  
  async os(kind, params = {}, { timeoutMs = 15_000, signal } = {}) {
    if (!this.bridge) throw Object.assign(new Error("Windows companion is not running."), { status: 503, code: "UNREACHABLE" });
    return this.bridge.os({ kind, ...params }, { timeoutMs, signal });
  }
  async previewTypeText(text, expectedWindowTitle) {
    return this.os("preview_type_text", { text, expectedWindowTitle });
  }
  async typeText(text, target, { signal } = {}) {
    // Handle/title come from the native dry run, never from model arguments.
    return this.os("type_text", { text, handle: target.handle, approvedTitle: target.title, approvedProcess: target.process }, { timeoutMs: 120_000, signal });
  }
  
  async listWindows() {
    const res = await this.os("list_windows");
    const windows = Array.isArray(res?.windows) ? res.windows : [];
    return windows.map((w) => ({
      handle: String(w?.handle ?? ""),
      title: String(w?.title ?? "").slice(0, 200),
      process: String(w?.process ?? "").slice(0, 120),
      // Read-back state for verified window ops (#209); undefined on old
      focused: typeof w?.focused === "boolean" ? w.focused : undefined,
      minimized: typeof w?.minimized === "boolean" ? w.minimized : undefined,
    })).filter((w) => w.handle && (w.title || w.process));
  }
  
  async describeScreen() {
    const res = await this.os("describe_screen", {}, { timeoutMs: 10_000 });
    return this.normalizeScreenReply(res, "uia");
  }
  
  async ocrScreen() {
    const res = await this.os("ocr_screen", {}, { timeoutMs: 20_000 });
    return this.normalizeScreenReply(res, "ocr");
  }
  normalizeScreenReply(res, source) {
    const windows = new Map();
    for (const raw of Array.isArray(res?.windows) ? res.windows.slice(0, 100) : []) {
      const handle = String(raw?.handle ?? "").slice(0, 40);
      if (!handle) continue;
      windows.set(handle, {
        handle,
        title: String(raw?.title ?? "").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 200),
        process: String(raw?.process ?? "").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 120),
        foreground: raw?.foreground === true,
      });
    }
    const elements = [];
    for (const raw of Array.isArray(res?.elements) ? res.elements.slice(0, 2000) : []) {
      const window = windows.get(String(raw?.window_handle ?? raw?.windowHandle ?? ""));
      if (!window) continue;
      const rectangle = {};
      let valid = true;
      for (const key of ["x", "y", "width", "height"]) {
        const value = Number(raw?.rectangle?.[key] ?? raw?.rect?.[key]);
        if (!Number.isFinite(value) || Math.abs(value) > 1_000_000) { valid = false; break; }
        rectangle[key] = Math.round(value);
      }
      if (!valid || rectangle.width <= 0 || rectangle.height <= 0) continue;
      elements.push({
        runtime_id: String(raw?.runtime_id ?? raw?.runtimeId ?? "").slice(0, 160),
        text: String(raw?.name ?? raw?.text ?? "").slice(0, 200),
        control_type: String(raw?.control_type ?? raw?.controlType ?? "").slice(0, 40),
        rectangle,
        window,
        source: raw?.source === "ocr" || source === "ocr" ? "ocr" : "uia",
        enabled: raw?.enabled !== false,
        offscreen: raw?.offscreen === true,
        password: raw?.password === true,
        clickable: raw?.clickable !== false,
      });
    }
    return {
      elements,
      source,
      truncated: res?.truncated === true,
      windowsScanned: Number.isFinite(Number(res?.windows_scanned)) ? Number(res.windows_scanned) : windows.size,
    };
  }
  
  async clickElement(target, { signal } = {}) {
    const rectangle = target?.rectangle || {};
    const ocr = target?.source === "ocr";
    const payload = {
      handle: String(target?.window?.handle ?? ""),
      approvedTitle: String(target?.window?.title ?? ""),
      approvedProcess: String(target?.window?.process ?? ""),
      approvedName: String(target?.text ?? ""),
      approvedControlType: String(target?.control_type ?? ""),
      approvedX: Number(rectangle.x),
      approvedY: Number(rectangle.y),
      approvedWidth: Number(rectangle.width),
      approvedHeight: Number(rectangle.height),
    };
    if (!ocr) payload.approvedRuntimeId = String(target?.runtime_id ?? "");
    return this.os(ocr ? "click_ocr_element" : "click_element", payload, { timeoutMs: 25_000, signal });
  }
  async focusWindow(handle) { return this.os("focus_window", { handle: String(handle ?? "") }); }
  async minimiseWindow(handle) { return this.os("minimise_window", { handle: String(handle ?? "") }); }
  async restoreWindow(handle) { return this.os("restore_window", { handle: String(handle ?? "") }); }
  async closeWindow(handle) { return this.os("close_window", { handle: String(handle ?? "") }); }
  async launchApp(name) { return this.os("launch_app", { name: String(name ?? "").slice(0, 120) }); }
  async readClipboard() { return this.os("read_clipboard"); }
  async writeClipboard(content) { return this.os("write_clipboard", { content: String(content ?? "") }); }
  async request(text) {
    if (typeof text !== "string" || !text.trim() || text.length > 2000) throw Object.assign(new Error("Use a command of 1–2000 characters."), { status: 400 });
    if (this.busy) throw Object.assign(new Error("Finish or deny the current request first."), { status: 409 });
    // Interruption (issue #400, JS slice): a new request stops any reply the
    if (this.bridge && this.state.phase === "speaking") {
      this.bridge.send({ op: "stop-voice" });
      this.update({ phase: "ready" });
    }
    // Issue #171: when this request is the companion's own last-heard speech,
    const heard = this.state.speech;
    const confidence = heard && typeof heard.text === "string" && heard.text.trim() &&
      heard.text.trim() === String(text).trim()
      ? (Number.isFinite(heard.confidence) ? heard.confidence : null)
      : undefined;
    let resolvedText = text;
    if (this.pendingClarification) {
      if (Date.now() > this.pendingClarification.expiresAt) {
        this.pendingClarification = null;
      } else {
        const resolution = resolveDisambiguationReply(this.pendingClarification, text);
        if (resolution.status === "cancelled") {
          this.pendingClarification = null;
          this.update({ phase: "ready", text: "Cancelled." });
          return { ok: true, reply: "Cancelled — nothing was saved.", acted: false, clarification: "cancelled" };
        }
        if (resolution.status === "resolved" || resolution.status === "replaced") {
          this.pendingClarification = null;
          resolvedText = resolution.text;
        }
        if (resolution.status === "unmatched" && resolution.reask) {
          // The reply tried to answer but did not settle it (contradictory,
          const pending = this.pendingClarification;
          this.update({ phase: "clarifying", text: pending.prompt });
          this.bridge?.send({ op: "speaking", text: pending.prompt });
          return { ok: true, reply: pending.prompt, acted: false, needsClarification: true, clarification: "reasked", candidates: pending.candidates, reason: pending.reason };
        }
        if (resolution.status === "unmatched") {
          // Not an answer to the clarification: a new command supersedes it.
          this.pendingClarification = null;
        }
      }
    }
    const ambiguity = analyzeVoiceAmbiguity(resolvedText, resolvedText === text ? confidence : undefined);
    if (ambiguity.ambiguous) {
      this.pendingClarification = { ...ambiguity, expiresAt: Date.now() + CLARIFICATION_TTL_MS };
      this.update({ phase: "clarifying", text: ambiguity.prompt });
      this.bridge?.send({ op: "speaking", text: ambiguity.prompt });
      return { ok: true, reply: ambiguity.prompt, acted: false, needsClarification: true, candidates: ambiguity.candidates, reason: ambiguity.reason };
    }
    text = resolvedText;
    this.busy = true;
    const epoch = this.epoch;
    const started = Date.now();
    this.update({ phase: "working", text: "Working…", draft: "", firstTextMs: null, lastMs: null });
    this.bridge?.send({ op: "working" }); // releases recognition until the response finishes
    const intent = desktopIntent(text);
    let reply, failed = false, acted = intent.kind !== "agent", streamDraft = "", lastDraftAt = 0;
    try {
      switch (intent.kind) {
        case "persona": reply = personaCommand(text, SESSION); break;
        case "time": reply = `It is ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: config.timezone })}.`; break;
        case "system": reply = `${(freemem() / 2 ** 30).toFixed(1)} GB free of ${(totalmem() / 2 ** 30).toFixed(1)} GB RAM. Computer uptime: ${Math.floor(uptime() / 3600)} hours.`; break;
        case "mute": this.control("mute"); reply = "Microphone muted."; break;
        case "unsupported-open": acted = false; reply = "I can open Calculator, Notepad, File Explorer, GitHub, YouTube, Google, or an explicit https:// address. I will not guess an executable or run a shell command."; break;
        case "native":
          if (!this.bridge) throw new Error("Start npm run desktop on Windows for local app and clipboard actions.");
          reply = await this.bridge.action(intent); break;
        case "find": reply = await this.finder(intent.query); break;
        case "reminder": {
          const when = parseWhen(intent.when);
          if (!when || when.at.getTime() <= Date.now()) { acted = false; reply = "Please use a future time, for example: remind me in 20 minutes to stretch."; break; }
          if (!this.bridge) throw new Error("Start the Windows companion so this reminder can be delivered there.");
          addReminder({ id: `r_${randomUUID()}`, text: intent.text.slice(0, 300), at: when.at.toISOString(), address: "desktop:resident", channel: "desktop", sessionId: SESSION, fired: false, createdAt: new Date().toISOString() });
          this.timers = [...this.timers.filter((t) => t.endsAt > Date.now()), { id: `r_${randomUUID().slice(0, 8)}`, label: intent.text.slice(0, 24), endsAt: when.at.getTime() }].slice(-8);
          this.syncTimers();
          reply = `Reminder set for ${formatClock(when.at, config.timezone)}: ${intent.text}. Quasnooze must be running to deliver it.`; break;
        }
        case "timer": {
          const entry = this.addTimer(intent.durationMs, intent.label);
          reply = `${entry.label} started for ${formatTimerCountdown(intent.durationMs)}. Pinned in the Signal Ribbon while Quasnooze runs.`;
          break;
        }
        default: {
          if (!this.bridge) throw new Error("Start npm run desktop on Windows for resident model requests. Conversation history remains available in the web panel.");
          const local = new URL(config.llm.ollamaUrl);
          if (this.selection().provider === "openai" || !["localhost", "127.0.0.1", "[::1]"].includes(local.hostname) || !["http:", "https:"].includes(local.protocol)) {
            throw new Error("Desktop requests require loopback Ollama (or explicit mock demo mode). No remote model or cloud fallback is permitted.");
          }
          // Issue #173: hand the turn the five-stage clock — an all-null
          const result = await this.agent({ sessionId: SESSION, channel: "desktop", target: "resident", text, confidence, stages: normalizeStages({}), stageAnchor: started, onEvent: (event) => {
            if (epoch !== this.epoch) {
              if (event.type === "approval") answerApproval(event.id, false);
              throw new Error("Desktop connection changed; stale work cancelled. Side-effect outcome unknown.");
            }
            if (event.type === "delta") {
              streamDraft = (streamDraft + event.text).slice(0, 16000);
              const now = Date.now(), first = this.state.firstTextMs === null;
              // Model text is filtered at brain.chat. Bound native pipe/UI traffic.
              if (first || now - lastDraftAt >= 120) {
                lastDraftAt = now;
                this.update({ draft: streamDraft, firstTextMs: this.state.firstTextMs ?? now - started });
              }
            } else if (event.type === "approval") {
              this.approval = { id: event.id, description: event.description, ...(event.preview ? { preview: event.preview } : {}) };
              this.update({ phase: "approval", text: event.description });
              this.bridge?.send({ op: "approval", id: event.id, text: event.description + (event.preview ? "\n" + formatActionPreview(event.preview) : "") });
            } else if (event.type === "tool") { this.approval = null; this.update({ phase: "working", text: event.label || event.name }); }
          } });
          const traceList = Array.isArray(result.trace) ? result.trace : null;
          const succeededTool = Boolean(
            traceList?.some((t) => t && t.ok && !t.denied && t.verification?.status !== "contradicted")
          );
          const contradicted = Boolean(traceList?.some((t) => t?.verification?.status === "contradicted"));
          const guarded = Boolean(result.guard?.length);
          const allToolsFailed = Boolean(traceList?.length && !succeededTool);
          reply = result.text;
          failed = Boolean(result.error || guarded || contradicted || allToolsFailed);
          acted = traceList ? succeededTool : !failed;
          break;
        }
      }
    } catch (err) { reply = String(err.message || "Desktop request failed."); failed = true; acted = false; }
    finally { this.busy = false; this.approval = null; }
    const fastPath = intent.kind !== "agent";
    if (epoch !== this.epoch) return { text: reply, ok: false, acted: false, ms: Date.now() - started, fastPath };
    if (this.notices.length) reply = `${this.notices.splice(0).map((notice) => `Reminder: ${notice}`).join("\n")}\n\n${reply}`;
    const ms = Date.now() - started;
    this.recent.unshift({ command: text.slice(0, 160), ok: !failed, acted, ms }); this.recent = this.recent.slice(0, 8);
    this.update({ phase: failed ? "attention" : "ready", acted, fastPath, text: reply, draft: "", lastMs: ms });
    this.bridge?.send({ op: "reply", text: reply.slice(0, 4000), speak: intent.kind !== "mute" && !failed });
    return { text: reply, ok: !failed, acted, ms, fastPath };
  }
  notify(text) {
    const notice = String(text).slice(0, 2000);
    // A reminder must not clear the native Working/approval gate or re-arm its mic.
    if (this.busy) {
      if (this.notices.length >= 20) throw new Error("Desktop reminder queue is full.");
      this.notices.push(notice); return;
    }
    this.update({ text: notice, phase: "reminder" }); this.bridge?.send({ op: "reply", text: notice, speak: true });
  }
}

export const desktop = new DesktopRuntime();
