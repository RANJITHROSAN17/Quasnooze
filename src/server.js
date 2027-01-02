import { desktop } from "./desktop.js";
import { AUDIO_MAX_BYTES, AUDIO_TYPES, transcribeAudio } from "./voice.js";
import { resolveStream, describeFallback, transcribeStream, VoiceStreamError, STREAM_LIMITS } from "./voice/stream.js";
import { resolveLocalStream, transcribeLocalStream } from "./voice/local-stt.js";
import { CALIBRATION_PHRASES, validateCalibrationProfile, buildCalibrationSummary } from "./voice/calibration.js";
import {
  ONBOARDING_STEPS,
  defaultOnboardingState,
  validateOnboardingPatch,
  detectVoiceProviders,
  collectSystemDiagnostics,
  probeOllama,
} from "./onboarding.js";
import { createDocumentLibrary } from "./document-library.js";
import { createFileOrganizer } from "./file-organizer.js";
import { createWorkflowEngine, ACTION_CATALOG } from "./workflows.js";
import { createBetaFeedbackStore, FEEDBACK_CATEGORIES, EXCLUDED_BY_DEFAULT } from "./beta-feedback.js";
import { createBetaMetricsStore } from "./beta-metrics.js";
import { createBetaDemoManager } from "./beta-demo.js";
import { createBetaFlagshipDemo } from "./beta-flagship.js";
import { registerFlagshipTools } from "./flagship-tools.js";
import { spawnSync } from "node:child_process";
import { ROOT } from "./config.js";
import { parseStrictIsoOffset } from "./timeparse.js";
import { zonedWallParts } from "./timezone.js";
/**
 * server.js — Quasnooze's local HTTP surface: web panel, REST API, SSE stream.
 *
 * Binds according to config (keyless default is loopback). If QUASNOOZE_KEY is
 * set, every request must present it (?key=, x-quasnooze-key header (legacy x-pinch-key accepted), or the
 * cookie the panel sets after one successful load).
 */
import { createServer } from "node:http";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, normalize, extname, resolve, sep } from "node:path";
import { cpus, networkInterfaces, totalmem } from "node:os";
import { computeAdaptiveBudget, resolveHardwareProfile } from "./hardware-profile.js";
import { buildRecoveryPlan, formatRecoverySummary, validateRecoveryAction } from "./agent/recovery-plan.js";
import { executeVerifiedRecovery, issueRecoveryApproval } from "./agent/recovery-executor.js";
import { TOOL_MAP } from "./tools.js";
import { listVoiceProviders, SUPPORTED_VOICE_LANGUAGES } from "./voice/providers.js";
import { buildEscalationPreview } from "./cloud-escalation.js";
import { verifySkillManifestSignature } from "./skills/sign.js";
import { scanSkills, enableSkill, disableSkill } from "./skills/loader.js";
import { inspectSyncBundle, previewSyncMerge } from "./sync-bundle.js";
import { detectLocaleNegation, parseLocaleNumberToken, resolveLocale } from "./i18n/locale-pack.js";
import { evaluateFirstAnswerStep } from "./first-answer-guide.js";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { extract, putAttachment, takeAttachments, MAX_BYTES } from "./attachments.js";
import { config } from "./config.js";
import { brain, modelCommand } from "./brain.js";
import { runAgent, answerApproval, pendingApprovals, pendingApprovalsFor, answerApprovalFor, prepareSpeculativePreview, previewPreparedSpeculativeTurn } from "./agent.js";
import { SpeculativePreviewCache } from "./speculative-cache.js";
import {
  ensureData, loadMemory, saveMemory, remember, forget, correctMemory,
  listSessions, loadSession, deleteSession, searchSessions, loadTasks, saveTask, updateTask, deleteTask,
  loadReminders, pendingReminders, addReminder, updateReminder, removeReminder,
  loadVoiceCalibration, saveVoiceCalibration,
  loadOnboardingState, saveOnboardingState,
  loadSettings, saveSettings,
  loadDocumentLibrary, saveDocumentLibrary,
  loadOrganizeState, saveOrganizeState,
  loadWorkflowsState, saveWorkflowsState,
  loadFileJournal,
  getStoreDiagnostics,
} from "./store.js";
import { previewSecrets, redactPreviewText } from "./action-preview.js";

const docLibrary = createDocumentLibrary({
  loadState: loadDocumentLibrary,
  saveState: saveDocumentLibrary,
});

const fileOrganizer = createFileOrganizer({
  loadState: loadOrganizeState,
  saveState: saveOrganizeState,
  onFilesystemChange: async () => docLibrary.reindex({ force: false }),
});

export const workflowStudio = createWorkflowEngine({
  loadState: loadWorkflowsState,
  saveState: saveWorkflowsState,
  services: {
    loadTasks,
    saveTask,
    pendingReminders,
    loadMemory: () => loadMemory({ scope: config.memoryScope }),
    docSearch: (opts) => docLibrary.search(opts),
    docCompare: (opts) => docLibrary.compare(opts),
    organizePlan: (opts) => fileOrganizer.createPlan(opts),
    organizeExecute: (opts) => fileOrganizer.executePlan(opts),
    hasOrganizeFolder: (idOrPath) => fileOrganizer.getOverview().folders.some((f) => f.id === idOrPath || f.path === idOrPath),
    isApprovedFolder: (p) => {
      const target = String(p || "");
      const docFolders = docLibrary.getState().folders || [];
      const orgFolders = fileOrganizer.getOverview().folders || [];
      return [...docFolders, ...orgFolders].some((f) => target === f.path || target.startsWith(f.path + (process.platform === "win32" ? "\\" : "/")));
    },
  },
});
registerFlagshipTools({
  docLibrary,
  fileOrganizer,
  workflowStudio,
  defaultTimezone: config.timezone,
  isApprovedFolder: (p) => {
    const target = resolve(String(p || ""));
    const docFolders = docLibrary.getState().folders || [];
    const orgFolders = fileOrganizer.getOverview().folders || [];
    return [...docFolders, ...orgFolders].some((f) => {
      const root = resolve(String(f.path || ""));
      return target === root || target.startsWith(root + sep);
    });
  },
});
const betaFeedback = createBetaFeedbackStore(config.dataDir);
const betaMetrics = createBetaMetricsStore(config.dataDir);
const betaDemo = createBetaDemoManager({
  dataDir: config.dataDir,
  saveTask,
  listTasks: loadTasks,
  forgetTask: deleteTask,
  addReminder,
  removeReminder,
  remember,
  forgetMemory: (fact) => forget(fact),
  addWorkflow: (wf) => {
    const st = loadWorkflowsState() || { workflows: [], runs: [], schedulesPaused: false };
    const list = Array.isArray(st.workflows) ? st.workflows : [];
    st.workflows = [...list.filter((w) => w.id !== wf.id), wf];
    saveWorkflowsState(st);
  },
  deleteWorkflow: (id) => {
    const st = loadWorkflowsState() || { workflows: [], runs: [], schedulesPaused: false };
    if (Array.isArray(st.workflows)) {
      st.workflows = st.workflows.filter((w) => w.id !== id);
      saveWorkflowsState(st);
    }
  },
});

const betaFlagship = createBetaFlagshipDemo({
  dataDir: config.dataDir,
  docLibrary,
  fileOrganizer,
  workflowStudio,
});

import { registerSender } from "./outbound.js";
import { normalizeStages, stats as turnStats, record } from "./telemetry.js";
import { capabilitySummary, listCapabilities } from "./capabilities.js";
import { TELEMETRY_SCHEMA, previewTelemetryPayload } from "./telemetry-preview.js";
import { costSummary, costLedger, spendState, planUsage } from "./cost.js";
import { ctx as ctxWindow } from "./budget.js";
import { createTurnStreamStore, normalizeIdempotencyKey, parseEventId } from "./event-stream.js";

export const turnStreams = createTurnStreamStore();

// Short-lived, memory-only previews for issue #179. The cache records counters
// through the same redacting telemetry door as turns; no prompt or answer is
// persisted. The final /api/chat request consumes an id exactly once.
export const speculativePreviews = new SpeculativePreviewCache({
  onTelemetry: (event) => record(event),
});

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json; charset=utf-8",
};

const started = Date.now();
const backendLoopDelay = monitorEventLoopDelay({ resolution: 20 });
backendLoopDelay.enable();
let prevBackendCpu = process.cpuUsage();
export const status = { channels: {} };

/* ────────────────────────── live event bus ─────────────────────────────── */
// One place reminders, approvals and anything future can reach an open panel.
const subscribers = new Set();

export function broadcast(event, data) {
  for (const send of subscribers) {
    try {
      send(event, data);
    } catch {
      subscribers.delete(send);
    }
  }
}

registerSender("web", async (target, text) => {
  broadcast("reminder", { text, target, at: new Date().toISOString() });
});

/* ────────────────────────────── helpers ────────────────────────────────── */

function json(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  res.end(body);
}

/** Keep a request-controlled string from doing anything but reading. */
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** A method name we recognise, or a constant. Never the caller's string. */
function methodOf(value) {
  return METHODS.has(value) ? value : "OTHER";
}

/** What a client is allowed to be told, by status code. */
const STATUS_TEXT = {
  400: "bad request — check the body and the URL encoding",
  401: "bad or missing QUASNOOZE_KEY",
  403: "refused",
  404: "not found",
  405: "method not allowed",
  413: "request body too large",
  429: "too many requests — wait a moment",
  500: "internal error — see the server log",
};

class HTTPError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Raw bytes, for uploads. Deliberately not multipart: a hand-written multipart
 * parser is a parser for attacker-shaped input, and the browser can send the
 * file as the whole body with its name in a header. Fewer moving parts on the
 * one endpoint that accepts a file.
 */
async function readRaw(req, limit) {
  const declared = Number(req.headers["content-length"] || 0);
  if (declared > limit) throw new HTTPError(413, `file larger than ${Math.round(limit / 1e6)} MB`);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Checked against the bytes actually arriving, not just the header, because
    // a header is a claim.
    if (size > limit) throw new HTTPError(413, `file larger than ${Math.round(limit / 1e6)} MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readBody(req, limit = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HTTPError(413, `body larger than ${Math.round(limit / 1000)} KB`);
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    // Malformed JSON used to be silently treated as prompt text. Say no.
    throw new HTTPError(400, "body must be JSON");
  }
}

/**
 * Host + Origin defence.
 *
 * Without this, any web page you visit can POST to http://localhost:7777 and
 * — because we reflect the Origin header — read the response back. That is a
 * full local-network data leak (and, with approvals pending, worse). Two rules:
 *
 *   1. the Host header must be a name we actually answer on (blocks DNS
 *      rebinding, where attacker.example resolves to 127.0.0.1);
 *   2. a browser-supplied Origin must match that same set (blocks CSRF),
 *      except for "null" origins from file:// pages, which we reject too.
 *
 * Requests with no Origin at all (curl, the CLI, native apps) are unaffected.
 */
function allowedHostnames() {
  const names = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  for (const addr of lanAddresses()) names.add(addr.address);
  if (config.host && config.host !== "0.0.0.0") names.add(config.host);
  for (const extra of config.allowedHosts) names.add(extra.toLowerCase());
  return names;
}

/** "*.e2b.app" allows any single-or-multi-level subdomain of e2b.app. */
function matchesAny(host, names) {
  if (!host) return false;
  if (names.has(host)) return true;
  for (const name of names) {
    if (!name.startsWith("*.")) continue;
    const suffix = name.slice(1); // ".e2b.app"
    if (host.endsWith(suffix) && host.length > suffix.length) return true;
  }
  return false;
}

function hostnameOf(value) {
  if (!value) return null;
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function originAllowed(req, names) {
  const hostHeader = hostnameOf(req.headers.host);
  if (hostHeader && !matchesAny(hostHeader, names)) return { ok: false, why: `host "${hostHeader}" is not one Quasnooze answers on` };

  const origin = req.headers.origin;
  if (!origin) return { ok: true };
  const host = hostnameOf(origin);
  if (!matchesAny(host, names)) return { ok: false, why: `origin "${origin}" is not allowed` };
  return { ok: true };
}

/**
 * Is this request allowed in?
 *
 * The key may arrive as a header (what the panel sends) or in the query string
 * (EventSource cannot set headers). It may NOT arrive as a cookie for /api/*,
 * and that restriction is the whole point:
 *
 *   A cookie is ambient authority — the browser attaches it to any request to
 *   this origin, including one made by a page that is not ours. Because
 *   hostnameOf() compares hosts and not ports, a page served on
 *   http://127.0.0.1:9999 counted as an allowed origin and was sent our cookie,
 *   so any local dev server, notebook or postinstall script could read
 *   /api/session/* — every conversation — and /api/memory.
 *
 * A header is not ambient: a cross-origin page cannot set x-pinch-key without
 * the value. The cookie survives only to load the static page, which is what
 * it is for.
 */
function keyMatches(candidate, expected) {
  if (typeof candidate !== "string" || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function authorised(req, url) {
  if (!config.authKey) return true;
  const header = req.headers["x-quasnooze-key"] ?? req.headers["x-pinch-key"];
  const query = url.searchParams.get("key");
  if (keyMatches(header, config.authKey) || keyMatches(query, config.authKey)) return true;

  // Static assets may use the cookie, so a browser can navigate to the panel.
  if (!url.pathname.startsWith("/api/")) {
    const cookie = /(?:^|;\s*)pinch_key=([^;]+)/.exec(req.headers.cookie || "")?.[1];
    try {
      return Boolean(cookie) && keyMatches(decodeURIComponent(cookie), config.authKey);
    } catch {
      return false;
    }
  }
  return false;
}

function sse(res, extraHeaders = {}) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
    ...extraHeaders,
  });
  // A client that hung up (barge-in, stop, closed tab) must not turn later
  // writes into stream errors: writing to a dead response is a no-op here.
  const alive = () => !res.writableEnded && !res.destroyed;
  const send = (event, data, id = null) => {
    if (!alive()) return;
    const idLine = id ? `id: ${String(id)}\n` : "";
    res.write(`${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  return { send, close: () => { if (alive()) res.end(); } };
}

/**
 * Attach an HTTP response to a turn's replayable SSE stream.
 * Replays every buffered event strictly after `lastEventId`, emits an explicit
 * `evicted` event if any requested event fell out of the bounded buffer, then
 * streams live events without gaps or duplicates until the turn finishes.
 */
function attachTurnStream(res, { sessionId, turn, lastEventId = null, idempotentReplay = false }) {
  const replay = turnStreams.replay(sessionId, lastEventId, turn.turnId);
  const stream = sse(res, {
    "x-turn-id": turn.turnId,
    ...(idempotentReplay ? { "x-idempotent-replay": "true" } : {}),
  });

  let highWaterSeq = 0;
  const parsed = parseEventId(lastEventId);
  if (parsed && parsed.turnId === turn.turnId) highWaterSeq = parsed.seq;

  if (replay.status === "evicted") {
    stream.send("evicted", {
      reason: "already evicted",
      turnId: turn.turnId,
      lastEventId,
      evictedBeforeSeq: replay.evictedBeforeSeq,
      lastSeq: replay.lastSeq,
    });
  }

  for (const entry of replay.events) {
    if (entry.seq > highWaterSeq) {
      highWaterSeq = entry.seq;
      stream.send(entry.event, entry.data, entry.id);
    }
  }

  if (turn.status === "done") {
    stream.close();
    return;
  }

  const unsubscribe = turn.subscribe({
    send(entry) {
      if (entry.seq > highWaterSeq) {
        highWaterSeq = entry.seq;
        stream.send(entry.event, entry.data, entry.id);
      }
    },
    close() {
      stream.close();
    },
  });

  res.on("close", () => {
    unsubscribe();
    // Legacy non-idempotent clients cancel on socket close. Resumable turns
    // keep running into the bounded replay buffer so a dropped phone/tunnel
    // can reconnect with Last-Event-ID; explicit interrupts hit /api/chat/cancel.
    if (!res.writableEnded && !turn.resumable) {
      turn.abortController.abort();
    }
  });
}

async function serveStatic(req, res, pathname) {
  const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
  const target = resolve(config.publicDir, rel || "index.html");
  if (!target.startsWith(config.publicDir + sep) && target !== join(config.publicDir, "index.html")) {
    return json(res, 403, { error: "forbidden" });
  }
  // One open, no stat-then-read window: try the path, and if it turns out to
  // be a directory, serve its index.html. Same behaviour, one fewer race.
  let file = target;
  let body;
  try {
    body = await readFile(file);
  } catch (err) {
    if (err.code === "EISDIR") {
      file = join(file, "index.html");
      try {
        body = await readFile(file);
      } catch {
        return json(res, 404, { error: "not found" });
      }
    } else {
      return json(res, 404, { error: "not found" });
    }
  }
  res.writeHead(200, {
    "content-type": MIME[extname(file)] || "application/octet-stream",
    "content-length": body.length,
    "cache-control": "no-cache",
  });
  res.end(body);
}

export function lanAddresses({ getInterfaces = networkInterfaces } = {}) {
  let ifaces;
  try {
    ifaces = getInterfaces() || {};
  } catch {
    // Restricted environments (containers, hardened sandboxes) can deny
    return [];
  }
  const out = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const addr of addrs || []) {
      if (addr.family === "IPv4" && !addr.internal) out.push({ name, address: addr.address });
    }
  }
  return out;
}

/* ─────────────────────────────── routes ────────────────────────────────── */

async function handleApi(req, res, url) {
  const path = url.pathname;

  if (path === "/api/health") {
    return json(res, 200, {
      ok: true,
      owner: config.ownerName,
      provider: brain.active.provider,
      model: brain.active.provider === "mock" ? "mock (no model)" : brain.active.model,
      channels: status.channels,
      memoryFacts: loadMemory().facts.length,
      pendingReminders: pendingReminders().length,
      streaming: true,
      guard: !config.disableGuard,
      speculativePrefetch: config.speculativePrefetch,
      // p50/p95, error rate and how often the honesty guard raises a flag —
      // the last of those decides whether the guard is worth keeping on.
      turns: turnStats(),
      // What those turns would have cost, priced locally. Local models report
      // free; an unlisted model reports unknown rather than inventing a price.
      cost: (() => {
        const c = costSummary({ days: 30 });
        return { days: c.days, low: c.low, high: c.high, unknownTurns: c.unknownTurns, priceTableDate: c.priceTableDate };
      })(),
      // How many prompts the risk tiers saved. If this is 0 forever, the tiers
      // are misconfigured or unused, and the setting should be questioned.
      autoApprovedTurns: turnStats().autoTotal ?? 0,
      contextWindow: { tokens: ctxWindow.numCtx, reserveForReply: ctxWindow.numPredict },
      hardwareProfile: resolveHardwareProfile({ totalMemBytes: totalmem(), cpuCount: cpus().length }),
      adaptiveBudget: computeAdaptiveBudget({ totalMemBytes: totalmem(), cpuCount: cpus().length }),
      uptimeSeconds: Math.round((Date.now() - started) / 1000),
      workspace: config.workspaceRoots,
    });
  }

  // The cost ledger: what each recent turn would have cost, priced locally,
  // plus the spend cap the control plane enforces. Computed from the local
  // telemetry log only — zero network bytes leave this machine.
  if (path === "/api/cost" && req.method === "GET") {
    return json(res, 200, {
      ledger: costLedger({ limit: 50 }),
      summary: costSummary({ days: 30 }),
      spend: spendState({ limitUsd: config.spendCapUsd }),
      planUsage: planUsage(),
    });
  }

  if (path === "/api/desktop") {
    if (req.method === "GET") return json(res, 200, desktop.snapshot());
    if (req.method !== "POST") return json(res, 405, { error: "Use GET or POST." });
    const body = await readBody(req, 12_000);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1) return json(res, 400, { error: "Send exactly one text, control, approval, voiceSelection or voicePreview field." });
    try {
      if (Object.hasOwn(body, "text")) return json(res, 200, await desktop.request(body.text));
      if (Object.hasOwn(body, "control")) return json(res, 200, desktop.control(body.control));
      if (Object.hasOwn(body, "voiceSelection")) return json(res, 200, await desktop.selectVoiceProviders(body.voiceSelection));
      if (Object.hasOwn(body, "voicePreview")) return json(res, 200, desktop.previewVoice(body.voicePreview));
      if (Object.hasOwn(body, "approval")) {
        const a = body.approval;
        if (!a || typeof a.id !== "string" || typeof a.allowed !== "boolean") return json(res, 400, { error: "An approval needs an id and a boolean allowed." });
        const ok = desktop.approve(a.id, a.allowed);
        return json(res, ok ? 200 : 404, { ok });
      }
      return json(res, 400, { error: "Unknown desktop request." });
    } catch (err) { return json(res, err.status || 500, { error: err.status ? err.message : "Desktop request failed." }); }
  }

  if (path === "/api/models") {
    if (req.method === "GET") return json(res, 200, { ...(await brain.probe()), active: brain.active });
    if (req.method === "POST") {
      const body = await readBody(req);
      try { return json(res, 200, { active: await brain.setModel(body) }); }
      catch (err) {
        // Only our selection-validation errors are safe to reflect.
        return json(res, err.status === 502 ? 502 : 400, { error: err.status ? err.message : "Unable to select the model." });
      }
    }
    return json(res, 405, { error: "Use GET to list models or POST to select one." });
  }

  if (path === "/api/sessions" && req.method === "GET") {
    const secrets = previewSecrets();
    if (url.searchParams.has("q")) {
      const q = url.searchParams.get("q") || "";
      const limit = Number(url.searchParams.get("limit") || 10);
      const hits = searchSessions(q, { limit }).map((hit) => ({
        sessionId: hit.sessionId,
        role: hit.role,
        snippet: redactPreviewText(hit.snippet, secrets),
        ts: hit.ts,
      }));
      return json(res, 200, hits);
    }
    const sessions = listSessions().map((s) => ({
      ...s,
      preview: redactPreviewText(s.preview, secrets),
    }));
    return json(res, 200, sessions);
  }

  if (path.startsWith("/api/session/")) {
    let id;
    try {
      id = decodeURIComponent(path.slice("/api/session/".length));
    } catch {
      return json(res, 400, { error: "Invalid session id." });
    }
    if (!id) return json(res, 400, { error: "Missing session id." });
    if (req.method === "GET") return json(res, 200, loadSession(id));
    if (req.method === "DELETE") {
      deleteSession(id);
      return json(res, 200, { ok: true });
    }
  }

  if (path === "/api/transcribe" && req.method === "POST") {
    if (Number(req.headers["content-length"] || 0) > AUDIO_MAX_BYTES) {
      throw new HTTPError(413, "Audio exceeds 10 MB; record a shorter clip.");
    }
    const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!AUDIO_TYPES.has(mime)) return json(res, 415, { error: "Unsupported audio MIME type; use WebM, Ogg, WAV, MP3, MP4 or FLAC." });
    const raw = await readRaw(req, AUDIO_MAX_BYTES);
    if (!raw.length) throw new HTTPError(400, "Audio upload is empty; record a clip first.");
    if (!config.whisperUrl) return json(res, 502, { error: "WHISPER_URL is not configured; set it to an OpenAI-compatible transcription endpoint and restart Quasnooze." });
    // Optional decoder context for chunked dictation: the previous chunk's
    // transcript. It is bounded and flattened in src/voice.js, and it never
    // reaches a log — only the form field that carries it.
    const prompt = String(req.headers["x-quasnooze-prompt"] || "");
    try {
      const text = await transcribeAudio(raw, mime, config.whisperUrl, { prompt });
      return json(res, 200, { text });
    } catch (err) {
      const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
      return json(res, 502, { error: timedOut
        ? "Whisper timed out after 5 seconds; check WHISPER_URL or try a shorter recording."
        : "Voice transcription failed; check WHISPER_URL, the endpoint format and transcription server logs." });
    }
  }

  /**
   * GET /api/voice/stream — what the page is allowed to expect.
   *
   * Deliberately returns the *refusal reason* when there is no stream, so the
   * panel can say "no local stream adapter" instead of discovering it when the
   * mic button does nothing. It never returns the URL's credentials or query —
   * a loopback URL has neither, and the policy refuses them.
   */
  /**
   * Stream transport plan (issue #181): a configured on-device engine wins
   * over the HTTP loopback URL (zero network beats loopback); configured-but-
   * missing refuses by name with the buffered fallback, never a quiet
   * downgrade. No engine → the HTTP resolution, unchanged.
   */
  const resolveVoiceStreamPlan = () => {
    if (config.localSttEngine) {
      return {
        kind: "process",
        resolved: resolveLocalStream({
          enabled: true,
          engine: config.localSttEngine,
          binary: config.localSttBinary || null,
          model: config.localSttModel || null,
        }),
      };
    }
    return { kind: "http", resolved: resolveStream({ enabled: config.voiceStream, url: config.voiceStreamUrl }) };
  };

  if (path === "/api/voice/stream" && req.method === "GET") {
    const plan = resolveVoiceStreamPlan();
    const resolved = plan.resolved;
    if (!resolved.available) {
      return json(res, 200, {
        available: false,
        reason: resolved.reason,
        code: resolved.code || null,
        detail: resolved.detail,
        transport: plan.kind,
        engine: resolved.engine || null,
        fallback: describeFallback({ bufferedAvailable: Boolean(config.whisperUrl) }),
        maxChunkBytes: config.voiceStreamMaxChunkBytes,
        limits: { timeoutMs: STREAM_LIMITS.timeoutMs, maxTranscriptChars: STREAM_LIMITS.maxTranscriptChars },
      });
    }
    return json(res, 200, {
      available: true,
      localOnly: true,
      transport: plan.kind,
      ...(plan.kind === "process" ? { engine: resolved.engine, partialMs: config.localSttPartialMs } : {}),
      maxChunkBytes: config.voiceStreamMaxChunkBytes,
      limits: { timeoutMs: STREAM_LIMITS.timeoutMs, maxTranscriptChars: STREAM_LIMITS.maxTranscriptChars },
      fallback: describeFallback({ bufferedAvailable: Boolean(config.whisperUrl) }),
    });
  }

  /**
   * POST /api/voice/stream — one bounded utterance against the local stream.
   *
   * Frames are `{ seq, audio: base64, mime, final }`, and the response is the
   * ordered event list plus `text` (null unless a final was emitted). The
   * expensive part — a real streaming session over a socket — is not needed to
   * satisfy the contract the roadmap asks for, and a request/response shape
   * keeps the whole path testable without a microphone or a socket server.
   */
  if (path === "/api/voice/stream" && req.method === "POST") {
    const plan = resolveVoiceStreamPlan();
    const resolved = plan.resolved;
    if (!resolved.available) {
      // 503 rather than 404: the feature exists, it is just not turned on here.
      return json(res, resolved.reason === "refused" ? 400 : 503, {
        error: resolved.detail,
        code: resolved.code || `STREAM_${String(resolved.reason).toUpperCase()}`,
        available: false,
      });
    }
    const maxStreamBody = Math.min(8 * 1024 * 1024, Math.max(STREAM_LIMITS.maxChunkBytes, config.voiceStreamMaxChunkBytes) * 4);
    if (Number(req.headers["content-length"] || 0) > maxStreamBody) {
      throw new HTTPError(413, "That voice stream request is too large; send bounded chunks.");
    }
    let body;
    try {
      body = JSON.parse(await readRaw(req, maxStreamBody));
    } catch (err) {
      if (err instanceof HTTPError) throw err;
      throw new HTTPError(400, "The voice stream body must be JSON.");
    }
    const frames = Array.isArray(body?.frames) ? body.frames.slice(0, 64) : null;
    if (!frames || !frames.length) return json(res, 400, { error: "The voice stream needs a frames array." });
    const abort = new AbortController();
    // A client that hangs up releases the input instead of leaking a capture.
    res.on("close", () => { if (!res.writableEnded) abort.abort(); });
    try {
      const streamLimits = { ...STREAM_LIMITS, maxChunkBytes: config.voiceStreamMaxChunkBytes, chunkBytes: config.voiceStreamMaxChunkBytes };
      const result = plan.kind === "process"
        ? await transcribeLocalStream({
            detected: resolved,
            frames,
            signal: abort.signal,
            limits: streamLimits,
            partialMs: config.localSttPartialMs,
          })
        : await transcribeStream({
            url: resolved.url,
            frames,
            signal: abort.signal,
            limits: streamLimits,
          });
      // Cancelled, or terminally failed with no transcript, is not a 200. The
      // events still ride along so the UI can say *why*.
      const status = result.cancelled ? 499 : result.failure && !result.text ? 502 : 200;
      return json(res, status, {
        events: result.events,
        text: result.text,
        cancelled: result.cancelled,
        transport: plan.kind,
        ...(plan.kind === "process" ? { engine: resolved.engine } : {}),
        error: result.failure ? result.failure.message : undefined,
        code: result.failure ? result.failure.code : undefined,
        // Stated plainly: a partial never becomes a message.
        partialIsMessage: false,
      });
    } catch (error) {
      const code = error instanceof VoiceStreamError ? error.code : "STREAM_UPSTREAM";
      const status = code === "STREAM_CANCELLED" ? 499 : code === "STREAM_INVALID_FRAME" ? 400 : 502;
      return json(res, status, { error: error?.message || "The local stream failed.", code });
    }
  }

  if (path === "/api/attach" && req.method === "POST") {
    const raw = await readRaw(req, MAX_BYTES);
    if (raw.length === 0) return json(res, 400, { error: "empty upload" });
    // The name is a display string and nothing else — attachments.js never
    // builds a path from it, and the queue below lives in memory.
    const name = String(req.headers["x-filename"] || "attachment").slice(0, 200);
    // The queue is keyed by the session the file belongs to, so two people on
    // the same Wi-Fi cannot consume or evict each other's pending uploads.
    const owner = String(req.headers["x-quasnooze-session"] || req.headers["x-pinch-session"] || url.searchParams.get("session") || "web-main")
      .replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
    const record = extract(raw, name);
    const id = putAttachment(record, owner);
    return json(res, 200, {
      id,
      name: record.name,
      kind: record.kind,
      bytes: record.bytes,
      // A preview, not the whole document: the panel shows what was understood
      // so a wrong guess (a scan read as empty, a zip read as unsupported) is
      // visible before the message is sent.
      preview: (record.text || "").slice(0, 240),
      chars: (record.text || "").length,
      images: record.images.length,
      note: record.note,
    });
  }

  if (path === "/api/chat/stream" && req.method === "GET") {
    const sessionId = String(url.searchParams.get("sessionId") || req.headers["x-quasnooze-session"] || req.headers["x-pinch-session"] || "web-main")
      .replace(/[^a-zA-Z0-9._-]/g, "_");
    const lastEventId = String(req.headers["last-event-id"] || url.searchParams.get("lastEventId") || "").trim() || null;
    const requestedTurnId = String(url.searchParams.get("turnId") || "").trim() || parseEventId(lastEventId)?.turnId || null;
    if (!requestedTurnId) return json(res, 400, { error: "turnId or Last-Event-ID required" });
    const parsedLast = parseEventId(lastEventId);
    if (parsedLast && requestedTurnId && parsedLast.turnId !== requestedTurnId) {
      return json(res, 404, { error: "Last-Event-ID does not match turnId" });
    }
    const turn = turnStreams.getTurn(sessionId, requestedTurnId);
    if (!turn) return json(res, 404, { error: "turn not found for this session" });
    attachTurnStream(res, { sessionId, turn, lastEventId });
    return;
  }

  if (path === "/api/chat/cancel" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    const sessionId = String(body.sessionId || "web-main").replace(/[^a-zA-Z0-9._-]/g, "_");
    const turnId = String(body.turnId || "").trim();
    if (!turnId) return json(res, 400, { error: "turnId required" });
    const cancelled = turnStreams.cancelTurn(sessionId, turnId);
    return json(res, cancelled.ok ? 200 : 404, cancelled);
  }

  if (path === "/api/voice/speculative/cancel" && req.method === "POST") {
    // Best-effort browser invalidation. A missing/expired id is harmless; the
    // session binding prevents one conversation cancelling another's preview.
    const body = await readBody(req, 8_000);
    const sessionId = String(body.sessionId || "web-main").replace(/[^a-zA-Z0-9._-]/g, "_");
    const id = String(body.id || "").trim();
    if (!id || id.length > 200) return json(res, 400, { error: "preview id required" });
    return json(res, 200, { ok: true, discarded: speculativePreviews.discard(sessionId, id) });
  }

  if (path === "/api/voice/speculative" && req.method === "POST") {
    // A provisional, text-only model call for a high-confidence partial. The
    // response contains an opaque id, never the provisional answer or prompt.
    const body = await readBody(req, 16_000);
    if (!config.speculativePrefetch) return json(res, 202, { accepted: false, reason: "disabled" });
    const sessionId = String(body.sessionId || "web-main").replace(/[^a-zA-Z0-9._-]/g, "_");
    const prepared = prepareSpeculativePreview({
      sessionId,
      text: body.text,
      channel: "web",
      confidence: body.confidence,
    });
    if (!prepared.eligible) return json(res, 202, { accepted: false, reason: prepared.reason });

    const reserved = speculativePreviews.reserve(sessionId);
    if (!reserved.ok) return json(res, 202, { accepted: false, reason: reserved.reason });
    const previewAbort = new AbortController();
    let storedId = null;
    const cancelPreview = () => {
      // A normal response also emits close; only an unfinished response is a
      // client disconnect and must abandon the guess.
      if (res.writableEnded) return;
      previewAbort.abort();
      if (storedId) speculativePreviews.discard(sessionId, storedId);
      speculativePreviews.cancel(reserved.reservation);
    };
    res.on("close", cancelPreview);
    try {
      const result = await previewPreparedSpeculativeTurn(prepared, { signal: previewAbort.signal });
      if (previewAbort.signal.aborted) {
        cancelPreview();
        return;
      }
      if (!result.eligible) {
        speculativePreviews.cancel(reserved.reservation);
        return json(res, 202, { accepted: false, reason: result.reason });
      }
      const stored = speculativePreviews.put(sessionId, result.preview, reserved.reservation);
      storedId = stored.id;
      return json(res, 202, { accepted: true, id: stored.id, expiresAt: stored.expiresAt });
    } catch {
      speculativePreviews.cancel(reserved.reservation);
      if (storedId) speculativePreviews.discard(sessionId, storedId);
      if (!previewAbort.signal.aborted) return json(res, 202, { accepted: false, reason: "preview-unavailable" });
    } finally {
      res.off("close", cancelPreview);
    }
  }

  const VOICE_DIAG_QUERY_RE = /\bwhy\s+(?:can(?:'t|not)|won't|don't)\s+you\s+(?:understand|hear)\s+(?:my\s+)?voice\b/i;

  function formatVoiceDiagnosticsReply(diagnostics) {
    const checks = Array.isArray(diagnostics?.checks) ? diagnostics.checks : [];
    const failing = checks.filter((c) => c && c.ok === false);
    const voiceFailing = failing.filter((c) =>
      /voice|speech|mic|audio|stt|wake|calibrat/i.test(`${c.id || ""} ${c.label || ""} ${c.name || ""}`),
    );
    const target = voiceFailing.length > 0 ? voiceFailing : failing;

    if (target.length === 0) {
      return {
        reply: "All voice and system diagnostics are currently passing. If you're still having trouble, open /voice-setup.html to re-run calibration.",
        failingChecks: [],
        fixHref: "/voice-setup.html",
      };
    }

    const lines = target.map((c) => `- ${c.label || c.id || c.name}: ${c.reason || c.message || c.detail || "Check failed"}`);
    return {
      reply: [
        "I ran your voice diagnostics and found these issues:",
        ...lines,
        "Fix this: open /voice-setup.html to review and re-run setup.",
      ].join("\n"),
      failingChecks: target.map((c) => ({
        id: c.id || c.name || "unknown",
        reason: c.reason || c.message || c.detail || "Check failed",
      })),
      fixHref: "/voice-setup.html",
    };
  }

  if (path === "/api/chat" && req.method === "POST") {
    // The one instant the browser and the server can both name: arrival here.
    const arrivedAt = Date.now();
    const body = await readBody(req);
    const text = String(body.text || "").trim();
    const sessionId = String(body.sessionId || "web-main").replace(/[^a-zA-Z0-9._-]/g, "_");
    const speculativeId = String(body.speculativeId || "").trim();
    if (!text) {
      if (speculativeId) speculativePreviews.discard(sessionId, speculativeId);
      return json(res, 400, { error: "text required" });
    }

    if (VOICE_DIAG_QUERY_RE.test(text)) {
      if (speculativeId) speculativePreviews.discard(sessionId, speculativeId);
      const diagnostics = await collectSystemDiagnostics({
        config,
        calibration: loadVoiceCalibration(),
        rootDir: ROOT,
      });
      const result = formatVoiceDiagnosticsReply(diagnostics);
      return json(res, 200, {
        ok: true,
        type: "diagnostics",
        reply: result.reply,
        failingChecks: result.failingChecks,
        fixHref: result.fixHref,
      });
    }
    
    const idempotencyKey = normalizeIdempotencyKey(
      req.headers["idempotency-key"] ?? body.idempotencyKey ?? null,
    );
    const lastEventId = String(req.headers["last-event-id"] || body.lastEventId || "").trim() || null;

    // Speech-recognition confidence as the client carried it (issue #171): a
    const confidence = Object.hasOwn(body, "confidence")
      ? (Number.isFinite(body.confidence) && body.confidence >= 0 && body.confidence <= 1 ? body.confidence : null)
      : undefined;

    // The browser's marks, whitelisted to five numbers. Whatever else a client
    // sends — a transcript, a prompt, an object — is dropped here rather than in
    // the log, and a missing mark stays null instead of becoming a perfect zero.
    const stages = normalizeStages(body.timing);
    const markFirstTextWritten = () => {
      if (stages.firstTokenMs === null) stages.firstTokenMs = Math.max(0, Date.now() - arrivedAt);
    };

    const abort = new AbortController();
    const acquired = turnStreams.acquireTurn({
      sessionId,
      idempotencyKey,
      resumable: Boolean(idempotencyKey),
      abortController: abort,
    });

    if (acquired.duplicate) {
      // A replay must not leave a second, unused preview behind. If the original
      // turn already took it, this is a harmless no-op.
      if (speculativeId) speculativePreviews.discard(sessionId, speculativeId);
      if (acquired.evicted || !acquired.turn) {
        return json(res, 410, {
          error: "already evicted — this Idempotency-Key already ran and its replay buffer expired",
          evicted: true,
          turnId: acquired.turnId || null,
        });
      }
      attachTurnStream(res, {
        sessionId,
        turn: acquired.turn,
        lastEventId,
        idempotentReplay: true,
      });
      return;
    }

    const turn = acquired.turn;
    attachTurnStream(res, { sessionId, turn });
    let speculative = null;

    // Approval replies typed into the panel ("yes" / "no").
    if (pendingApprovalsFor(sessionId).length) {
      const yes = /^(yes|y|allow|ok|approve)$/i.test(text);
      const no = /^(no|n|deny|stop|cancel)$/i.test(text);
      if (yes || no) {
        if (speculativeId) speculativePreviews.discard(sessionId, speculativeId);
        answerApprovalFor({ sessionId, channel: "web" }, yes);
        turn.emit("final", { text: yes ? "✦ Allowed. On it." : "✦ Denied — I'll leave that alone.", trace: [], sessionId });
        turn.finish();
        return;
      }
    }
    try {
      if (speculativeId) speculative = speculativePreviews.take(sessionId, speculativeId);
      const modelReply = await modelCommand(text);
      if (modelReply !== null) {
        turn.emit("final", { text: modelReply, trace: [], sessionId });
        turn.finish();
        return;
      }
      const attachments = takeAttachments(body.attachments, sessionId);
      // Barge-in / stop / closed tab: explicit cancellation arrives through

      const result = await runAgent({
        sessionId,
        text,
        attachments,
        channel: "web",
        target: sessionId,
        confidence,
        speculative,
        stages,
        stageAnchor: arrivedAt,
        signal: abort.signal,
        onEvent: (event) => {
          // First assistant text on the wire. The agent marks this too, for
          // turns that produce their answer in one piece; first real mark wins.
          if (event?.type === "delta") markFirstTextWritten();
          turn.emit("step", event);
        },
      });
      turn.emit("final", {
        text: result.text,
        error: result.error || null,
        ms: result.ms,
        firstTextMs: result.firstTextMs,
        trace: result.trace,
        guard: result.guard || [],
        ...(result.outcome ? { outcome: result.outcome } : {}),
        // What the turn actually read, and which of it the reply cited. The panel
        // renders this; a channel that only carries text gets the footer instead.
        sources: result.sources || [],
        // What the turn planned and what the tools actually counted. The panel
        // renders these beside the steps; a channel that only carries text
        // already has the footer in `result.text` (issue #136).
        ...(result.plan ? { plan: result.plan } : {}),
        ...(result.receiptSummary ? { receiptSummary: result.receiptSummary } : {}),
        sessionId,
      });
    } catch (err) {
      // The client gets a stable sentence; the detail goes to the server log.
      // An internal error message is a map of the internals, and this stream is
      // reachable from any device on the LAN.
      console.error("[quasnooze] chat failed:", err);
      turn.emit("error", { message: "the agent hit an internal error — see the server log" });
    } finally {
      // If an early return or error prevented the agent from settling the
      // preview, record an honest discard. The cache callback is idempotent.
      speculative?.onOutcome?.(false);
      turn.finish();
    }
    return;
  }

  if (path === "/api/approve" && req.method === "POST") {
    const body = await readBody(req);
    if (typeof body.allowed !== "boolean") {
      return json(res, 400, { ok: false, error: "allowed must be a boolean" });
    }
    const sessionId = typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : "";
    const ok = answerApproval(String(body.id || ""), body.allowed, { sessionId, requireSession: true });
    return json(res, ok ? 200 : 404, { ok });
  }

  if (path === "/api/events") {
    const stream = sse(res);
    const send = (event, data) => stream.send(event, data);
    subscribers.add(send);
    stream.send("hello", { at: new Date().toISOString(), pending: pendingReminders().length });
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        cleanup();
      }
    }, 25_000);
    if (typeof keepAlive.unref === "function") keepAlive.unref();
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepAlive);
      subscribers.delete(send);
    };
    res.on("close", cleanup);
    res.on("error", cleanup);
    req.on("aborted", cleanup);
    return; // stays open
  }

  if (path === "/api/reminders") {
    if (req.method === "GET") {
      return json(res, 200, {
        pending: pendingReminders().sort((a, b) => String(a.at).localeCompare(String(b.at))),
        recent: loadReminders().filter((r) => r.fired).slice(-10),
      });
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { error: "Send a JSON reminder object." });
      }
      if (body.id) {
        const patch = {};
        if (typeof body.text === "string") {
          const t = body.text.trim();
          if (!t || t.length > 500) return json(res, 400, { error: "Reminder text must be 1–500 characters." });
          patch.text = t;
        }
        if (body.at !== undefined) {
          const parsedAt = parseStrictIsoOffset(String(body.at), { exact: true });
          const ts = parsedAt?.valid ? parsedAt.utcMs : NaN;
          if (!Number.isFinite(ts) || ts <= Date.now()) return json(res, 400, { error: "Reminder time must be a valid future ISO date/time with timezone offset." });
          patch.at = new Date(ts).toISOString();
        }
        if (typeof body.cancelled === "boolean") patch.cancelled = body.cancelled;
        const updated = updateReminder(String(body.id), patch);
        return updated ? json(res, 200, updated) : json(res, 404, { error: "Reminder not found." });
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 500) return json(res, 400, { error: "Reminder text must be 1–500 characters." });
      const parsedAt = parseStrictIsoOffset(String(body.at || ""), { exact: true });
      const ts = parsedAt?.valid ? parsedAt.utcMs : NaN;
      if (!Number.isFinite(ts) || ts <= Date.now()) return json(res, 400, { error: "Reminder time must be a valid future ISO date/time with timezone offset." });
      const allowDuplicate = body.allowDuplicate === true;
      const minuteBucket = Math.floor(ts / 60_000);
      const dup = allowDuplicate ? null : pendingReminders().find(
        (r) => String(r.text || "").trim().toLowerCase() === text.toLowerCase() && Math.floor(Date.parse(r.at) / 60_000) === minuteBucket,
      );
      if (dup) return json(res, 200, { ...dup, duplicate: true });
      const reminder = addReminder({
        id: `rem-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`,
        text,
        at: new Date(ts).toISOString(),
        channel: "web",
        fired: false,
        cancelled: false,
        createdAt: new Date().toISOString(),
      });
      return json(res, 201, reminder);
    }
    if (req.method === "DELETE") {
      const id = url.searchParams.get("id");
      return json(res, 200, { removed: id ? removeReminder(id) : 0 });
    }
    return json(res, 405, { error: "Use GET, POST or DELETE." });
  }

  if (path === "/api/approvals" && req.method === "GET") {
    return json(res, 200, pendingApprovals());
  }

  if (path === "/api/memory") {
    // This is an owner API under the existing server authentication boundary;
    // model tool arguments never select a scope or provenance.
    try {
      if (req.method === "GET") return json(res, 200, loadMemory({ scope: url.searchParams.get("scope") || config.memoryScope }));
      if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
      const body = await readBody(req);
      const scope = body.scope || config.memoryScope;
      if (body.forget) return json(res, 200, forget(body.forget, { scope }));
      if (body.correct && typeof body.correct === "object") return json(res, 200, correctMemory(body.correct.id, body.correct.fact, { scope, source: body.correct.source }));
      if (body.fact) return json(res, 200, remember(body.fact, body.tag, { scope, source: body.source }));
      if (typeof body.profile === "object" && body.profile) {
        const memory = loadMemory();
        memory.profile = { ...memory.profile, ...body.profile };
        return json(res, 200, saveMemory(memory));
      }
      return json(res, 400, { error: "nothing to do" });
    } catch (err) {
      if (err instanceof HTTPError) throw err;
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/voice/providers" && req.method === "GET") {
    const detected = detectVoiceProviders({
      config,
      calibration: loadVoiceCalibration(),
      rootDir: ROOT,
    });
    return json(res, 200, {
      ...detected,
      maturity: "ENGINEERING_PREVIEW",
      hardwareVoiceVerified: false,
      cloudEgress: false,
      languages: SUPPORTED_VOICE_LANGUAGES,
      adapters: listVoiceProviders(),
      activeSelection: desktop.voiceProviders.getActive(),
    });
  }

  if (path === "/api/system/diagnostics" && req.method === "GET") {
    const diagnostics = await collectSystemDiagnostics({
      config,
      calibration: loadVoiceCalibration(),
      rootDir: ROOT,
    });
    return json(res, 200, diagnostics);
  }

  if (path === "/api/onboarding") {
    if (req.method === "GET") {
      const state = loadOnboardingState() || defaultOnboardingState();
      return json(res, 200, { steps: ONBOARDING_STEPS, state });
    }
    if (req.method === "POST") {
      const body = await readBody(req, 16_000);
      try {
        const existing = loadOnboardingState() || defaultOnboardingState();
        const next = validateOnboardingPatch(body, existing);
        saveOnboardingState(next);
        // Keep voice calibration localOnly synced when user sets privacy preference.
        if (body && body.privacy && typeof body.privacy.localOnly === "boolean") {
          const cal = loadVoiceCalibration();
          saveVoiceCalibration(validateCalibrationProfile({
            ...(cal || {}),
            localOnly: body.privacy.localOnly,
          }));
        }
        return json(res, 200, { steps: ONBOARDING_STEPS, state: next });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    return json(res, 405, { error: "Use GET or POST." });
  }

  if (path === "/api/onboarding/ollama/pull" && req.method === "POST") {
    const body = await readBody(req, 4_000);
    if (!body || body.consent !== true) {
      return json(res, 400, { error: "Explicit user consent (consent: true) is required before downloading a model." });
    }
    const model = typeof body.model === "string" ? body.model.trim() : "";
    if (!model || !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/.test(model)) {
      return json(res, 400, { error: "Invalid model name." });
    }
    const ollamaBase = String(config.llm?.ollamaUrl || config.ollamaUrl || "http://127.0.0.1:11434").replace(/\/+$/, "");
    let parsed;
    try { parsed = new URL(ollamaBase); } catch { return json(res, 400, { error: "Invalid OLLAMA_HOST URL." }); }
    if (!["127.0.0.1", "localhost", "::1"].includes(parsed.hostname)) {
      return json(res, 403, { error: "Model pull only targets loopback Ollama instances." });
    }
    const stream = sse(res);
    const ac = new AbortController();
    req.on("close", () => ac.abort());
    try {
      const upstream = await fetch(`${ollamaBase}/api/pull`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, stream: true }),
        signal: ac.signal,
      });
      if (!upstream.ok || !upstream.body) {
        stream.send("error", { message: `Ollama returned HTTP ${upstream.status}. Ensure Ollama is installed and running.` });
        stream.close();
        return;
      }
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          try {
            const evt = JSON.parse(line);
            const pct = evt.total ? Math.round((Number(evt.completed || 0) / evt.total) * 100) : null;
            stream.send("progress", { status: evt.status || "pulling", completed: evt.completed || 0, total: evt.total || 0, percent: pct });
          } catch { /* skip malformed line */ }
        }
      }
      stream.send("done", { model, status: "ready" });
    } catch (err) {
      if (err.name === "AbortError") {
        stream.send("cancelled", { model });
      } else {
        stream.send("error", { message: "Could not reach local Ollama. Install/start Ollama and retry." });
      }
    } finally {
      stream.close();
    }
    return;
  }

  if (path === "/api/documents/library" && req.method === "GET") {
    return json(res, 200, docLibrary.snapshot());
  }

  if (path === "/api/documents/folders") {
    if (req.method === "POST") {
      const body = await readBody(req, 8_000);
      try {
        const folder = docLibrary.addFolder(body || {});
        const state = await docLibrary.reindex();
        return json(res, 201, { folder, library: state });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "DELETE") {
      const id = url.searchParams.get("id") || "";
      if (!id) return json(res, 400, { error: "Provide folder id." });
      const result = docLibrary.removeFolder(id);
      return json(res, 200, { ...result, library: docLibrary.snapshot() });
    }
    return json(res, 405, { error: "Use POST or DELETE." });
  }

  if (path === "/api/documents/control" && req.method === "POST") {
    const body = await readBody(req, 4_000);
    const action = String(body?.action || "");
    if (action === "pause") {
      docLibrary.setPaused(true);
      return json(res, 200, docLibrary.snapshot());
    }
    if (action === "resume") {
      docLibrary.setPaused(false);
      return json(res, 200, await docLibrary.reindex());
    }
    if (action === "reindex") {
      return json(res, 200, await docLibrary.reindex({ force: Boolean(body?.force) }));
    }
    return json(res, 400, { error: "Unknown action. Use pause, resume, or reindex." });
  }

  if (path === "/api/documents/search" && req.method === "GET") {
    try {
      const result = await docLibrary.search({
        query: url.searchParams.get("q") || "",
        ext: url.searchParams.get("ext") || "",
        days: Number(url.searchParams.get("days") || 0),
        folderId: url.searchParams.get("folderId") || "",
        limit: Number(url.searchParams.get("limit") || 8),
      });
      return json(res, 200, result);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/documents/ask" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    try {
      const result = await docLibrary.ask({
        question: String(body?.question || ""),
        ext: String(body?.ext || ""),
        days: Number(body?.days || 0),
        folderId: String(body?.folderId || ""),
      });
      return json(res, 200, result);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/documents/preview" && req.method === "GET") {
    try {
      const target = url.searchParams.get("path") || "";
      const result = await docLibrary.preview({
        path: target,
        start: Number(url.searchParams.get("start") || 1),
        end: Number(url.searchParams.get("end") || 80),
      });
      return json(res, result.deleted ? 404 : 200, result);
    } catch (err) {
      return json(res, 403, { error: err.message });
    }
  }

  if (path === "/api/documents/compare" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    try {
      const result = await docLibrary.compare({
        leftPath: String(body?.leftPath || ""),
        rightPath: String(body?.rightPath || ""),
      });
      return json(res, 200, result);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  /* ───────────── Phase 5B: Reversible Intelligent File Organization ───────────── */

  if (path === "/api/organize/state" && req.method === "GET") {
    return json(res, 200, fileOrganizer.getOverview());
  }

  if (path === "/api/organize/folders") {
    if (req.method === "POST") {
      const body = await readBody(req, 8_000);
      try {
        const folder = fileOrganizer.approveFolder(body?.path, body?.label);
        return json(res, 201, { folder, overview: fileOrganizer.getOverview() });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "DELETE") {
      const id = url.searchParams.get("id") || "";
      const removed = fileOrganizer.removeFolder(id);
      return json(res, removed ? 200 : 404, { removed, overview: fileOrganizer.getOverview() });
    }
    return json(res, 405, { error: "Use POST or DELETE." });
  }

  if (path === "/api/organize/scan" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    try {
      const result = await fileOrganizer.scanFolder({
        folderId: String(body?.folderId || ""),
        includeDuplicates: body?.includeDuplicates !== false,
        inactiveDays: Number(body?.inactiveDays || 0),
      });
      return json(res, 200, result);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/organize/plan" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    try {
      const plan = await fileOrganizer.createPlan({
        folderId: String(body?.folderId || ""),
        strategy: String(body?.strategy || "category"),
        request: String(body?.request || ""),
        renamePattern: typeof body?.renamePattern === "string" ? body.renamePattern : "{date}_{category}_{index}",
        customTemplate: typeof body?.customTemplate === "string" ? body.customTemplate : "{year}/{category}",
        selectedPaths: Array.isArray(body?.selectedPaths) ? body.selectedPaths : null,
        conflictMode: body?.conflictMode === "rename_suffix" ? "rename_suffix" : "skip",
        includeNested: body?.includeNested === true,
        excludeExts: Array.isArray(body?.excludeExts) ? body.excludeExts : (typeof body?.excludeExts === "string" ? body.excludeExts : []),
        includeExts: Array.isArray(body?.includeExts) ? body.includeExts : (typeof body?.includeExts === "string" ? body.includeExts : []),
      });
      return json(res, 200, plan);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/organize/execute" && req.method === "POST") {
    const body = await readBody(req, 128_000);
    try {
      const out = await fileOrganizer.executePlan({
        planId: String(body?.planId || ""),
        planHash: String(body?.planHash || ""),
        approved: body?.approved === true,
        selectedOpIds: Array.isArray(body?.selectedOpIds) ? body.selectedOpIds : null,
        overrides: body?.overrides && typeof body.overrides === "object" ? body.overrides : null,
        conflictMode: body?.conflictMode === "rename_suffix" ? "rename_suffix" : (body?.conflictMode === "skip" ? "skip" : null),
        turnId: typeof body?.turnId === "string" ? body.turnId : null,
      });
      return json(res, 200, out);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/organize/cancel" && req.method === "POST") {
    return json(res, 200, fileOrganizer.cancelActiveBatch());
  }

  if (path === "/api/organize/batches" && req.method === "GET") {
    return json(res, 200, { batches: fileOrganizer.getOverview().batches, recoveryIssues: fileOrganizer.listRecoveryIssues() });
  }

  if (path.startsWith("/api/organize/batches/") && path.endsWith("/undo-preview") && req.method === "GET") {
    const batchId = decodeURIComponent(path.slice("/api/organize/batches/".length, -"/undo-preview".length));
    try {
      return json(res, 200, await fileOrganizer.previewUndo(batchId));
    } catch (err) {
      return json(res, 404, { error: err.message });
    }
  }

  if (path.startsWith("/api/organize/batches/") && path.endsWith("/summary") && req.method === "GET") {
    const batchId = decodeURIComponent(path.slice("/api/organize/batches/".length, -"/summary".length));
    try {
      return json(res, 200, fileOrganizer.exportBatchSummary(batchId));
    } catch (err) {
      return json(res, 404, { error: err.message });
    }
  }

  if (path === "/api/organize/undo" && req.method === "POST") {
    const body = await readBody(req, 32_000);
    try {
      const result = await fileOrganizer.undoBatch({
        batchId: String(body?.batchId || ""),
        opIds: Array.isArray(body?.opIds) ? body.opIds : null,
      });
      return json(res, 200, result);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/organize/retry" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    try {
      return json(res, 200, await fileOrganizer.retryFailed(String(body?.batchId || "")));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Native Windows folder picker (cleanly falls back to manual path input on Linux/macOS/headless)
  if (path === "/api/organize/pick-folder" && req.method === "POST") {
    if (process.platform !== "win32") {
      return json(res, 200, { supported: false, message: "Native folder picker is available on Windows desktop; enter or paste the full folder path instead." });
    }
    try {
      const ps = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
        "$d.Description = 'Select a folder to approve for Quasnooze'",
        "$d.ShowNewFolderButton = $false",
        "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }",
      ].join("; ");
      const r = spawnSync("powershell.exe", ["-NoProfile", "-STA", "-Command", ps], { encoding: "utf8", timeout: 60_000 });
      const selected = String(r.stdout || "").trim();
      return json(res, 200, { supported: true, path: selected, cancelled: !selected });
    } catch (err) {
      return json(res, 500, { supported: true, error: err.message });
    }
  }

  /* ───────────── Phase 5C: Teachable, Verified Personal Workflows ───────────── */

  if (path === "/api/workflows" && req.method === "GET") {
    return json(res, 200, workflowStudio.getOverview());
  }

  if (path === "/api/workflows" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    try {
      const workflow = workflowStudio.createWorkflow(body || {});
      return json(res, 201, { workflow, overview: workflowStudio.getOverview() });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/workflows/parse" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    return json(res, 200, workflowStudio.parseWorkflowRequest(String(body?.request || ""), { defaultTimezone: config.timezone }));
  }

  if (path === "/api/workflows/import" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    try {
      const workflow = workflowStudio.importWorkflow(body || {});
      return json(res, 201, { workflow, overview: workflowStudio.getOverview() });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/workflows/schedules/control" && req.method === "POST") {
    const body = await readBody(req, 4_000);
    if (body?.action === "emergency_stop") {
      return json(res, 200, { ...workflowStudio.emergencyStopAll(), overview: workflowStudio.getOverview() });
    }
    return json(res, 200, { ...workflowStudio.setAllSchedulesPaused(Boolean(body?.paused)), overview: workflowStudio.getOverview() });
  }

  if (path === "/api/workflows/teach/start" && req.method === "POST") {
    const body = await readBody(req, 4_000);
    return json(res, 200, { session: workflowStudio.startTeaching(String(body?.name || "Taught workflow")) });
  }

  if (path === "/api/workflows/teach/record" && req.method === "POST") {
    const body = await readBody(req, 16_000);
    try {
      return json(res, 200, { session: workflowStudio.recordTaughtAction(body || {}) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/workflows/teach/stop" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    try {
      const out = workflowStudio.stopTeaching({ save: body?.save === true, description: String(body?.description || "") });
      return json(res, 200, { ...out, overview: workflowStudio.getOverview() });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path.startsWith("/api/workflows/runs/") && path.endsWith("/control") && req.method === "POST") {
    const execId = decodeURIComponent(path.slice("/api/workflows/runs/".length, -"/control".length));
    const body = await readBody(req, 4_000);
    return json(res, 200, workflowStudio.controlRun(execId, String(body?.action || "")));
  }

  if (path.startsWith("/api/workflows/")) {
    const rest = path.slice("/api/workflows/".length);
    const parts = rest.split("/").filter(Boolean);
    const id = decodeURIComponent(parts[0] || "");
    const sub = parts[1] || "";

    if (!sub && req.method === "PATCH") {
      const body = await readBody(req, 64_000);
      try {
        const workflow = workflowStudio.updateWorkflow(id, body || {}, body?.changeSummary || "Updated workflow");
        return json(res, 200, { workflow, overview: workflowStudio.getOverview() });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (!sub && req.method === "DELETE") {
      const removed = workflowStudio.deleteWorkflow(id);
      return json(res, removed ? 200 : 404, { removed, overview: workflowStudio.getOverview() });
    }
    if (sub === "export" && req.method === "GET") {
      try {
        return json(res, 200, workflowStudio.exportWorkflow(id));
      } catch (err) {
        return json(res, 404, { error: err.message });
      }
    }
    if (sub === "duplicate" && req.method === "POST") {
      try {
        const workflow = workflowStudio.duplicateWorkflow(id);
        return json(res, 201, { workflow, overview: workflowStudio.getOverview() });
      } catch (err) {
        return json(res, 404, { error: err.message });
      }
    }
    if (sub === "restore" && req.method === "POST") {
      const body = await readBody(req, 4_000);
      try {
        const workflow = workflowStudio.restoreVersion(id, Number(body?.version || 1));
        return json(res, 200, { workflow, overview: workflowStudio.getOverview() });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (sub === "run" && req.method === "POST") {
      const body = await readBody(req, 32_000);
      try {
        const execution = await workflowStudio.executeWorkflow({
          workflowId: id,
          params: body?.params || {},
          approved: body?.approved === true,
          dryRun: body?.dryRun === true,
          triggerSource: body?.triggerSource === "schedule" ? "schedule" : "manual",
          resumeExecutionId: body?.resumeExecutionId || null,
          idempotencyKey: String(body?.idempotencyKey || ""),
        });
        return json(res, 200, { execution, overview: workflowStudio.getOverview() });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }

  if (path === "/api/voice/calibration") {
    if (req.method === "GET") {
      const saved = loadVoiceCalibration();
      return json(res, 200, {
        profile: saved,
        summary: saved ? buildCalibrationSummary(saved) : null,
        phrases: CALIBRATION_PHRASES,
      });
    }
    if (req.method === "POST") {
      const body = await readBody(req, 16_000);
      try {
        const profile = validateCalibrationProfile(body);
        saveVoiceCalibration(profile);
        return json(res, 200, { profile, summary: buildCalibrationSummary(profile) });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    return json(res, 405, { error: "Use GET or POST." });
  }

  if (path === "/api/tasks") {
    if (req.method === "GET") {
      const view = (url.searchParams.get("view") || "").toLowerCase();
      const tasks = loadTasks();
      if (!view || view === "all") return json(res, 200, tasks);
      const nowMs = Date.now();
      const tz = config.timezone;
      const today = zonedWallParts(new Date(nowMs), tz);
      const sameDay = (iso) => {
        const ms = Date.parse(String(iso || ""));
        if (!Number.isFinite(ms)) return false;
        const p = zonedWallParts(new Date(ms), tz);
        return p.year === today.year && p.month === today.month && p.day === today.day;
      };
      if (view === "open") return json(res, 200, tasks.filter((t) => !t.done && !t.cancelled));
      if (view === "completed") return json(res, 200, tasks.filter((t) => Boolean(t.done) && !t.cancelled));
      if (view === "cancelled") return json(res, 200, tasks.filter((t) => Boolean(t.cancelled) && !t.done));
      if (view === "overdue") return json(res, 200, tasks.filter((t) => !t.done && !t.cancelled && t.dueAt && Date.parse(t.dueAt) < nowMs));
      if (view === "today") return json(res, 200, tasks.filter((t) => !t.done && !t.cancelled && t.dueAt && sameDay(t.dueAt)));
      if (view === "upcoming") return json(res, 200, tasks.filter((t) => !t.done && !t.cancelled && t.dueAt && Date.parse(t.dueAt) >= nowMs && !sameDay(t.dueAt)));
      return json(res, 400, { error: "Unknown task view. Use all, open, today, upcoming, overdue, completed, or cancelled." });
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { error: "Send a JSON task object." });
      }
      if (body.id) {
        if (body.done === true && body.cancelled === true) {
          return json(res, 400, { error: "A task cannot be both completed and cancelled at the same time." });
        }
        let validationError = null;
        const nowIso = new Date().toISOString();
        const updated = updateTask(body.id, (existing) => {
          const next = { ...existing };
          if (body.cancelled === true) {
            next.cancelled = true;
            next.done = false;
            next.cancelledAt = existing.cancelledAt || nowIso;
            delete next.completedAt;
          } else if (body.done === true) {
            next.done = true;
            next.cancelled = false;
            next.completedAt = existing.completedAt || nowIso;
            delete next.cancelledAt;
          } else {
            if (body.done === false) {
              next.done = false;
              delete next.completedAt;
            }
            if (body.cancelled === false) {
              next.cancelled = false;
              delete next.cancelledAt;
            }
          }
          if (body.clearDueAt === true || body.dueAt === null) {
            delete next.dueAt;
          } else if (body.dueAt !== undefined) {
            const parsedDue = parseStrictIsoOffset(String(body.dueAt), { exact: true });
            if (!parsedDue?.valid || parsedDue.utcMs <= Date.now()) {
              validationError = "Task dueAt must be a valid future ISO date/time with timezone offset.";
              return null;
            }
            next.dueAt = new Date(parsedDue.utcMs).toISOString();
          }
          if (typeof body.title === "string") {
            const title = body.title.trim();
            if (!title || title.length > 300) {
              validationError = "Task title must be 1–300 characters.";
              return null;
            }
            next.title = title;
          }
          next.updatedAt = nowIso;
          return next;
        });
        if (validationError) return json(res, 400, { error: validationError });
        if (!updated) return json(res, 404, { error: "Task not found." });
        return json(res, 200, updated);
      }
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 300) return json(res, 400, { error: "Task title must be 1–300 characters." });
      let dueAt;
      if (body.dueAt !== undefined && body.dueAt !== null && String(body.dueAt).trim() !== "") {
        const parsedDue = parseStrictIsoOffset(String(body.dueAt), { exact: true });
        if (!parsedDue?.valid || parsedDue.utcMs <= Date.now()) {
          return json(res, 400, { error: "Task dueAt must be a valid future ISO date/time with timezone offset." });
        }
        dueAt = new Date(parsedDue.utcMs).toISOString();
      }
      const allowDuplicate = body.allowDuplicate === true;
      const dueBucket = dueAt ? Math.floor(Date.parse(dueAt) / 60_000) : null;
      const existingOpen = allowDuplicate ? null : loadTasks().find((t) => {
        if (t.done || t.cancelled) return false;
        if (String(t.title || "").trim().toLowerCase() !== title.toLowerCase()) return false;
        const otherBucket = t.dueAt ? Math.floor(Date.parse(t.dueAt) / 60_000) : null;
        return otherBucket === dueBucket;
      });
      if (existingOpen) return json(res, 200, { ...existingOpen, duplicate: true });
      const task = saveTask({
        id: `task-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`,
        title,
        done: false,
        cancelled: false,
        ...(dueAt ? { dueAt } : {}),
        createdAt: new Date().toISOString(),
      });
      return json(res, 201, task);
    }
    if (req.method === "DELETE") {
      const id = url.searchParams.get("id");
      return json(res, 200, { removed: id ? deleteTask(id) : 0 });
    }
    return json(res, 405, { error: "Use GET, POST or DELETE." });
  }

  if (path === "/api/beta/readiness" && req.method === "GET") {
    const diag = await collectSystemDiagnostics({
      config,
      calibration: loadVoiceCalibration(),
      rootDir: ROOT,
      includeGpu: false,
    });
    const onboarding = loadOnboardingState() || defaultOnboardingState();
    const calibration = loadVoiceCalibration();
    const ollamaOk = diag.ollama?.reachable === true;
    const modelPresent = ollamaOk && Array.isArray(diag.ollama?.models) && diag.ollama.models.length > 0;
    const localVoice = Array.isArray(diag.voiceProviders) && diag.voiceProviders.some((p) => p.local && p.available);
    const items = [
      { id: "service", label: "Quasnooze local service", ok: true, detail: "Running on this computer." },
      { id: "ollama", label: "Local AI engine (Ollama)", ok: ollamaOk, detail: ollamaOk ? "Reachable on localhost." : "Not running — start Ollama for open-ended AI chat.", fix: "Install or start Ollama, then click Re-check." },
      { id: "model", label: "Local AI model installed", ok: modelPresent, detail: modelPresent ? `${diag.ollama.models.length} model(s) installed.` : "No local model detected yet.", fix: "Pull a recommended model (e.g. ollama pull qwen4:8b) or use Setup." },
      { id: "voice", label: "Local voice engine", ok: localVoice, detail: localVoice ? "At least one local voice option is available." : "Voice is optional — typed chat always works.", fix: "Run Voice Calibration or start Quasnooze Desktop on Windows." },
    ];
    return json(res, 200, {
      readyForChat: ollamaOk && modelPresent,
      readyWithoutModel: true,
      summary: ollamaOk && modelPresent
        ? "Ready for local AI chat, tools, documents, file organization, and workflows."
        : "Core tools work now (tasks, reminders, memory, documents, file organizer, workflows). Start Ollama and install a model for open-ended AI answers.",
      items,
      worksWithoutModel: [
        "Time, date, and calculator",
        "Tasks, reminders, and local memory",
        "Private document search and citations",
        "Preview-first file organization and undo",
        "Manual workflows and verification receipts",
      ],
      permissions: onboarding.permissions,
      privacy: {
        localOnly: calibration?.localOnly !== false,
        telemetry: false,
      },
      technical: {
        provider: config.provider,
        model: config.model,
        platform: diag.system?.platform || process.platform,
        memoryGb: diag.system?.totalMemoryGb ?? null,
        ollamaModels: diag.ollama?.models || [],
      },
    });
  }

  if (path === "/api/beta/feedback") {
    if (req.method === "GET") {
      return json(res, 200, { categories: FEEDBACK_CATEGORIES, excludedByDefault: EXCLUDED_BY_DEFAULT, entries: betaFeedback.list() });
    }
    if (req.method === "POST") {
      const body = await readBody(req, 16_000);
      try {
        const entry = betaFeedback.add(body, { model: config.model, appVersion: "1.0.0" });
        betaMetrics.recordEvent("feature_used", { feature: "beta_feedback" });
        return json(res, 201, { entry });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "DELETE") {
      const id = url.searchParams.get("id");
      if (id) return json(res, 200, { removed: betaFeedback.remove(id) });
      betaFeedback.clear();
      return json(res, 200, { cleared: true });
    }
    return json(res, 405, { error: "Use GET, POST or DELETE." });
  }

  if (path === "/api/beta/feedback/export" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    const includeDiagnostics = body?.includeDiagnostics === true;
    const diagnostics = includeDiagnostics
      ? await collectSystemDiagnostics({ config, calibration: loadVoiceCalibration(), rootDir: ROOT })
      : null;
    const pkg = betaFeedback.buildExportPackage({
      entryIds: Array.isArray(body?.entryIds) ? body.entryIds : null,
      includeDiagnostics,
      diagnostics,
      appVersion: "1.0.0",
      model: config.model,
    });
    return json(res, 200, pkg);
  }

  if (path === "/api/beta/metrics") {
    if (req.method === "GET") return json(res, 200, betaMetrics.summary());
    if (req.method === "POST") {
      const body = await readBody(req, 4_000);
      if (typeof body?.enabled === "boolean") betaMetrics.setEnabled(body.enabled);
      if (typeof body?.event === "string") betaMetrics.recordEvent(body.event, body.payload || {});
      return json(res, 200, betaMetrics.summary());
    }
    if (req.method === "DELETE") {
      betaMetrics.clear();
      return json(res, 200, betaMetrics.summary());
    }
    return json(res, 405, { error: "Use GET, POST or DELETE." });
  }

  if (path === "/api/beta/demo") {
    if (req.method === "GET") return json(res, 200, betaDemo.status());
    if (req.method === "POST") {
      const body = await readBody(req, 4_000);
      try {
        // Phase 9G fix: [DEMO] activity MUST NOT contaminate genuine user engagement metrics.
        if (body?.action === "start" || body?.action === "restart") {
          const state = betaDemo.start();
          return json(res, 200, { ...betaDemo.status(), state });
        }
        if (body?.action === "step" && typeof body.stepId === "string") {
          const result = betaDemo.runStep(body.stepId);
          return json(res, 200, result);
        }
        return json(res, 400, { error: "Use action: start, restart, or step with stepId." });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "DELETE") {
      return json(res, 200, betaDemo.cleanup());
    }
    return json(res, 405, { error: "Use GET, POST or DELETE." });
  }

  if (path === "/api/beta/runtime-stats" && req.method === "GET") {
    const mem = process.memoryUsage();
    const cpuDelta = process.cpuUsage(prevBackendCpu);
    prevBackendCpu = process.cpuUsage();
    const stats = {
      source: "quasnooze_backend_process",
      pid: process.pid,
      platform: process.platform,
      uptimeSec: Math.round(process.uptime() * 10) / 10,
      rssMb: Math.round((mem.rss / 1048576) * 100) / 100,
      heapUsedMb: Math.round((mem.heapUsed / 1048576) * 100) / 100,
      heapTotalMb: Math.round((mem.heapTotal / 1048576) * 100) / 100,
      externalMb: Math.round((mem.external / 1048576) * 100) / 100,
      arrayBuffersMb: Math.round(((mem.arrayBuffers || 0) / 1048576) * 100) / 100,
      cpuUserMs: Math.round(cpuDelta.user / 1000),
      cpuSystemMs: Math.round(cpuDelta.system / 1000),
      eventLoopP50Ms: Math.round((backendLoopDelay.percentile(50) / 1e6) * 100) / 100,
      eventLoopP99Ms: Math.round((backendLoopDelay.percentile(99) / 1e6) * 100) / 100,
      activeHandles: typeof process._getActiveHandles === "function" ? process._getActiveHandles().length : null,
      activeRequests: typeof process._getActiveRequests === "function" ? process._getActiveRequests().length : null,
      pendingApprovals: pendingApprovals().length,
      sseSubscribers: subscribers.size,
      store: getStoreDiagnostics(),
    };
    backendLoopDelay.reset();
    return json(res, 200, stats);
  }

  if (path === "/api/beta/flagship-demo") {
    if (req.method === "GET") return json(res, 200, betaFlagship.status());
    if (req.method === "POST") {
      const body = await readBody(req, 4_000);
      try {
        if (body?.action === "propose") {
          const ollama = await probeOllama(config.llm?.ollamaUrl || config.ollamaUrl || "http://127.0.0.1:11434");
          const state = await betaFlagship.propose({ ollamaReachable: ollama?.reachable === true });
          return json(res, 200, state);
        }
        if (body?.action === "execute") {
          const state = await betaFlagship.executeApproved({ planId: body.planId, approved: body.approved });
          return json(res, 200, state);
        }
        if (body?.action === "undo") {
          const undone = await betaFlagship.undoLast();
          return json(res, 200, { ok: true, undone });
        }
        return json(res, 400, { error: "Use action: propose, execute (with planId and approved: true), or undo." });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "DELETE") {
      return json(res, 200, betaFlagship.cleanup());
    }
    return json(res, 405, { error: "Use GET, POST or DELETE." });
  }

  /* ───────────── Trust Center & Leadership APIs (#343/#356/#365-#369) ───────────── */

  if (path === "/api/hardware-profile" && req.method === "GET") {
    return json(res, 200, computeAdaptiveBudget({ totalMemBytes: totalmem(), cpuCount: cpus().length }));
  }

  if (path === "/api/capabilities" && req.method === "GET") {
    return json(res, 200, {
      summary: capabilitySummary(),
      capabilities: listCapabilities(),
    });
  }

  if (path === "/api/telemetry/preview" && req.method === "GET") {
    const hw = resolveHardwareProfile({ totalMemBytes: totalmem(), cpuCount: cpus().length });
    const osFamily = ["win32", "darwin", "linux"].includes(process.platform) ? process.platform : "other";
    const tier = ["low", "standard", "high"].includes(hw?.tier) ? hw.tier : "unknown";
    const now = new Date();
    const jan1 = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    const weekNum = Math.min(53, Math.max(1, Math.ceil(((now - jan1) / 86_400_000 + jan1.getUTCDay() + 1) / 7)));
    const week = `${now.getUTCFullYear()}-W${String(weekNum).padStart(2, "0")}`;
    const preview = previewTelemetryPayload({
      metrics: {
        schema: TELEMETRY_SCHEMA,
        window: week,
        appVersion: "1.0.0",
        osFamily,
        hardwareTier: tier,
        counters: {
          fastPathMatched: 0,
          fastPathFallback: 0,
          verificationVerified: 0,
          verificationContradicted: 0,
          verificationUnverified: 0,
          approvalsGranted: 0,
          approvalsDenied: 0,
        },
      },
      optedIn: false,
      offline: true,
    });
    return json(res, 200, preview);
  }

  if (path === "/api/recovery-plan" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    const plan = buildRecoveryPlan({
      receipts: Array.isArray(body?.receipts) ? body.receipts : [],
      plannedSteps: Array.isArray(body?.plannedSteps) ? body.plannedSteps : [],
      interrupted: Boolean(body?.interrupted),
    });
    return json(res, 200, { ...plan, summary: formatRecoverySummary(plan) });
  }

  if (path === "/api/recovery-plan/validate" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    const decision = validateRecoveryAction(body?.plan, body?.actionId);
    return json(res, decision.allowed ? 200 : 409, decision);
  }

  // ─── Verified recovery execution ───
  function planForStoredExecution(executionId) {
    const state = loadWorkflowsState() || {};
    const exec = (Array.isArray(state.executions) ? state.executions : []).find((e) => e.executionId === executionId);
    if (!exec) return null;
    const wf = (Array.isArray(state.workflows) ? state.workflows : []).find((w) => w.id === exec.workflowId) || null;
    const receipts = (exec.stepResults || []).map((r, idx) => ({
      stepIndex: idx,
      tool: r.action,
      label: r.label || r.action || `Step ${idx + 1}`,
      ok: r.status === "completed",
      status: r.status === "completed" ? (r.verified ? "verified" : "unverified") : r.status,
      error: r.error || "",
      journalId: r.status === "completed" && exec.undoBatchId ? exec.undoBatchId : null,
    }));
    const plannedSteps = ((wf?.steps) || []).map((s, idx) => ({
      stepIndex: idx,
      tool: s.action,
      label: s.label || s.action || `Step ${idx + 1}`,
    }));
    const plan = buildRecoveryPlan({
      receipts,
      plannedSteps,
      interrupted: exec.status === "RECOVERY_REQUIRED",
    });
    plan.executionId = exec.executionId;
    plan.workflowId = exec.workflowId || null;
    plan.executionStatus = exec.status || null;
    return { exec, wf, plan };
  }

  function newestRestorableJournalBatchId() {
    const journal = loadFileJournal();
    for (let i = journal.length - 1; i >= 0; i -= 1) {
      const entry = journal[i];
      if (entry.kind === "apply" && (entry.status === "applied" || entry.status === "pending")) return entry.batchId;
    }
    return null;
  }

  function verifyRestoredPaths(batchId) {
    const journal = loadFileJournal();
    const undone = journal.filter((e) => e.batchId === batchId && e.status === "undone");
    const missing = [];
    let verified = 0;
    for (const entry of undone) {
      if (existsSync(entry.source)) verified += 1;
      else missing.push(String(entry.source));
    }
    return { verified, missing };
  }

  async function resumeExecutionForRecovery({ executionId, workflowId, failedStepIndex }) {
    try {
      const found = planForStoredExecution(executionId);
      if (!found?.wf) return { blocked: true, reason: "the workflow definition for this execution no longer exists" };
      const catalog = new Map(ACTION_CATALOG.map((a) => [a.id, a]));
      const remaining = (found.wf.steps || []).slice(Math.max(0, Number(failedStepIndex) || 0));
      const gate = remaining.find((s) => s.action === "approval.gate");
      if (gate) return { blocked: true, reason: `resume would pass through the approval gate "${gate.label || gate.action}", which needs its own fresh approval` };
      const consequential = remaining.find((s) => catalog.get(s.action)?.consequential === true);
      if (consequential) return { blocked: true, reason: `resume would run consequential step "${consequential.label || consequential.action}" (${consequential.action}); re-run the workflow with approval instead` };
      const execution = await workflowStudio.executeWorkflow({
        workflowId: workflowId || found.wf.id,
        params: {},
        approved: true,
        dryRun: false,
        triggerSource: "manual",
        resumeExecutionId: executionId,
        idempotencyKey: `recovery:${executionId}`,
      });
      return { execution };
    } catch (err) {
      return { blocked: true, reason: String(err?.message || err).slice(0, 240) };
    }
  }

  function persistRecoveryReceipt(record) {
    const state = loadWorkflowsState() || {};
    const exec = (Array.isArray(state.executions) ? state.executions : []).find((e) => e.executionId === record.executionId);
    if (!exec) throw new Error("execution not found for receipt persistence");
    exec.recoveryReceipts = [...(Array.isArray(exec.recoveryReceipts) ? exec.recoveryReceipts : []), record].slice(-20);
    saveWorkflowsState(state);
  }

  if (path === "/api/recovery-plan/analyze" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    const executionId = String(body?.executionId || "").trim();
    if (!executionId) return json(res, 400, { error: "executionId is required" });
    const found = planForStoredExecution(executionId);
    if (!found) return json(res, 404, { error: `No stored execution "${executionId}".` });
    const approval = issueRecoveryApproval(found.plan);
    return json(res, 200, { plan: found.plan, summary: formatRecoverySummary(found.plan), approval });
  }

  if (path === "/api/recovery-plan/execute" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    const executionId = String(body?.executionId || "").trim();
    if (!executionId) return json(res, 400, { error: "executionId is required" });
    const found = planForStoredExecution(executionId);
    if (!found) return json(res, 404, { error: `No stored execution "${executionId}".` });
    try {
      const result = await executeVerifiedRecovery({
        plan: found.plan,
        executionId,
        actionId: String(body?.actionId || ""),
        approvalToken: String(body?.approvalToken || ""),
        deps: {
          newestRestorableBatchId: newestRestorableJournalBatchId,
          verifyRestored: (batchId) => verifyRestoredPaths(batchId),
          undoNewestBatch: async (ctx) => {
            const tool = TOOL_MAP.get("undo_last");
            if (!tool) throw new Error("undo_last tool is unavailable");
            return tool.run({}, ctx);
          },
          resumeExecution: resumeExecutionForRecovery,
          persistReceipt: persistRecoveryReceipt,
        },
      });
      return json(res, result.ok ? 200 : 409, result);
    } catch (err) {
      return json(res, 500, { error: String(err?.message || err).slice(0, 300) });
    }
  }

  if (path === "/api/cloud-escalation/preview" && req.method === "POST") {
    const body = await readBody(req, 128_000);
    return json(res, 200, buildEscalationPreview({
      provider: String(body?.provider || "openai-compatible"),
      model: String(body?.model || ""),
      payload: body?.payload && typeof body.payload === "object" ? body.payload : {},
      contextLabels: Array.isArray(body?.contextLabels) ? body.contextLabels : [],
      costPer1kTokensUsd: Number(body?.costPer1kTokensUsd || 0),
    }));
  }

  if (path === "/api/skills/verify-signature" && req.method === "POST") {
    const body = await readBody(req, 64_000);
    if (!body?.manifest || typeof body.manifest !== "object" || Array.isArray(body.manifest)) {
      return json(res, 400, { error: "manifest object is required" });
    }
    return json(res, 200, verifySkillManifestSignature({
      manifest: body.manifest,
      signature: body.signature ?? body.manifest.signature ?? null,
      publicKeyPem: String(body.publicKeyPem || ""),
    }));
  }

  if (path === "/api/skills" && req.method === "GET") {
    const scan = scanSkills();
    const items = (scan.skills || []).map((skill) => {
      const m = skill.manifest || {};
      const sigResult = verifySkillManifestSignature({
        manifest: m,
        signature: m.signature ?? null,
        publicKeyPem: String(m.publicKeyPem || ""),
      });
      return {
        id: m.id,
        name: m.name || m.id,
        version: m.version || "0.0.0",
        description: m.description || "",
        publisher: m.publisher || "local",
        locality: m.locality || "local-only",
        permissions: Array.isArray(m.permissions) ? m.permissions : [],
        exampleUtterances: Array.isArray(m.when?.triggers) ? m.when.triggers : [],
        task: m.when?.task || "",
        state: skill.state,
        enabled: skill.state === "enabled",
        signatureStatus: sigResult.status,
        signatureReason: sigResult.reason || "",
      };
    });
    return json(res, 200, { skills: items, errors: scan.errors || [] });
  }

  if (path === "/api/skills/enable" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    const id = String(body?.id || "").trim();
    if (!id) return json(res, 400, { error: "skill id is required" });
    const scan = scanSkills();
    const skill = (scan.skills || []).find((s) => s.manifest?.id === id);
    if (!skill) return json(res, 404, { error: `skill not found: ${id}` });
    const sigResult = verifySkillManifestSignature({
      manifest: skill.manifest,
      signature: skill.manifest.signature ?? null,
      publicKeyPem: String(skill.manifest.publicKeyPem || ""),
    });
    if (sigResult.status === "INVALID_SIGNATURE") {
      return json(res, 403, { error: "INVALID_SIGNATURE: tampered manifests cannot be enabled" });
    }
    return json(res, 200, enableSkill(id, { dir: scan.dir }));
  }

  if (path === "/api/skills/disable" && req.method === "POST") {
    const body = await readBody(req, 8_000);
    const id = String(body?.id || "").trim();
    if (!id) return json(res, 400, { error: "skill id is required" });
    const scan = scanSkills();
    return json(res, 200, disableSkill(id, { dir: scan.dir }));
  }

  if (path === "/api/sync/preview" && req.method === "POST") {
    const body = await readBody(req, 256_000);
    try {
      let incomingRecords = Array.isArray(body?.incomingRecords) ? body.incomingRecords : null;
      let strippedBundleMeta = null;
      if (body?.bundleText && body?.passphrase) {
        const inspected = inspectSyncBundle({
          bundleText: String(body.bundleText),
          passphrase: String(body.passphrase),
        });
        strippedBundleMeta = {
          deviceId: inspected.deviceId,
          createdAt: inspected.createdAt,
          hasPendingApprovals: "pendingApprovals" in (inspected.data || {}),
        };
        incomingRecords = Array.isArray(inspected.data?.memories) ? inspected.data.memories : [];
      }
      const localRecords = Array.isArray(body?.localRecords) ? body.localRecords : [];
      return json(res, 200, {
        bundle: strippedBundleMeta,
        merge: previewSyncMerge(localRecords, incomingRecords || []),
      });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (path === "/api/settings") {
    const UI_LOCALES = ["en", "hi-IN", "ta-IN"];
    if (req.method === "GET") {
      const saved = loadSettings();
      const uiLocale = UI_LOCALES.includes(saved?.uiLocale) ? saved.uiLocale : "en";
      return json(res, 200, { uiLocale, supportedLocales: UI_LOCALES });
    }
    if (req.method === "POST") {
      const body = await readBody(req, 8_000);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { error: "Send a JSON settings object." });
      }
      const uiLocale = typeof body.uiLocale === "string" ? body.uiLocale.trim() : "";
      if (!UI_LOCALES.includes(uiLocale)) {
        return json(res, 400, { error: `uiLocale must be one of: ${UI_LOCALES.join(", ")}.` });
      }
      const next = { ...loadSettings(), uiLocale };
      saveSettings(next);
      return json(res, 200, { uiLocale: next.uiLocale, supportedLocales: UI_LOCALES });
    }
    return json(res, 405, { error: "Use GET or POST." });
  }

  if (path === "/api/locale/check" && req.method === "POST") {
    const body = await readBody(req, 16_000);
    const locale = String(body?.locale || "en");
    const text = String(body?.text || "");
    const resolved = resolveLocale(locale);
    return json(res, 200, {
      requestedLocale: resolved.requested,
      supported: resolved.supported,
      effectiveLocale: resolved.pack.code,
      negation: detectLocaleNegation(text, locale),
      parsedNumber: parseLocaleNumberToken(text, locale),
    });
  }

  if (path === "/api/first-answer/check" && req.method === "POST") {
    const body = await readBody(req, 16_000);
    return json(res, 200, evaluateFirstAnswerStep({
      totalMemBytes: Number(body?.totalMemBytes) > 0 ? Number(body.totalMemBytes) : totalmem(),
      freeDiskBytes: Number.isFinite(Number(body?.freeDiskBytes)) ? Number(body.freeDiskBytes) : null,
      ollamaReachable: Boolean(body?.ollamaReachable),
      installedModels: Array.isArray(body?.installedModels) ? body.installedModels : [],
      selectedModel: String(body?.selectedModel || ""),
      firstRealAnswerVerified: Boolean(body?.firstRealAnswerVerified),
    }));
  }

  return json(res, 404, { error: "unknown endpoint" });
}

export function createQuasnoozeServer() {
  ensureData();
  return createServer(async (req, res) => {
    try {
      await respond(req, res);
    } catch (err) {
      // Last line of defence: a thrown URIError from a crafted request used to
      // escape as an unhandled rejection and take the socket with it.
      const status = err instanceof HTTPError ? err.status : err instanceof URIError ? 400 : 500;
      // A response never carries text that came out of an exception object,
      // not even for a 4xx. The sentence is chosen from a table by status
      // code; anything exception-shaped goes to the log, where it helps.
      const message = STATUS_TEXT[status] || (status >= 500 ? "internal error — see the server log" : "request refused");
      // `req.url` here, not the parsed `url`: this catch also covers the case
      console.error("[quasnooze] %s request failed %d:", methodOf(req.method), status, err);
      if (!res.headersSent) json(res, status, { error: message });
      else res.end();
    }
  });
}

async function respond(req, res) {
    // Fixed base: the Host header is attacker-controlled, so it must never
    // influence how we parse our own URL.
    const url = new URL(req.url || "/", "http://localhost");

    const names = allowedHostnames();
    const origin = originAllowed(req, names);

    // Reflect an Origin only when it is *this* server's own origin — same host
    const selfHost = hostnameOf(req.headers.host);
    let selfPort = config.port ? String(config.port) : "";
    if (req.headers.host) {
      try {
        selfPort = new URL(`http://${req.headers.host}`).port || "80";
      } catch {
        selfPort = "";
      }
    }
    if (origin.ok && req.headers.origin) {
      let sameOrigin = false;
      try {
        const o = new URL(req.headers.origin);
        sameOrigin = o.hostname.toLowerCase() === selfHost && (o.port || "80") === String(selfPort || "");
      } catch {
        sameOrigin = false;
      }
      if (sameOrigin) res.setHeader("access-control-allow-origin", req.headers.origin);
    }
    res.setHeader("vary", "origin");
    res.setHeader("access-control-allow-headers", "content-type, x-quasnooze-key, x-pinch-key, x-quasnooze-session, x-pinch-session, idempotency-key, last-event-id");
    res.setHeader("access-control-expose-headers", "x-turn-id, x-idempotent-replay");
    res.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
    if (req.method === "OPTIONS") return res.writeHead(204).end();

    if (!origin.ok) {
      if (url.pathname.startsWith("/api/")) return json(res, 403, { error: `refused: ${origin.why}` });
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      return res.end(`Quasnooze refused this request: ${origin.why}.\nAdd the name to QUASNOOZE_ALLOWED_HOSTS if this is your own proxy.\n`);
    }

    if (!authorised(req, url)) {
      if (url.pathname.startsWith("/api/")) return json(res, 401, { error: "bad or missing QUASNOOZE_KEY" });
      res.writeHead(401, { "content-type": "text/html; charset=utf-8" });
      return res.end(
        `<!doctype html><meta charset="utf-8"><title>Quasnooze — locked</title>` +
        `<body style="font-family:ui-sans-serif,system-ui;background:#090d1b;color:#e7f3ff;display:grid;place-items:center;height:100vh;margin:0">` +
        `<div style="max-width:34rem;padding:2rem"><h1>✦ Quasnooze is locked</h1>` +
        `<p>This instance requires a key. Append <code>?key=YOUR_QUASNOOZE_KEY</code> to the URL once — ` +
        `Quasnooze will remember it in a cookie.</p>` +
        `<p style="opacity:.6">The key lives in <code>.env</code> as <code>QUASNOOZE_KEY</code>.</p></div>`
      );
    }

    // Set the cookie on a successful keyed visit so the panel stops needing ?key=.
    if (config.authKey && keyMatches(url.searchParams.get("key"), config.authKey)) {
      // HttpOnly so a script on our own page cannot read it either (the panel
      // keeps the key from ?key= in localStorage and sends the header).
      // Strict so no cross-site request carries it, even on navigation.
      res.setHeader("set-cookie", `pinch_key=${encodeURIComponent(config.authKey)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`);
    }

    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    return await serveStatic(req, res, url.pathname === "/" ? "/desktop.html" : url.pathname);
}

// Legacy programmatic import: preserve integrations during the product rename.
export { createQuasnoozeServer as createPinchServer };
