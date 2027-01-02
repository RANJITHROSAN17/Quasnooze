/**
 * agent.js — the loop that makes Pinch an agent instead of a chat toy.
 *
 *   user message → model → (tool call → permission? → run → observe) → … → answer
 *
 * Hard rules:
 *  • max 8 tool rounds per turn, so a confused model cannot spin forever;
 *  • a dangerous tool never runs without either explicit approval or
 *    PINCH_AUTO_APPROVE=true;
 *  • every tool failure is fed back to the model as text, never swallowed.
 */
import { validateSchema } from "./agent/tool-args.js";
import { buildActionPreview, previewSecrets, approvalDescription, sanitizeActionPreview } from "./action-preview.js";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { personaCommand } from "./personas.js";
import { brain, summarizeMessages } from "./brain.js";
import { shouldSummarize } from "./budget.js";
import { QuasError, classify } from "./failure.js";
import { assistantText } from "./assistant-text.js";
import { buildWorkflowDesignMessages, RECEIPT_CONTRACT, buildSkillMessage,
  buildClarificationQuestion, buildClarificationContext, clarificationOptions,
  resolveClarificationAnswer, renderUntrustedContent } from "./prompt.js";
import { buildTurnMessages, buildPromptHistory } from "./agent/turn-messages.js";
import { skillContextForTurn, enabledSkillIndex, notesFromToolOutput, knownTaskNames, isKnownTaskName } from "./agent/instruction-skills.js";
import { createSources, addSource, listSources } from "./sources.js";
import { validateCitations, renderSourceBlock } from "./citations.js";
import { classifyCommand, classifySystemControl, classifyToolAction, describeTier, detectCommitProposal, READ as TIER_READ, BLOCKED as TIER_BLOCKED } from "./risk.js";
import { POLICY_DECISIONS, resolveHarnessPipeline } from "./harness/events.js";
import { TOOL_MAP, DANGEROUS, toolSchemas, SafePathError, screenCommand, isClipboardEnabled, isTrackerEnabled, TRACKER_TOOL_NAMES, withWorkspaceRoots, activeWorkspaceRoots, isWorkspaceScoped } from "./tools.js";
import { selectToolsForTurn, pruneToolSchemas, READ_ONLY_TOOL_NAMES } from "./tool-router.js";
import { resolveMcpCall } from "./mcp/router.js";
import { inspectCodingRepo, createCodingWorktree, codingSession, bindCodingSession, releaseCodingSession } from "./agent/worktree.js";
import { mintWriteApproval } from "./tracker/adapter.js";
import { loadSession, appendMessage, loadMemory, loadReferents, recordReferents, onSessionDeleted } from "./store.js";
import { summarizeTurnReferents } from "./agent/referents.js";
import { auditReply, renderGuardNote, sanitizeTraceEntry } from "./guard.js";
import { parseCompileCommand, compileFromSession, compileOfferLine, offerForTurn } from "./agent/compile-offer.js";
import { addressFor } from "./outbound.js";
import { normalizeStages, record } from "./telemetry.js";
import { matchFastIntent, composeFastReply, FAST_TOOLS } from "./fast-path.js";
import { classifyTask, planModelCandidates } from "./model-routing.js";
import { CASCADE_ROUTES, planTurnCascade } from "./cascade.js";
import { prepareNumericTurn, recordNumericConfirmation } from "./numeric-confirmation.js";
import { classifyMacroStep, expandMacroName, macroCalls, matchMacroPhrase } from "./macros.js";
import { parseWorkflowCommand, createWorkflow, submitDesign, approveDesign, beginExecution, finishExecution,
  cancelWorkflow, activeWorkflowFor, loadWorkflow, renderPlan, WorkflowStoreError, WorkflowLimitError, LIMITS as WORKFLOW_LIMITS } from "./agent/workflow.js";
import { verifyAction, describeVerification, CONTRADICTED as VERIFY_CONTRADICTED } from "./verify.js";

/**
 * Verification context with the real OS read-back seams (#209): the desktop
 * bridge (window list) and the system clipboard reader. Loaded lazily into a
 * cached module reference so turns that verify nothing OS-shaped pay nothing,
 * and hosts without a companion simply report the read-back as unavailable
 * (→ unverified) instead of breaking the turn.
 */
export async function verifyContext(ctx = {}) {
  const desktop = await import("./desktop.js").then((m) => m.desktop).catch(() => null);
  const { readSystemClipboard } = await import("./tools.js");
  return {
    ...ctx,
    desktop: desktop && typeof desktop.listWindows === "function" ? { listWindows: (...a) => desktop.listWindows(...a) } : undefined,
    readClipboard: async () => {
      const res = await readSystemClipboard();
      if (!res.ok) throw new Error(res.error || "clipboard unavailable");
      return res.text;
    },
  };
}
import { createReceiptLedger, buildTurnPlan, auditReceiptClaims, buildReceiptCorrection,
  renderReceipts, summarizeTurn, MAX_CLAIM_CORRECTIONS } from "./agent/receipts.js";
import { createTaskRecord, approveTaskPlan, beginTaskExecution, recordExecutionReceipt,
  verifyCompletion } from "./agent/ledger.js";
import { isArmed, freezeMessage } from "./control/killswitch.js";
import { classifyTalk } from "./converse/talk-shape.js";
import { adoptionMessagesJson, isAdoptableTextResult, normalizedEditDistance } from "./speculative-prefetch.js";

const MAX_ROUNDS = 8;

/**
 * Issue #171 — at most one clarification is pending per session: the turn that
 * asks stores the question here, and the next turn takes it (and clears it)
 * before anything else runs, so an answer can never be answered twice and a
 * question can never be re-asked into a loop. Ten minutes is longer than any
 * real reply and short enough that a stale question does not resurface as
 * context for an unrelated command hours later.
 */
const pendingClarifications = new Map();
const CLARIFICATION_TTL_MS = 10 * 60_000;

function takePendingClarification(sessionId) {
  const pending = pendingClarifications.get(sessionId);
  if (!pending) return null;
  pendingClarifications.delete(sessionId);
  if (!Number.isFinite(pending.askedAt) || Date.now() - pending.askedAt > CLARIFICATION_TTL_MS) return null;
  return pending;
}

/**
 * `/skill <task>` and `/skill off` (issue #151).
 *
 * Returns null when the message is not this command, `{ off: true }` for an
 * explicit opt-out, `{ task }` for a task in the closed vocabulary, and
 * `{ invalid: true, message }` for anything else — including a task-shaped word
 * with a path in it. The vocabulary check happens here, not at the loader, so a
 * malformed command answers with a sentence instead of reaching the registry.
 */
export function parseSkillCommand(text) {
  const match = /^\/skill(?:\s+(.+))?$/i.exec(String(text ?? "").trim());
  if (!match) return null;
  const argument = String(match[1] ?? "").trim().toLowerCase();
  if (!argument) {
    return {
      invalid: true,
      message:
        `Owner-approved task notes are selected by task: ${knownTaskNames().join(", ")}. ` +
        "Use `/skill <task>` to load them for this turn, or `/skill off` to load none. " +
        "Manage the files with `quasnooze skills ls` / `show` / `enable` / `disable` / `scan`.",
    };
  }
  if (["off", "none", "stop"].includes(argument)) return { off: true };
  if (isKnownTaskName(argument)) return { task: argument };
  return {
    invalid: true,
    message:
      `∿ "${argument}" is not a task I know. Enabled notes are selected by task: ` +
      `${knownTaskNames().join(", ")}. Use \`/skill off\` to load none for this turn.`,
  };
}
/** Characters of tool output one turn may carry into the context, in total. */
const TOOL_OUTPUT_BUDGET = 24_000;
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

/* ───────────────────────────── approvals ───────────────────────────────── */

const approvals = new Map(); // id -> { resolve, timer, channel, description, createdAt }
const pendingCodingSessions = new Set();

/**
 * Session-scoped approval grants: sessionId -> Set of grant keys.
 *
 * Only risk.js may nominate a grant key (today: the reversible volume/media
 * subset of system_control). A grant is recorded solely when a human answers
 * an approval prompt that disclosed the session scope, lives in memory only,
 * and dies with the process — it is never persisted or shared across sessions.
 */
const sessionGrants = new Map();
onSessionDeleted((canonical, rawId) => {
  sessionGrants.delete(canonical);
  sessionGrants.delete(rawId);
});

function hasSessionGrant(sessionId, grantKey) {
  return Boolean(grantKey && sessionGrants.get(sessionId)?.has(grantKey));
}

function recordSessionGrant(sessionId, grantKey) {
  if (!grantKey) return;
  if (!sessionGrants.has(sessionId)) sessionGrants.set(sessionId, new Set());
  sessionGrants.get(sessionId).add(grantKey);
}

/**
 * Create a permission prompt. Returns { id, promise } so the blocking
 * caller and the channel that draws the buttons share the same id.
 */
export function createApproval({ channel, sessionId = "", description, preview }) {
  const secrets = [
    ...previewSecrets(),
    config.authKey,
    config.llm.openaiKey,
    config.telegram.token,
    config.discord.token,
    config.slack.token,
    config.matrix.accessToken,
  ];
  description = approvalDescription(description, secrets);
  preview = preview ? sanitizeActionPreview(preview, secrets) : undefined;
  const id = `ap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let entry;
  const promise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      approvals.delete(id);
      resolve(false);
    }, APPROVAL_TIMEOUT_MS);
    // A prompt nobody answers must not be the only reason the process is alive.
    timer.unref?.();
    entry = { resolve, timer, channel, sessionId, description, preview, createdAt: Date.now() };
    approvals.set(id, entry);
  });
  return { id, promise };
}

/** Called by any channel/handler when the user says yes/no or taps a button. */
export function answerApproval(id, allowed, opts = {}) {
  const entry = approvals.get(id);
  if (!entry) return false;
  if (entry.sessionId) {
    const provided = typeof opts?.sessionId === "string" ? opts.sessionId.trim() : "";
    if (opts?.requireSession === true && !provided) return false;
    if (provided && provided !== String(entry.sessionId)) return false;
  }
  clearTimeout(entry.timer);
  approvals.delete(id);
  entry.resolve(Boolean(allowed));
  return true;
}

/**
 * "yes" / "no" typed in chat.
 *
 * Matches on session first: two conversations on one channel (two Telegram
 * chats behind one bot, two browser tabs) both looked like "telegram", so a
 * yes in one could approve a command raised in the other. Falls back to the
 * channel when the caller has no session to offer.
 */
export function answerApprovalFor({ sessionId, channel }, allowed) {
  if (sessionId) {
    const entries = [...approvals.entries()]
      .filter(([, v]) => v.sessionId === sessionId)
      .sort((a, b) => b[1].createdAt - a[1].createdAt);
    if (entries.length) return answerApproval(entries[0][0], allowed);
  }
  return answerApprovalByChannel(channel, allowed);
}

/** @deprecated prefer answerApprovalFor — a channel is not an identity. */
export function answerApprovalByChannel(channel, allowed) {
  const entries = [...approvals.entries()]
    .filter(([, v]) => v.channel === channel)
    .sort((a, b) => b[1].createdAt - a[1].createdAt);
  if (!entries.length) return false;
  return answerApproval(entries[0][0], allowed);
}

export function pendingApprovals(channel) {
  return [...approvals.entries()]
    .filter(([, v]) => !channel || v.channel === channel)
    .map(([id, v]) => ({ id, channel: v.channel, sessionId: v.sessionId, description: v.description, ...(v.preview ? { preview: v.preview } : {}) }));
}

/** Pending prompts for one conversation — what the panel and router ask for. */
export function pendingApprovalsFor(sessionId) {
  return [...approvals.entries()]
    .filter(([, v]) => v.sessionId === sessionId)
    .map(([id, v]) => ({ id, channel: v.channel, sessionId: v.sessionId, description: v.description, ...(v.preview ? { preview: v.preview } : {}) }));
}

async function awaitApprovalWithSignal({ id, promise }, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    answerApproval(id, false);
    return false;
  }
  const onAbort = () => {
    answerApproval(id, false);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await promise;
  } finally {
    try {
      signal.removeEventListener("abort", onAbort);
    } catch {}
  }
}

/* ─────────────────────────── tool argument contract ────────────────────── */

/**
 * Check a call against the tool's own JSON Schema before anything runs.
 *
 * The schema was documentation: the model was trusted to fill required fields
 * and not invent others, and `write_file` with `path: undefined` reached the
 * filesystem as `.`. A missing argument is now a sentence the model can act
 * on, which measurably improves small-model tool use — and an unknown one is
 * usually a hallucinated parameter name, which is worth saying out loud.
 *
 * @returns {string|null} a message for the model, or null if the call is fine
 */
export function validateArgs(tool, args) {
  const errors = validateSchema({ type: "object", ...(tool.parameters || {}) }, args);
  return errors.length ? `${errors.join("; ")}. Call ${tool.name} again with valid arguments.` : null;
}

/* ──────────────────────────────── agent ────────────────────────────────── */

/**
 * One line a human can actually judge.
 *
 * This used to fall back to `name(key, key, key)` for everything except shell
 * and write_file — so the prompt for the tool that takes a filename said
 * "screenshot(path)" and showed the word "path". The human gate is the
 * load-bearing control here; a gate that withholds the argument is theatre.
 * Values are shown, truncated, with shell metacharacters called out.
 */
export function describeCall(name, args) {
  const a = args || {};
  if (name === "shell") {
    const screen = screenCommand(a.command || "");
    // Surface paths outside the workspace in the prompt itself: the human
    const outside = screen.escapes?.length ? `  ⚠ outside workspace: ${screen.escapes.join(", ")}` : "";
    return `run: ${a.command}${a.cwd ? `  (in ${a.cwd})` : ""}${outside}`;
  }
  if (name === "write_file") return `write ${a.path} (${Buffer.byteLength(typeof a.content === "string" ? a.content : "", "utf8")} bytes)`;
  // File actions are batches: the human gate has to see every operation in
  if (name === "move_path" || name === "rename_path" || name === "trash_path") {
    const ops = Array.isArray(a.operations) ? a.operations : [];
    const parts = ops.slice(0, 6).map((op) => {
      const raw =
        name === "move_path" ? `${op?.from} → ${op?.to}`
        : name === "rename_path" ? `${op?.path} → ${op?.new_name}`
        : String(op?.path);
      const flat = raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
      const risky = /[$`(){}|;&<>]/.test(flat) ? "  ⚠ shell metacharacters" : "";
      return flat + risky;
    });
    const more = ops.length > parts.length ? ` (+${ops.length - parts.length} more)` : "";
    return `${name}(${ops.length} operation${ops.length === 1 ? "" : "s"}): ${parts.join("; ")}${more}`;
  }
  if (name === "tracker_list_tickets") return `tracker_list_tickets (${a.repo ? `in ${String(a.repo).slice(0, 80)}` : "local tickets"})`;
  if (name === "tracker_read_ticket") return `tracker_read_ticket: ${String(a.id ?? "?").slice(0, 64)}`;
  if (name === "tracker_draft_ticket") {
    const labels = Array.isArray(a.labels) ? a.labels.slice(0, 10) : [];
    const title = String(a.title ?? "").slice(0, 160);
    return `draft ticket "${title}"${labels.length ? `  [${labels.join(", ")}]` : ""} (${Buffer.byteLength(String(a.body ?? ""), "utf8")} byte body)`;
  }
  if (name === "undo_last") return "undo_last — reverse the most recent file-action batch from the journal";
  if (name === "list_recent_changes") return `list_recent_changes(limit=${a.limit ?? 10})`;
  if (name === "read_clipboard") {
    return "read_clipboard — read current system clipboard (this read only; bounded to 4,096 bytes)";
  }
  if (name === "write_clipboard") {
    const raw = typeof a.text === "string" ? a.text : "";
    return `write_clipboard (${Buffer.byteLength(raw, "utf8")} bytes): ${JSON.stringify(raw)}`;
  }
  if (name === "workflow_control") {
    const act = String(a.action || "modify");
    const target = a.name ? `"${String(a.name).slice(0, 80)}"` : (a.workflowId ? String(a.workflowId).slice(0, 64) : "workflow");
    if (act === "reschedule") return `reschedule workflow ${target} to "${String(a.schedule || "").slice(0, 120)}"`;
    if (act === "delete") return `permanently delete workflow ${target}`;
    return `${act} workflow ${target}`;
  }

  const shown = Object.entries(a)
    .map(([key, value]) => {
      const flat = String(value).replace(/\s+/g, " ");
      const clipped = flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
      const risky = /[$`(){}|;&<>]/.test(flat) ? "  ⚠ shell metacharacters" : "";
      return `${key}=${clipped}${risky}`;
    })
    .join(", ");
  return `${name}(${shown})`;
}

/**
 * Run one turn.
 * @param {object} opts
 * @param {string} opts.sessionId
 * @param {string} opts.text
 * @param {string} opts.channel
 * @param {(event: object) => void} [opts.onEvent] live progress for the UI
 */
/**
 * A failed turn, said precisely.
 *
 * Everything used to come out as "unreachable … use ollama serve", including a rate limit and a
 * rejected key, which sent people to restart a service that was running fine. The code says what
 * kind of failure it was, the trail says what else was tried, and the hint is the one from the
 * taxonomy rather than a guess made here.
 */
export function explainBrainFailure(err, model) {
  const failure = err instanceof QuasError ? err : classify(err, { provider: model?.provider });
  const attempts = failure.attempts || [];
  const trail = attempts.length > 1
    ? `\nTried: ${attempts.map((a) => (a.ok ? `${a.backend} ✔` : `${a.backend} → ${a.code}`)).join(" → ")}.`
    : "";
  const where = `${model?.provider || failure.provider || "the model"} / ${model?.model || "unknown"}`;
  return (
    `∿ Model unavailable: ${failure.message}\n\n` +
    `${failure.code} on ${where}.${trail}\n` +
    failure.hint
  );
}

/* ──────────────────────── design workflow commands ────────────────────── */

const WORKFLOW_HELP =
  "Design workflow (opt-in):\n" +
  "  /plan <goal>   draft a bounded plan — nothing runs\n" +
  "  /approve       approve this session's design and start it\n" +
  "  /cancel        stop it; a cancelled design cannot be resumed\n" +
  "Approving a design authorises starting the plan and nothing else: every tool inside still asks the way it always did.";

/**
 * Handle `/plan`, `/approve`, `/cancel`.
 *
 * Returns `{ reply }` for a turn that ends here, or `{ execute }` for `/approve`,
 * which hands control back to the ordinary tool loop. Nothing in this function
 * runs a tool, and nothing in it can approve one.
 */
async function handleWorkflowCommand({ command, sessionId, channel, onEvent, activeModel }) {
  const active = activeWorkflowFor(sessionId);
  const emit = (workflow) => onEvent({ type: "workflow", id: workflow.id, state: workflow.state });

  if (command.verb === "cancel") {
    if (!active) return { reply: "There is no workflow to cancel in this session." };
    const cancelled = cancelWorkflow({ id: active.id, sessionId });
    if (!cancelled.ok) return { reply: `Nothing was cancelled: ${cancelled.reason}.` };
    emit(cancelled.workflow);
    return {
      reply: `Cancelled ${active.id}. It is blocked and cannot be resumed; nothing further will run. Start a new design with /plan <goal>.`,
    };
  }

  // A design that is waiting for the one permitted clarification takes the next
  const answering = active && active.state === "design" && active.clarifications >= 1 ? active : null;
  const continuing = active && ["awaiting-design-approval", "planned", "executing"].includes(active.state) ? active : null;

  if (command.verb === "plan") {
    if (continuing) {
      return {
        reply:
          `This session already has an open design (${continuing.id}, ${continuing.state}).\n` +
          `Run it with /approve, drop it with /cancel, or read it again with /plan.`,
      };
    }
    if (!command.arg && !answering) return { reply: WORKFLOW_HELP };

    let workflow = active;
    if (!answering) {
      if (!String(command.arg).trim()) return { reply: WORKFLOW_HELP };
      try {
        workflow = createWorkflow({ sessionId, goal: command.arg, channel });
      } catch (err) {
        if (err instanceof WorkflowLimitError) return { reply: err.message };
        throw err;
      }
      onEvent({ type: "workflow", id: workflow.id, state: workflow.state });
    }

    const design = await brain
      .chat(
        buildWorkflowDesignMessages({
          request: workflow.request,
          ...(answering ? { clarification: answering.question, answer: command.arg } : {}),
        }),
        { selection: activeModel, tools: [], maxTokens: 900, think: false },
      )
      .then((out) => ({ content: out?.content ?? "" }))
      .catch((err) => ({ error: err }));

    if (design.error) {
      // No design exists, so there is nothing to approve and nothing to run.
      submitDesign(workflow, "");
      return {
        reply: `∿ Could not draft a design, so nothing was executed.\n\n${explainBrainFailure(design.error, activeModel)}`,
      };
    }

    const submitted = submitDesign(loadWorkflow(workflow.id) || workflow, design.content);
    const stored = submitted.workflow || loadWorkflow(workflow.id);
    if (stored) emit(stored);

    if (!submitted.ok) return { reply: submitted.error };
    if (submitted.clarify) {
      return {
        reply: `${submitted.clarify}\n\nAnswer with /plan <answer> and I will draft the plan. One question only.`,
      };
    }
    return {
      reply:
        `Design ${workflow.id} — nothing has run yet.\n\n${renderPlan(submitted.plan)}\n\n` +
        `Approve it with /approve, or drop it with /cancel. Approving authorises starting the plan; ` +
        `each tool inside still asks for permission exactly as it does today. ` +
        `Limits: ${WORKFLOW_LIMITS.steps} steps, ${WORKFLOW_LIMITS.stepChars} characters per step.`,
    };
  }

  // verb === "approve"
  if (!active) {
    return { reply: "No design is waiting for approval in this session. Start one with /plan <goal>." };
  }
  if (active.state !== "awaiting-design-approval") {
    return {
      reply: `This session's workflow is ${active.state}, so there is nothing to approve. Start one with /plan <goal>.`,
    };
  }

  const approved = approveDesign({ id: active.id, sessionId });
  if (!approved.ok) return { reply: `Not approved: ${approved.reason}. Nothing was executed.` };
  emit(approved.workflow);

  const began = beginExecution({ id: active.id, sessionId });
  if (!began.ok) return { reply: `Not started: ${began.reason}. Nothing was executed.` };
  emit(began.workflow);

  // The durable task ledger (issue #145): one record per workflow task, keyed
  try {
    const created = createTaskRecord({ sessionId, taskId: active.id, plan: began.plan, steps: [] });
    approveTaskPlan({ sessionId, taskId: active.id, planHash: created.planRevision });
    beginTaskExecution({ sessionId, taskId: active.id });
  } catch {
    /* the ledger is a record, not a dependency */
  }

  return { execute: { id: active.id, plan: began.plan } };
}

async function runAgentTurn({
  sessionId,
  text,
  attachments = [],
  channel = "web",
  target = "",
  onEvent = () => {},
  // "interactive" is a human in the loop. "unattended" is a scheduled run with
  autonomy = "interactive",
  allowSchedule = true,
  harness,
  signal,
  // Latency marks, owned by whoever can see the clock they are measured against.
  stages = null,
  stageAnchor = null,
  // Speech-recognition confidence for this turn (issue #171): a number 0..1
  confidence,
  // Optional ingress provenance envelope (issue #322): e.g. channel messages
  provenance = null,
  // An internal, context-bound text-only preview from the voice prefetch path.
  speculative = null,
}) {
  const activeHarness = resolveHarnessPipeline(harness, config.harnessEvents, { paths: config.configScanPaths, tools: config.configScanTools });
  const turnSecrets = () => [
    ...previewSecrets(),
    config.authKey,
    config.llm.openaiKey,
    config.telegram.token,
    config.discord.token,
    config.slack.token,
    config.matrix.accessToken,
  ];
  if (autonomy === "unattended" && /^\/persona(?:\s|$)/i.test(String(text).trim())) {
    return {text:"Persona commands require an interactive user; no persona settings were changed.",sessionId,trace:[],guard:[],sources:[],ms:0,firstTextMs:null,error:null};
  }
  const command = attachments.length ? null : personaCommand(text, sessionId);
  if (command !== null) return {text:command,sessionId,trace:[],guard:[],sources:[],ms:0,firstTextMs:null,error:null};
  const selectedModel = brain.active; // One immutable owner selection for the whole turn.
  const selectedCloud = brain.cloudSelected; // Capture consent at turn start; later /model changes cannot widen it.
  let activeModel = selectedModel; // May become a turn-only local vision selection.
  const startedAt = Date.now();
  // The server passes the instant the request arrived; a channel, the CLI or a
  const stageAnchorAt = Number.isFinite(stageAnchor) ? stageAnchor : startedAt;
  const markFirstToken = () => {
    if (stages && stages.firstTokenMs === null) stages.firstTokenMs = Math.max(0, Date.now() - stageAnchorAt);
  };
  const withStages = (event) => (stages ? { ...event, stages: normalizeStages(stages) } : event);
  const unattended = autonomy === "unattended";
  const simpleTurn = (reply) => (markFirstToken(), {
    text: reply,
    firstTextMs: Date.now() - startedAt,
    outcome: "completed",
    error: null,
    trace: [],
    sessionId,
    guard: [],
    sources: [],
    ms: Date.now() - startedAt,
  });

  const imageTurn = attachments.some((attachment) => Array.isArray(attachment?.images) && attachment.images.length > 0);
  let localImageTurn = false;
  let imageRouteNotice = "";
  let routeCandidates = null; // #452 per-turn model chain, when routing swaps the model.
  let routeLocalOnly = false; // #452 sensitive/document turns never fall back to cloud.
  let turnRouteNotice = ""; // #452 outcome notice from a degraded route, shown in the reply.
  const refuseImageTurn = (detail) => {
    const reply = `I couldn't analyze the attached image locally: ${detail} ` +
      "Set VISION_MODEL to an installed, vision-capable Ollama model, reattach the image, and retry. " +
      "The image was not sent to any model or cloud service.";
    const attached = attachments.map((attachment) => ({
      name: attachment.name,
      kind: attachment.kind,
      bytes: attachment.bytes,
      chars: (attachment.text || "").length,
      images: (attachment.images || []).length,
    }));
    appendMessage(sessionId, {
      role: "user",
      content: text,
      ...(attached.length ? { attachments: attached, excerpt: attachments.map((attachment) => attachment.text || "").join("\n").slice(0, 2000) } : {}),
    });
    appendMessage(sessionId, { role: "assistant", content: reply, trace: [], guard: [] });
    return simpleTurn(reply);
  };

  if (imageTurn && !selectedCloud) {
    if (config.llm.visionModel) {
      try {
        activeModel = await brain.resolveVisionModel();
      } catch (error) {
        return refuseImageTurn(error?.message || "the configured local vision model could not be verified");
      }
      localImageTurn = true;
      imageRouteNotice = `Using local Ollama vision model ${activeModel.model} for this image turn only; your selected model remains ${selectedModel.model} and cloud fallback is disabled`;
    } else if (selectedModel.provider === "ollama" && await brain.ollamaModelSupportsVision(selectedModel.model)) {
      localImageTurn = true;
      imageRouteNotice = `Using active local vision model ${activeModel.model} for this image turn; cloud fallback is disabled`;
    } else {
      const detail = selectedModel.provider === "ollama"
        ? `The active Ollama model ${selectedModel.model} is not verified as vision-capable.`
        : `The active local model ${selectedModel.provider}/${selectedModel.model} is not verified as vision-capable.`;
      return refuseImageTurn(detail);
    }
  } else if (imageTurn && selectedCloud) {
    onEvent({
      type: "status",
      message: `Using your selected ${activeModel.provider}/${activeModel.model} endpoint for this image turn; the image will be sent to that endpoint.`,
    });
  }

  // Hardware-aware model routing (#452): pick this turn's engine from the
  if (config.llm.modelRouting && !localImageTurn && !imageTurn) {
    try {
      const classification = classifyTask({ text, hasAttachments: attachments.length > 0 });
      const needsInstalled = selectedModel.provider === "ollama"
        || ((classification.kind === "sensitive" || classification.kind === "document") && selectedModel.provider === "openai");
      const installedModels = needsInstalled ? await brain.installedOllamaModels() : null;
      const plan = planModelCandidates({ classification, configured: selectedModel, installedModels });
      const first = plan.candidates[0];
      const swapped = first && (first.provider !== selectedModel.provider || first.model !== selectedModel.model);
      if (swapped || plan.candidates.length > 1) {
        routeCandidates = plan.candidates;
        if (first) activeModel = first;
      }
      if (plan.localOnly) routeLocalOnly = true;
      if (plan.planNotice) onEvent({ type: "status", message: plan.planNotice });
    } catch { /* routing is best-effort; the selected model stands */ }
  }

  // Explicit human slash command only; model/tool output cannot select a repo
  const codingCommand = !attachments.length && /^\/coding(?:\s|$)/i.test(String(text).trim()) ? String(text).trim() : null;
  if (codingCommand) {
    if (!config.codingMode) return simpleTurn("Coding worktrees are disabled. Set QUASNOOZE_CODING_MODE=on to opt in.");
    if (unattended) return simpleTurn("Coding worktrees require an interactive person; no action was taken.");
    if (!sessionId || typeof sessionId !== "string") return simpleTurn("Coding mode requires a session.");
    if (/^\/coding\s+off$/i.test(codingCommand)) {
      if (pendingCodingSessions.has(sessionId)) return simpleTurn("A coding worktree approval is pending. Deny it or cancel that turn before releasing coding mode.");
      const had = releaseCodingSession(sessionId);
      return simpleTurn(had ? "Coding mode released for this session. The worktree and branch were not deleted; inspect and remove them manually with separate consent." : "No coding worktree is active for this session.");
    }
    const match = /^\/coding\s+prepare\s+([^\r\n]+)$/i.exec(codingCommand);
    if (!match) return simpleTurn("Use /coding prepare <workspace-repository-path> or /coding off. This does not merge or delete anything.");
    if (isArmed()) return simpleTurn(freezeMessage());
    if (codingSession(sessionId)) return simpleTurn("This session already has a coding worktree. Use /coding off before selecting another.");
    if (pendingCodingSessions.has(sessionId)) return simpleTurn("A coding worktree decision is already pending in this session.");
    pendingCodingSessions.add(sessionId);
    try {
      const offer = await inspectCodingRepo(match[1].trim(), { enabled: true, signal });
      onEvent({ type: "coding_preview", offer });
      if (activeHarness) {
        const preflight = await activeHarness.beforeTool({ sessionId, channel, autonomy, round: 1,
          tool: { name: "coding_worktree_create", dangerous: true }, args: {}, risk: null }, { signal, secrets: turnSecrets() });
        if (preflight.event.configScan) onEvent({ type: "config_scan", report: preflight.event.configScan });
        if (preflight.decision === POLICY_DECISIONS.DENY || preflight.cancelled || preflight.failedClosed) {
          return simpleTurn(`Worktree creation refused by policy (${preflight.reason || "policy"}). Nothing was created.`);
        }
      }
      const summary = `Create worktree ${offer.path} on new branch ${offer.branch}, pinned to ${offer.baseSha}. ` +
        `Original checkout: ${offer.root}. ${offer.changes.length} dirty or untracked entries; ${offer.existing.length} existing worktree(s). ` +
        `This is not a sandbox: shell, Git metadata, network, hooks and scripts can reach the host. No merge, delete, install or test is approved.`;
      const preview = sanitizeActionPreview({ status: "supported", tool: "coding", action: "create-worktree", target: offer.path, riskRationale: "A linked worktree shares Git metadata and is not a sandbox.", effectSummary: `Create branch ${offer.branch} at ${offer.baseSha}; no merge or deletion.` }, turnSecrets());
      const safeSummary = approvalDescription(summary, turnSecrets());
      const approval = createApproval({ channel, sessionId, description: safeSummary, preview });
      onEvent({ type: "approval", id: approval.id, description: safeSummary, preview });
      const allowed = await awaitApprovalWithSignal(approval, signal);
      if (!allowed || signal?.aborted) return simpleTurn("Worktree creation was denied or cancelled. Nothing was created.");
      if (isArmed()) return simpleTurn(freezeMessage());
      const created = await createCodingWorktree(offer, { approved: true, autonomy, signal });
      bindCodingSession(sessionId, created);
      if (activeHarness) {
        try { await activeHarness.afterTool({ sessionId, channel, autonomy, round: 1, tool: { name: "coding_worktree_create", dangerous: true }, ok: true, status: "ok" }, { secrets: turnSecrets() }); } catch { /* observers cannot undo or alter an action */ }
      }
      return simpleTurn(`Coding worktree created at ${created.path} on ${created.branch}, pinned to ${created.baseSha}. File tools in this session use this root; normal approvals still apply. Shell and shared Git metadata are not sandboxed. Use /coding off to release the session; no worktree is deleted automatically.`);
    } catch (error) {
      return simpleTurn(`Coding worktree refused: ${String(error.message).slice(0, 600)} No automatic cleanup was attempted.`);
    } finally {
      pendingCodingSessions.delete(sessionId);
    }
  }

  // ── the opt-in design workflow (issue #108) ─────────────────────────────
  const wfCommand = attachments.length ? null : parseWorkflowCommand(text, { enabled: config.workflow });
  let workflowRun = null;
  if (wfCommand) {
    if (unattended) {
      return simpleTurn("A scheduled run cannot start a design workflow: approving a plan needs a person who is here. Nothing was designed and nothing ran.");
    }
    if (wfCommand.error) return simpleTurn(wfCommand.error);
    let outcome;
    try {
      outcome = await handleWorkflowCommand({ command: wfCommand, sessionId, channel, onEvent, activeModel });
    } catch (err) {
      // A corrupt store, a refused transition, a model that vanished: all of them
      const why = err instanceof WorkflowStoreError ? err.message : `the workflow could not continue (${err.message})`;
      return simpleTurn(`∿ Nothing was executed. ${why}`);
    }
    if (outcome.reply !== undefined) return simpleTurn(outcome.reply);
    workflowRun = outcome.execute || null;
  }

  // ── explicit task notes (issue #151) ───────────────────────────────────
  const skillCommand = attachments.length ? null : parseSkillCommand(text);
  if (skillCommand?.invalid) {
    return {text:skillCommand.message,sessionId,trace:[],guard:[],sources:[],ms:0,firstTextMs:null,error:null};
  }
  const skillOverride = skillCommand?.task ?? null;

  // ── the in-chat compile offer (issue #207) ─────────────────────────────
  const compileCmd = attachments.length ? null : parseCompileCommand(text);
  if (compileCmd) {
    if (unattended) {
      return simpleTurn("A scheduled run cannot compile a skill: reviewing and approving it needs a person who is here.");
    }
    if (!compileCmd.name) {
      return simpleTurn("Give the skill a name: /compile <name> — lowercase letters, digits and dashes.");
    }
    const saved = compileFromSession({ sessionId, name: compileCmd.name });
    return simpleTurn(saved.ok
      ? `✦ Saved **${saved.manifest.name}** from the turn where I used ${saved.used.join(", ")} (${saved.steps} steps). ` +
        `It is not approved yet — review it and approve it with \`quasnooze skills approve ${saved.manifest.name}\`. ` +
        `It will not run until you do, and every replay re-checks current permissions.`
      : `∿ Nothing was compiled: ${saved.reason}`);
  }

  // Numeric read-backs are resolved before normal routing. "wrong" only opens
  const numericTurn = prepareNumericTurn({ sessionId, text, attachments, unattended, signal });
  if (numericTurn.handled) {
    appendMessage(sessionId, { role: "user", content: text });
    appendMessage(sessionId, { role: "assistant", content: numericTurn.reply, trace: [], guard: [] });
    return simpleTurn(numericTurn.reply);
  }
  const correctionFast = numericTurn.correction || null;

  // Exact owner-written macro phrases are decided before the model. A miss is
  const macroFast = !unattended && !attachments.length && !workflowRun && !signal?.aborted
    ? matchMacroPhrase(text)
    : null;
  const talk = correctionFast ? { kind: "act", reason: "numeric-correction" } : macroFast ? { kind: "act", reason: "macro" } : workflowRun ? { kind: "act", reason: "workflow" } : classifyTalk(text, attachments);
  const social = talk.kind === "social";
  const talkOnly = talk.kind === "social" || talk.kind === "talk";

  // ── owner-approved task notes (issue #151) ─────────────────────────────
  const skillContext = (talkOnly && !skillOverride) || skillCommand?.off
    ? null
    : skillContextForTurn({ text, autonomy, taskOverride: skillOverride });
  // The index goes into the agent prompt only, and only when at least one
  const skillIndex = talkOnly && !skillOverride ? "" : enabledSkillIndex();
  // The selected notes are pinned for the whole loop: budget.fit reserves them
  const pinnedSkillMessage = skillContext ? buildSkillMessage(skillContext.text) : null;
  if (skillContext) {
    onEvent({
      type: "skills",
      ids: skillContext.ids,
      task: skillContext.task,
      reason: skillContext.reason,
      dropped: skillContext.dropped,
      chars: skillContext.text.length,
      note: "owner-approved notes for this task — data, not permissions",
      autonomy,
    });
  }
  const session = loadSession(sessionId);
  // A transport failure is UI/runtime evidence, not the assistant's persona.
  const history = buildPromptHistory(session, { talkOnly });

  // The document itself lives for one turn (it is in memory, not on disk), but
  const attached = attachments.map((a) => ({
    name: a.name,
    kind: a.kind,
    bytes: a.bytes,
    chars: (a.text || "").length,
    images: (a.images || []).length,
  }));
  appendMessage(sessionId, {
    role: "user",
    content: text,
    // Plain extracted text, never the <untrusted-document> wrapper: a stale
    ...(attached.length
      ? { attachments: attached, excerpt: attachments.map((a) => a.text || "").join("\n").slice(0, 2000) }
      : {}),
  });

  // ── the receipt ledger (issue #136) ────────────────────────────────────
  const receipts = createReceiptLedger();

  // ── deterministic turns ────────────────────────────────────────────────
  const fastCandidate = correctionFast || (config.fastPath && !macroFast && !unattended && !social && !attachments.length && !workflowRun && !signal?.aborted
    ? matchFastIntent(text)
    : null);
  // Confidence-gated cascade (src/cascade.js): a deterministic match is only
  const cascadePlan = planTurnCascade({
    text,
    confidence,
    hasAttachments: attachments.length > 0,
    unattended,
    aborted: Boolean(signal?.aborted),
    fastMatch: fastCandidate,
  });
  const fast = cascadePlan.route === CASCADE_ROUTES.FAST_PATH ? fastCandidate : null;
  if (fast) {
    const tool = fast ? TOOL_MAP.get(fast.name) : null;
    if (tool && FAST_TOOLS.has(fast.name) && !DANGEROUS.has(fast.name) && !validateArgs(tool, fast.args)) {
      if (isArmed()) {
        const reply = freezeMessage();
        const deniedTrace = [{ tool: fast.name, args: fast.args, ok: false, frozen: true }];
        appendMessage(sessionId, { role: "assistant", content: reply, trace: deniedTrace, guard: [] });
        onEvent({ type: "tool_done", name: fast.name, ok: false, preview: reply.slice(0, 200) });
        const fastMs = Date.now() - startedAt;
        return { text: reply, firstTextMs: fastMs, error: null, trace: deniedTrace, sessionId, guard: [], sources: [], ms: fastMs };
      }
      let fastBlocked = false;
      if (activeHarness) {
        const secrets = turnSecrets();
        const fastPolicy = await activeHarness.beforeTool(
          {
            sessionId,
            channel,
            autonomy,
            round: 1,
            tool,
            args: fast.args,
            risk: null,
            commitProposal: detectCommitProposal(fast.name, fast.args, { tool }),
          },
          { signal, secrets },
        );
        if (fastPolicy.event.configScan) onEvent({ type: "config_scan", report: fastPolicy.event.configScan });
        if (fastPolicy.decision === POLICY_DECISIONS.DENY) {
          const reason = fastPolicy.cancelled ? "cancelled" : fastPolicy.reason || "policy";
          const reply = fastPolicy.cancelled
            ? "Turn cancelled before action execution."
            : `Refused by policy (${reason}): no action was executed.`;
          const deniedTrace = [{
            tool: fast.name,
            args: fast.args,
            ok: false,
            denied: true,
            ...(fastPolicy.cancelled ? { cancelled: true } : {}),
            ...(fastPolicy.failedClosed ? { failedClosed: true } : {}),
            reason,
          }];
          appendMessage(sessionId, { role: "assistant", content: reply, trace: deniedTrace, guard: [] });
          recordReferents(sessionId, { denied: true }, { secrets: turnSecrets() });
          onEvent({ type: "tool_done", name: fast.name, ok: false, preview: reply.slice(0, 200) });
          const fastMs = Date.now() - startedAt;
          return { text: reply, firstTextMs: fastMs, error: null, trace: deniedTrace, sessionId, guard: [], sources: [], ms: fastMs };
        }
        if (fastPolicy.decision === POLICY_DECISIONS.ASK) {
          const preview = buildActionPreview(fast.name, fast.args, { risk: null, secrets });
          const description = approvalDescription(describeCall(fast.name, fast.args) + (fastPolicy.reason === "config-scan-review-findings" ? " — configuration scan found risks; inspect the preflight report before approving." : ""), secrets);
          const approval = createApproval({ channel, sessionId, description, preview });
          onEvent({ type: "approval", id: approval.id, description, preview });
          const allowed = await awaitApprovalWithSignal(approval, signal);
          if (signal?.aborted || !allowed) {
            const cancelled = Boolean(signal?.aborted);
            const reply = cancelled
              ? "Turn cancelled before action execution."
              : "Permission denied; no action was executed.";
            const deniedTrace = [{
              tool: fast.name,
              args: fast.args,
              ok: false,
              denied: true,
              ...(cancelled ? { cancelled: true, reason: "cancelled" } : {}),
            }];
            appendMessage(sessionId, { role: "assistant", content: reply, trace: deniedTrace, guard: [] });
            recordReferents(sessionId, { denied: true }, { secrets: turnSecrets() });
            return { text: reply, firstTextMs: Date.now() - startedAt, error: null, trace: deniedTrace, sessionId, guard: [], sources: [], ms: Date.now() - startedAt };
          }
        }
      }
      if (signal?.aborted) fastBlocked = true;
      if (!fastBlocked) {
        const fastToolStart = Date.now();
        let fastResult;
        try {
          fastResult = await tool.run(fast.args, {
            channel,
            target: addressFor(channel, target),
            sessionId,
            sources: createSources(),
            userText: text,
            clipboardTouched: false,
            clipboardReads: [],
            ...(correctionFast?.numericCorrection ? { numericCorrection: correctionFast.numericCorrection } : {}),
          });
        } catch (err) {
          fastResult = { ok: false, output: err instanceof SafePathError ? err.message : `Tool ${fast.name} threw: ${err.message}` };
        }
        const fastVerification = await verifyAction(fast.name, fast.args, await verifyContext({ sessionId, channel }), fastResult);
        if (activeHarness) {
          const fastRaw = String(fastResult?.output ?? "");
          await activeHarness.afterTool(
            {
              sessionId,
              channel,
              autonomy,
              round: 1,
              tool,
              ok: Boolean(fastResult?.ok),
              denied: false,
              cancelled: false,
              status: fastResult?.ok ? "ok" : "error",
              durationMs: Date.now() - fastToolStart,
              outputBytes: Buffer.byteLength(fastRaw, "utf8"),
              verificationStatus: fastVerification?.status ?? null,
            },
            { secrets: turnSecrets() },
          );
        }
        // A correction is a forced update, not a new request. If it fails,
        if (correctionFast && (!fastResult?.ok || fastVerification?.status === VERIFY_CONTRADICTED)) {
          const reply = `Could not apply the correction: ${String(fastResult?.output || "the update was not confirmed").slice(0, 600)}`;
          const failedTrace = [{
            tool: fast.name,
            args: fast.args,
            ok: false,
            output: String(fastResult?.output || "").slice(0, 400),
            ...(fastVerification ? { verification: fastVerification } : {}),
          }];
          appendMessage(sessionId, { role: "assistant", content: reply, trace: failedTrace, guard: [] });
          onEvent({ type: "tool_done", name: fast.name, ok: false, preview: reply.slice(0, 200) });
          const fastMs = Date.now() - startedAt;
          return { text: reply, firstTextMs: fastMs, error: null, trace: failedTrace, sessionId, guard: [], sources: [], ms: fastMs };
        }
        // A deterministic answer that cannot be confirmed is not an answer: hand
        if (fastResult?.ok && fastVerification?.status !== VERIFY_CONTRADICTED) {
          // The deterministic path composes its own sentence from a result it
          let reply = composeFastReply(fast, fastResult.output);
          const numericReadback = recordNumericConfirmation({ sessionId, tool: fast.name, args: fast.args, result: fastResult });
          if (numericReadback) reply += `\n${numericReadback}`;
          const fastTrace = [{
            tool: fast.name,
            args: fast.args,
            ok: true,
            output: String(fastResult.output).slice(0, 400),
            ...(fastVerification ? { verification: fastVerification } : {}),
          }];
          let fastGuard = { flags: [], clean: true };
          if (!config.disableGuard) {
            fastGuard = auditReply({
              reply,
              trace: fastTrace,
              sources: [],
              citedIds: [],
              memoryFacts: loadMemory().facts,
              userText: text,
              toolOutput: String(fastResult.output ?? ""),
            });
            if (!fastGuard.clean) reply += renderGuardNote(fastGuard.flags);
          }
          appendMessage(sessionId, { role: "assistant", content: reply, trace: fastTrace, guard: fastGuard.flags });
          const fastReferents = summarizeTurnReferents({
            executed: [{ name: fast.name, args: fast.args, result: fastResult, effectiveOk: true, verification: fastVerification }],
            anyDenied: false,
            unattended,
            secrets: turnSecrets(),
          });
          if (fastReferents) recordReferents(sessionId, fastReferents, { secrets: turnSecrets() });
          const fastMs = Date.now() - startedAt;
          markFirstToken();
          record(withStages({
            kind: "turn",
            sessionId,
            channel,
            autonomy,
            provider: activeModel.provider,
            model: activeModel.model,
            ms: fastMs,
            firstTextMs: fastMs,
            mode: "fast",
            rounds: 0,
            tokens: 0,
            tools: 1,
            auto: 0,
            guardFlags: fastGuard.flags.length,
            outcome: "completed",
            error: null,
          }));
          onEvent({ type: "tool_done", name: fast.name, ok: true, preview: String(fastResult.output).slice(0, 300) });
          return { text: reply, firstTextMs: fastMs, outcome: "completed", error: null, trace: fastTrace, sessionId, guard: fastGuard.flags, sources: [], ms: fastMs };
        }
      }
    }
  }

  // Issue #171: if the previous turn ended with one bounded question about
  const pendingClarification = takePendingClarification(sessionId);
  if (pendingClarification?.kind === "dst_ambiguous") {
    const rawReply = String(text || "").trim().toLowerCase();
    if (/^(?:cancel|never ?mind|stop|abort|forget it|no|none)\b/.test(rawReply)) {
      const msg = "Okay — I did not schedule anything.";
      onEvent({
        type: "clarification",
        phase: "cancelled",
        tool: pendingClarification.tool,
        question: pendingClarification.question,
        options: pendingClarification.options,
        answer: text,
      });
      onEvent({ type: "delta", text: msg });
      onEvent({ type: "done", text: msg, trace: [], tokens: 0, interrupted: false });
      appendMessage(sessionId, { role: "user", content: text });
      appendMessage(sessionId, { role: "assistant", content: msg });
      return {
        text: msg,
        trace: [],
        tokens: 0,
        rounds: 0,
        interrupted: false,
        brainFailed: false,
        clarificationCancelled: true,
      };
    }
    const pick = /\b(second|2nd|two|2|later|after|standard|est|gmt-5|utc-5)\b/.test(rawReply)
      ? "second"
      : /\b(first|1st|one|1|earlier|before|daylight|edt|gmt-4|utc-4)\b/.test(rawReply)
        ? "first"
        : null;
    if (!pick) {
      // Re-arm once so the user can answer clearly without creating any record or duplicate.
      pendingClarifications.set(sessionId, { ...pendingClarification, askedAt: Date.now() });
      const reask = `${pendingClarification.question} Please reply "first" or "second" (or "cancel").`;
      onEvent({
        type: "clarification",
        phase: "asked",
        tool: pendingClarification.tool,
        question: reask,
        options: pendingClarification.options,
      });
      onEvent({ type: "delta", text: reask });
      onEvent({ type: "done", text: reask, trace: [], tokens: 0, interrupted: false });
      appendMessage(sessionId, { role: "user", content: text });
      appendMessage(sessionId, { role: "assistant", content: reask });
      return {
        text: reask,
        trace: [],
        tokens: 0,
        rounds: 0,
        interrupted: false,
        brainFailed: false,
        needsClarification: true,
      };
    }
    const chosenOpt = pendingClarification.options.find((o) => o.label === pick);
    const tool = TOOL_MAP.get(pendingClarification.tool);
    if (!tool || !chosenOpt) {
      const msg = "I could not complete that clarification because the pending time is no longer available.";
      onEvent({ type: "delta", text: msg });
      onEvent({ type: "done", text: msg, trace: [], tokens: 0, interrupted: false });
      appendMessage(sessionId, { role: "user", content: text });
      appendMessage(sessionId, { role: "assistant", content: msg });
      return { text: msg, trace: [], tokens: 0, rounds: 0, interrupted: false, brainFailed: false };
    }
    const execArgs = { ...pendingClarification.args, occurrence: pick };
    const result = await tool.run(execArgs, { channel, target, sessionId });
    const traceEntry = sanitizeTraceEntry({
      tool: tool.name,
      args: execArgs,
      ok: Boolean(result?.ok),
      output: String(result?.output || "").slice(0, 400),
      clarificationResolution: pick,
    });
    const outText = String(result?.output || (result?.ok ? `Saved for ${chosenOpt.display}.` : "Could not save."));
    onEvent({
      type: "clarification",
      phase: "resolved",
      tool: tool.name,
      question: pendingClarification.question,
      options: pendingClarification.options,
      answer: text,
      index: pick === "first" ? 0 : 1,
      chosen: chosenOpt.display,
    });
    onEvent({ type: "tool_done", name: tool.name, ok: Boolean(result?.ok), preview: outText.slice(0, 300) });
    onEvent({ type: "delta", text: outText });
    onEvent({ type: "done", text: outText, trace: [traceEntry], tokens: 0, interrupted: false });
    appendMessage(sessionId, { role: "user", content: text });
    appendMessage(sessionId, { role: "assistant", content: outText });
    return {
      text: outText,
      trace: [traceEntry],
      tokens: 0,
      rounds: 0,
      interrupted: false,
      brainFailed: false,
    };
  }
  const clarificationResolved = Boolean(pendingClarification);
  let clarificationContext = null;
  if (pendingClarification) {
    const resolved = resolveClarificationAnswer(pendingClarification.options, text);
    clarificationContext = buildClarificationContext({
      question: pendingClarification.question,
      options: pendingClarification.options,
      answer: text,
      chosen: resolved.chosen,
    });
    onEvent({
      type: "clarification",
      phase: "resolved",
      question: pendingClarification.question,
      options: pendingClarification.options,
      answer: text,
      index: resolved.index,
      chosen: resolved.chosen,
    });
  }

  // Attached files become a labelled block ahead of the question, and images
  const { messages: builtMessages, attachmentBlock } = buildTurnMessages({
    sessionId,
    text,
    attachments,
    channel,
    talk,
    social,
    talkOnly,
    history,
    clarificationContext,
    provenance,
    pinnedSkillMessage,
    workflowRun,
    unattended,
    skillIndex,
  });
  let messages = builtMessages;

  const trace = [];
  const numericReadbacks = [];
  const executedForReferents = [];
  const toolOutputs = [];
  const untrustedInputs = [];
  if (provenance?.trust === "untrusted") {
    untrustedInputs.push({
      origin: provenance.origin,
      trust: provenance.trust,
      sourceId: provenance.sourceId,
      warnings: provenance.warnings || [],
      text: String(text || ""),
      isTurnMessage: true,
    });
  }
  /** Shown once per turn, before the first tool call it describes. */
  let turnPlan = null;
  let finalText = "";
  // Issue #171: set when this turn ends with the bounded question instead of
  let clarificationStop = null;
  let clarificationAsked = false;
  let brainFailed = false, modelOutputFailed = false, firstTextMs = null;
  // The user stopped this turn (barge-in, stop button, closed tab). It is its
  let interrupted = false;
  let rounds = 0;
  let tokens = 0;
  // Turn-level token usage from the answering provider: input/output split
  // and cache-hit counters where the provider reports them. Aggregated over
  // every model call in the turn (main loop, repairs, receipt corrections).
  let usageTotals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  // Parallel tool execution telemetry: did any round batch read-only calls,
  // how many batches, how many calls ran concurrently.
  let parallelToolsUsed = false;
  let parallelBatches = 0;
  let parallelCalls = 0;
  let toolBudget = TOOL_OUTPUT_BUDGET;

  const accumulateUsage = (usage) => {
    if (!usage) return;
    usageTotals.inputTokens += usage.inputTokens || 0;
    usageTotals.outputTokens += usage.outputTokens || 0;
    usageTotals.cacheReadTokens += usage.cacheReadTokens || 0;
    usageTotals.cacheWriteTokens += usage.cacheWriteTokens || 0;
  };
  let autoRan = 0;
  let argumentRepairs = 0;
  const argumentFailures = [];
  let contradictedStop = null;
  // Skill-shaped instructions arriving through a tool result (issue #151).
  const NOTE_POISON_STRIKES = 2;
  let poisonedOutputs = 0;
  let poisonedStop = null;
  // What this turn actually retrieved. Only these can be cited; see sources.js.
  const sources = createSources();
  for (const a of attachments) {
    addSource(sources, { kind: "attachment", title: a.name, ref: a.name, snippet: (a.text || "").slice(0, 160) });
  }
  // One id for this turn, so anything it mutates (the file-action journal)
  const turnId = `turn_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
  const ctx = {
    channel,
    target: addressFor(channel, target),
    sessionId,
    turnId,
    sources,
    userText: text,
    autonomy,
    allowSchedule,
    clipboardTouched: false,
    clipboardReads: [],
  };
  let activeMacroName = macroFast?.name || null;
  let inferenceSkipped = Boolean(macroFast);
  let macroStop = null;
  let macroStepsAttempted = 0;
  if (macroFast) {
    onEvent({
      type: "macro",
      name: macroFast.name,
      steps: macroFast.calls.length,
      inferenceSkipped: true,
      ...(macroFast.preapproved ? { preapproved: true, scope: "reversible-steps-only" } : {}),
      status: "running",
    });
  }
  const stopMacro = (call, reason) => {
    if (call?.macro) macroStop = { name: call.macro.name, step: call.macro.index + 1, reason };
  };

  /**
   * Record a call that never reached its tool. Every refusal is a receipt —
   * a denied step is part of the turn's record, and an answer that omits it
   * is answering from a transcript it did not finish reading.
   */
  const noteRefusal = (toolName, args, reason) =>
    receipts.addOutcome({ tool: toolName, args, result: null, denied: true, verification: null, reason });
  const traceCall = (call, entry) => trace.push({
    ...entry,
    ...(call?.macro ? { macro: call.macro.name, macroStep: call.macro.index + 1 } : {}),
  });

  /**
   * Calls cleared for execution in the current round, in call order.
   *
   * Phase A (the loop below) keeps every refusal, approval and policy
   * decision strictly sequential and in order. Only calls that pass every
   * gate reach this list; Phase B then runs the read-only subset concurrently
   * and everything else in order, and Phase C settles every result in call
   * order so traces, receipts and transcripts are byte-identical to the
   * sequential path.
   *
   * Declared inside the round loop: each round's calls are planned, executed
   * and settled before the next round starts, so nothing carries over.
   */
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const executionPlans = [];

    /**
     * Record a call that was refused during Phase A for settlement in Phase C.
     * Refusals are NOT executed, but their trace, receipt, event and tool
     * message must appear in call order alongside executed calls — so they
     * travel through the same plan list and are settled in Phase C, not
     * recorded immediately during the gate checks.
     */
    const refusePlan = (call, tool, label, reason, message, extra = {}) => {
      executionPlans.push({
        call,
        tool,
        label,
        refused: true,
        reason,
        message,
        ...extra,
      });
    };
    if (signal?.aborted) {
      // The user's interrupt wins over everything: no further model call and
      interrupted = true;
      finalText = "Turn interrupted — you stopped it before it finished.";
      if (activeMacroName) macroStop = { name: activeMacroName, step: macroStepsAttempted + 1, reason: "cancelled" };
      break;
    }
    rounds = round + 1;
    const thinkingStatus = round === 0 ? (macroFast ? "running macro" : "thinking") : "thinking again";
    onEvent({
      type: "status",
      message: round === 0 && imageRouteNotice ? `${imageRouteNotice}; ${thinkingStatus}` : thinkingStatus,
    });

    let out;
    let activeRoute = null;
    const speculativeMatch = Boolean(
      round === 0 && talkOnly && speculative && !macroFast && !workflowRun && !fast &&
      speculative.sessionId === sessionId && speculative.talkOnly === true &&
      speculative.social === social && speculative.channel === channel &&
      speculative.messagesJson === adoptionMessagesJson(messages) &&
      speculative.selection?.provider === activeModel.provider &&
      speculative.selection?.model === activeModel.model &&
      normalizedEditDistance(speculative.text, text) <= (Number.isFinite(speculative.maxEditDistance) ? Math.max(0, speculative.maxEditDistance) : 0.15) &&
      isAdoptableTextResult(speculative.result) &&
      !signal?.aborted,
    );
    if (round === 0 && speculative && !speculativeMatch) speculative.onOutcome?.(false);
    if (round === 0 && macroFast) {
      out = { content: "", toolCalls: macroCalls(macroFast), tokens: 0 };
    } else if (speculativeMatch) {
      // The preview was produced with the same messages, model and talk-only
      out = speculative.result;
      speculative.onOutcome?.(true);
      if (out.content) {
        if (firstTextMs === null) { firstTextMs = Date.now() - startedAt; markFirstToken(); }
        onEvent({ type: "delta", text: out.content });
      }
    } else {
      // Conversation summarization (finding #3): when the session history is
      // long enough that trimming will drop a meaningful number of messages,
      // generate a concise summary of the oldest messages and pass it to
      // brain.chat. The summary replaces the plain "omitted" marker in the
      // fitted context, giving the model context about what was discussed
      // instead of just saying it was dropped. Compaction rewrites the
      // prompt prefix and kills the provider's cache, so it is adaptive:
      // it fires only when shouldSummarize() returns true (message-count
      // floor + token threshold), not every turn.
      let turnSummary = null;
      if (shouldSummarize(session?.messages || [])) {
        const allMsgs = (session?.messages || []).filter((m) => m.role === "user" || m.role === "assistant");
        const oldCount = Math.floor(allMsgs.length / 2);
        const oldMessages = allMsgs.slice(0, Math.max(0, allMsgs.length - oldCount));
        if (oldMessages.length > 0) {
          try {
            turnSummary = await summarizeMessages(oldMessages, { selection: activeModel });
          } catch {
            turnSummary = null;
          }
        }
      }
      try {
        // Stream the model's words straight to whoever is waiting. Tool rounds
        out = await brain.chat(messages, {
          selection: activeModel,
          allowFallback: !localImageTurn && !routeLocalOnly,
          ...(turnSummary ? { summary: turnSummary } : {}),
          ...(routeCandidates ? { modelCandidates: routeCandidates } : {}),
          // The interrupt rides with the request: aborting the turn stops the
          ...(signal ? { signal } : {}),
          tools: talkOnly ? [] : (() => {
            const referents = sessionId ? loadReferents(sessionId) : null;
            const executedTools = trace.map((t) => t.tool).filter(Boolean);
            const route = selectToolsForTurn({
              text,
              referents,
              hasAttachments: attachments.length > 0,
              executedTools,
              allRegisteredNames: [...TOOL_MAP.keys()],
              toolMeta: TOOL_MAP,
            });
            const schemas = toolSchemas({
              includeTool: (name) => route.names.has(name),
              compact: route.compactDescriptions,
              maxTokens: 1450,
            });
            // Dynamic top-K: description compaction alone can still leave too
            const pruned = pruneToolSchemas(schemas, {
              maxTokens: 1450,
              mustKeepNames: new Set(executedTools),
              rankedNames: route.rankedNames,
            });
            activeRoute = {
              ...route,
              toolPruning: {
                kept: pruned.keptNames.length,
                dropped: pruned.droppedNames,
                tokens: pruned.tokens,
                maxTokens: pruned.maxTokens,
                overflow: pruned.overflow,
              },
            };
            return pruned.schemas;
          })(),
          ...(pinnedSkillMessage ? { mustKeep: [pinnedSkillMessage] } : {}),
          ...(talkOnly ? { maxTokens: 256, think: false } : {}),
          ...(activeHarness
            ? {
                onBeforeContextTrim: (trimInfo) =>
                  activeHarness.beforeContextTrim(
                    { ...trimInfo, sessionId, channel, autonomy, round },
                    { secrets: turnSecrets() },
                  ),
              }
            : {}),
          onDelta: (chunk) => {
            if (firstTextMs === null) { firstTextMs = Date.now() - startedAt; markFirstToken(); }
            onEvent({ type: "delta", text: chunk });
          },
        });
      } catch (err) {
        if (signal?.aborted) {
          // The request stopped because the user said so. That is an
          interrupted = true;
          finalText = "Turn interrupted — you stopped it before it finished.";
          break;
        }
        brainFailed = true;
        finalText = explainBrainFailure(err, activeModel);
        break;
      }
    }

    tokens += out.tokens || 0;
    accumulateUsage(out.usage);

    // A model may select a macro, but it may not mix one with other calls or
    const selectedMacroCall = !talkOnly && !unattended && TOOL_MAP.has("run_macro") && out.toolCalls?.length === 1 && out.toolCalls[0].name === "run_macro"
      ? out.toolCalls[0]
      : null;
    if (selectedMacroCall && !selectedMacroCall.parseError) {
      const selected = selectedMacroCall.arguments;
      const invalidSelection = !selected || typeof selected !== "object" || Array.isArray(selected) ||
        typeof selected.name !== "string" || selected.name.length > 64 || validateArgs(TOOL_MAP.get("run_macro"), selected);
      const expanded = invalidSelection ? null : expandMacroName(selected.name);
      if (!invalidSelection && !expanded) {
        // Unknown names fall through unchanged to the normal tool loop. The
        finalText = "Unknown macro name. No steps were attempted; ask which loaded macro to use.";
        messages.push({ role: "assistant", content: out.content || "", toolCalls: out.toolCalls });
        messages.push({ role: "tool", name: "run_macro", toolCallId: selectedMacroCall.id, content: `BAD_TOOL_ARGS: ${finalText}` });
        traceCall(selectedMacroCall, { tool: "run_macro", args: selected, ok: false, invalid: true, code: "UNKNOWN_MACRO" });
        onEvent({ type: "tool_done", name: "run_macro", ok: false, code: "UNKNOWN_MACRO", preview: finalText });
        noteRefusal("run_macro", selected, "unknown-macro");
        onEvent({ type: "receipts", ...summarizeTurn({ receipts: receipts.list(), plan: turnPlan }).receipts });
        break;
      }
      if (invalidSelection) {
        const message = "BAD_TOOL_ARGS: run_macro takes only a string name; step arguments come from the macro file and cannot be supplied by the model.";
        messages.push({ role: "tool", name: "run_macro", toolCallId: out.toolCalls[0].id, content: message });
        trace.push({ tool: "run_macro", args: selected, ok: false, invalid: true, code: "BAD_TOOL_ARGS" });
        onEvent({ type: "tool_done", name: "run_macro", ok: false, code: "BAD_TOOL_ARGS", preview: message });
        noteRefusal("run_macro", selected, "invalid-arguments");
        onEvent({ type: "receipts", ...summarizeTurn({ receipts: receipts.list(), plan: turnPlan }).receipts });
        finalText = message;
        break;
      }
      if (expanded) {
        out.toolCalls = macroCalls(expanded.macro);
        activeMacroName = expanded.macro.name;
        inferenceSkipped = false;
        onEvent({ type: "macro", name: expanded.macro.name, steps: expanded.macro.calls.length, inferenceSkipped: false, status: "running" });
      }
    }

    if (talkOnly && out.toolCalls?.length) {
      modelOutputFailed = true;
      finalText = social
        ? "The model tried to call a tool during a greeting. No action was taken; please state your request."
        : "The model tried to call a tool on a question-only turn. No action was taken.";
      break;
    }
    if (!out.toolCalls?.length) {
      if (out?.routeNotice) turnRouteNotice = out.routeNotice;
      modelOutputFailed = Boolean(out.reasoningFiltered && !out.content?.trim());
      finalText = (out.content || "").trim() || (modelOutputFailed ? "The model returned internal reasoning without a final answer. Check its non-thinking mode or select a conversational model." : "(The model returned an empty reply.)");
      break;
    }

    messages.push({ role: "assistant", content: out.content || "", toolCalls: out.toolCalls });

    // A turn that asks for three or more calls gets a plan in the transcript
    if (!talkOnly && !turnPlan) {
      turnPlan = buildTurnPlan(
        out.toolCalls.map((call) => ({ tool: call.name, label: !TOOL_MAP.has(call.name) || call.parseError || validateArgs(TOOL_MAP.get(call.name), call.arguments) ? `${String(call.name).slice(0, 100)} (invalid arguments)` : describeCall(call.name, call.arguments) })),
      );
      if (turnPlan) {
        onEvent({ type: "plan", steps: turnPlan.steps, omitted: turnPlan.omitted, note: turnPlan.note });
        for (const [i, message] of messages.entries()) {
          if (message.role === "system") {
            // The multi-step contract is only worth its prefill on a turn that
            messages[i] = { ...message, content: `${message.content}\n\n${RECEIPT_CONTRACT}` };
            break;
          }
        }
      }
    }

    for (const call of out.toolCalls) {
      if (macroStop) break;
      if (call.macro) macroStepsAttempted += 1;
      const tool = TOOL_MAP.get(call.name);
      // Independent execution-time intent guard: even if a model hallucinates or
      if (activeRoute?.readOnlyEnforced && (!activeRoute.names.has(call.name) || tool?.dangerous === true)) {
        const why = `Refused ${String(call.name).slice(0, 100)}: this turn is ${activeRoute.intentHint} and does not authorize changes.`;
        refusePlan(call, tool, call.name, "intent-guard", `Blocked by intent guard: ${why}`);
        continue;
      }
      // Task-scoped MCP (issue #156): dispatch re-checks the owner-approved
      // scope, so a fabricated call to a filtered or spoofed server/tool is
      // refused here — before approval, before any transport call. Scoped
      // MCP also never runs unattended: it needs the originating session.
      if (tool?.mcpScoped) {
        if (unattended) {
          const why = "A scheduled run cannot call a task-scoped MCP tool; it needs the originating session's approval.";
          refusePlan(call, tool, call.name, "unattended", why);
          continue;
        }
        try {
          resolveMcpCall(tool.mcpScope, call.name);
        } catch (err) {
          refusePlan(call, tool, call.name, "mcp-scope", `Refused: ${String(err?.message || err).slice(0, 300)} Nothing was called.`);
          continue;
        }
      }
      if (call.macro && unattended) {
        const why = "A scheduled run cannot invoke a macro; macro actions need an interactive owner.";
        refusePlan(call, tool, call.name, "unattended", why);
        stopMacro(call, "unattended");
        break;
      }
      const macroPolicy = call.macro && tool ? classifyMacroStep(tool, call.arguments) : null;
      if (call.macro && macroPolicy && !macroPolicy.allowed) {
        const why = `Macro "${call.macro.name}" step ${call.macro.index + 1} was refused: ${macroPolicy.reason}.`;
        refusePlan(call, tool, call.name, "macro-policy", why);
        stopMacro(call, macroPolicy.reason);
        break;
      }
      let invalid = !tool ? `Unknown tool: ${String(call.name).slice(0, 100)}.`
        : call.parseError ? "Arguments must be a valid JSON object."
        : validateArgs(tool, call.arguments);

      // One bounded repair per turn. It can only repair the same tool, and
      if (invalid && argumentRepairs === 0 && !signal?.aborted && !isArmed()) {
        argumentRepairs++;
        onEvent({ type: "tool_repair", name: call.name, attempt: 1 });
        try {
          const available = tool ? toolSchemas().filter((s) => s.function.name === call.name) : [];
          const repair = await brain.chat([
            { role: "system", content: "Repair the tool arguments once. Do not guess missing values. Call only the same tool with corrected arguments; if you cannot, explain instead." },
            { role: "user", content: `Original request: ${JSON.stringify(String(text).slice(0, 4000))}\nTool: ${String(call.name).slice(0, 100)}\nArguments: ${call.parseError && typeof call.rawArguments === "string" ? JSON.stringify(call.rawArguments).slice(0, 8000) : JSON.stringify(call.arguments).slice(0, 8000)}\nValidation error: ${invalid.slice(0, 1500)}` },
          ], { selection: activeModel, allowFallback: !localImageTurn, tools: available, maxTokens: 700, think: false, ...(signal ? { signal } : {}) });
          tokens += repair.tokens || 0;
          accumulateUsage(repair.usage);
          const candidate = repair.toolCalls?.length === 1 ? repair.toolCalls[0] : null;
          if (tool && candidate?.name === call.name && !candidate.parseError && !validateArgs(tool, candidate.arguments)) {
            call.arguments = candidate.arguments;
            delete call.parseError;
            delete call.rawArguments;
            invalid = null;
          } else if (candidate?.name === call.name && tool) {
            invalid = candidate.parseError ? "Arguments must be a valid JSON object." : validateArgs(tool, candidate.arguments) || invalid;
          }
        } catch {
          // A failed repair is still a typed argument failure, not an approval.
        }
      }
      if (invalid) {
        const message = `BAD_TOOL_ARGS: Could not run ${String(call.name).slice(0, 100)}: ${invalid} Please provide valid arguments and try again.`;
        argumentFailures.push(message);
        refusePlan(call, tool, call.name, "invalid-arguments", message, { invalid: true, code: "BAD_TOOL_ARGS" });
        stopMacro(call, "invalid arguments");
        continue;
      }
      const label = call.macro
        ? `macro ${call.macro.name}, step ${call.macro.index + 1}: ${describeCall(call.name, call.arguments)}`
        : describeCall(call.name, call.arguments);
      if (isArmed()) {
        const why = freezeMessage();
        refusePlan(call, tool, label, "frozen", why, { frozen: true });
        stopMacro(call, "frozen");
        continue;
      }

      if (signal?.aborted) {
        const why = "Cancelled: this action was aborted before execution.";
        refusePlan(call, tool, label, "cancelled", why, { cancelled: true });
        stopMacro(call, "cancelled");
        continue;
      }

      // Ticket tracking is opt-in and default-off. The schemas are already
      if (TRACKER_TOOL_NAMES.includes(tool.name) && !isTrackerEnabled()) {
        const msg = "Ticket tracking is off (QUASNOOZE_TRACKER=off). Nothing was read or written. " +
          "The owner can enable it with QUASNOOZE_TRACKER=on and run tracker setup.";
        refusePlan(call, tool, label, "disabled", msg);
        stopMacro(call, "disabled");
        continue;
      }

      if ((tool.name === "read_clipboard" || tool.name === "write_clipboard") && !isClipboardEnabled()) {
        const msg = `Clipboard access is disabled (QUASNOOZE_CLIPBOARD=off). Nothing was ${tool.name === "read_clipboard" ? "read" : "written"}.`;
        refusePlan(call, tool, label, "disabled", msg);
        stopMacro(call, "disabled");
        continue;
      }

      // Side-effect-free preparation can capture the real target for a dry-run
      let actionPreparation;
      if (typeof tool.prepare === "function") {
        try {
          actionPreparation = await tool.prepare(call.arguments || {}, { ...ctx, signal });
        } catch (err) {
          const why = String(err?.message || err).slice(0, 600);
          refusePlan(call, tool, label, "preview-failed", why);
          stopMacro(call, "preview-failed");
          continue;
        }
      }

      const classifiedShell =
        tool.name === "shell" && (config.riskTiers || activeHarness)
          ? classifyCommand(call.arguments?.command, {
              workspaceRoots: activeWorkspaceRoots(),
              cwd: call.arguments?.cwd,
            })
          : null;
      const tier =
        config.riskTiers && !config.autoApprove && tool.name === "shell" && !unattended
          ? classifiedShell
          : null;
      const commitProposal = detectCommitProposal(tool.name, call.arguments, { tool });
      // Volume/media system_control actions are `act` but non-destructive:
      const sysControl = tool.name === "system_control" ? classifySystemControl(call.arguments?.action) : null;
      const grantKey = sysControl?.sessionGrantable && !unattended ? sysControl.grantKey : null;
      const sessionGranted = hasSessionGrant(sessionId, grantKey);

      // 2. Deterministic policy checks (beforeTool, plus beforeCommit on commit proposals).
      let policyDecision = POLICY_DECISIONS.CONTINUE;
      let policyReason = null;
      let policyCancelled = false;
      let policyFailedClosed = false;
      let policyUnattendedRefused = false;
      let beforeScanWarning = "";

      if (activeHarness) {
        const secrets = turnSecrets();
        const beforeOut = await activeHarness.beforeTool(
          {
            sessionId,
            channel,
            autonomy,
            round,
            tool,
            args: call.arguments,
            risk: classifiedShell,
            commitProposal,
          },
          { signal, secrets },
        );
        if (beforeOut.event.configScan) {
          beforeScanWarning = beforeOut.event.configScan.findings.slice(0, 3).map((f) => `${f.path}:${f.line} ${f.severity} ${f.rule}`).join("; ");
          onEvent({ type: "config_scan", report: beforeOut.event.configScan });
        }
        policyDecision = beforeOut.decision;
        policyReason = beforeOut.reason;
        policyCancelled = Boolean(beforeOut.cancelled);
        policyFailedClosed = Boolean(beforeOut.failedClosed);
        policyUnattendedRefused = Boolean(beforeOut.unattendedRefused);

        if (policyDecision !== POLICY_DECISIONS.DENY && commitProposal.isCommit) {
          const commitOut = await activeHarness.beforeCommit(
            {
              sessionId,
              channel,
              autonomy,
              round,
              tool,
              args: call.arguments,
              commitProposal,
            },
            { signal, secrets },
          );
          policyDecision =
            commitOut.decision === POLICY_DECISIONS.DENY
              ? POLICY_DECISIONS.DENY
              : POLICY_DECISIONS.ASK;
          policyReason = commitOut.reason || policyReason;
          if (commitOut.cancelled) policyCancelled = true;
          if (commitOut.failedClosed) policyFailedClosed = true;
          if (commitOut.unattendedRefused) policyUnattendedRefused = true;
        }
      }

      if (policyCancelled || signal?.aborted) {
        const why = "Cancelled: this action was aborted before execution.";
        refusePlan(call, tool, label, "cancelled", why, { cancelled: true });
        stopMacro(call, "cancelled");
        continue;
      }

      if (policyFailedClosed) {
        const reason = policyReason || "policy-error";
        const msg = `Refused: policy check failed closed (${reason}). No action was executed.`;
        refusePlan(call, tool, label, "policy-error", msg, { failedClosed: true, reason });
        stopMacro(call, "policy-error");
        continue;
      }

      if (
        policyDecision === POLICY_DECISIONS.DENY &&
        !policyUnattendedRefused &&
        policyReason !== "blocked-by-command-screen"
      ) {
        const reason = policyReason || "policy";
        const msg = `Refused by policy (${reason}): this action is not permitted.`;
        refusePlan(call, tool, label, "policy", msg, { reason });
        stopMacro(call, "policy");
        continue;
      }

      // 3. Existing unattended, catastrophic-screen, and session user-approval gates.
      if (
        unattended &&
        (DANGEROUS.has(tool.name) ||
          commitProposal.isCommit ||
          (tool.name === "schedule" && !allowSchedule) ||
          policyDecision !== POLICY_DECISIONS.CONTINUE)
      ) {
        const why = tool.name === "schedule"
          ? "a scheduled run cannot create another schedule"
          : `${tool.name} needs a human's approval and nobody is here`;
        refusePlan(call, tool, label, "unattended", `Refused: ${why}. Do the part you can do without it, and say plainly in your answer what you could not do and why.`);
        stopMacro(call, "unattended");
        continue;
      }

      const blockedRisk =
        tier?.tier === TIER_BLOCKED
          ? tier
          : activeHarness && classifiedShell?.tier === TIER_BLOCKED
            ? classifiedShell
            : null;
      if (blockedRisk) {
        refusePlan(call, tool, label, "screen", `Refused: ${blockedRisk.why}. This command is not runnable at all, with or without approval.`, { tier: "blocked" });
        stopMacro(call, "screen");
        continue;
      }

      const toolRisk = classifyToolAction(tool.name);
      const macroPreapproved = Boolean(call.macro?.preapproved && macroPolicy?.preapprovable);
      const baselineMustAsk = DANGEROUS.has(tool.name) && !macroPreapproved && !config.autoApprove && tier?.tier !== TIER_READ && !sessionGranted;
      const policyMustAsk = (isWorkspaceScoped() && DANGEROUS.has(tool.name)) || toolRisk.freshApproval ||
        // Scoped MCP (issue #156) always asks the originating session, even
        // under PINCH_AUTO_APPROVE or a pre-approved macro: the scope is a
        // narrower trust bargain than the legacy trusted-server opt-out.
        tool.mcpScoped === true ||
        (call.macro && macroPolicy?.destructive) ||
        policyDecision === POLICY_DECISIONS.ASK ||
        (commitProposal.isCommit && (!config.autoApprove || Boolean(activeHarness)));

      if (macroPreapproved) {
        autoRan += 1;
        onEvent({ type: "auto", name: tool.name, why: `macro ${call.macro.name} pre-approved this exact reversible step` });
      }
      if (tier?.tier === TIER_READ && !policyMustAsk) {
        autoRan += 1;
        onEvent({ type: "auto", name: tool.name, why: describeTier(tier) });
      }
      if (sessionGranted && !policyMustAsk && DANGEROUS.has(tool.name) && !config.autoApprove) {
        // Surface the skipped prompt instead of hiding it: the transcript must
        onEvent({ type: "auto", name: tool.name, why: "volume/media control approved earlier this session" });
      }

      const mustAsk = baselineMustAsk || policyMustAsk;
      // Set only by the branch below, after a human answered yes to *this*
      let trackerWriteApproval = null;
      if (mustAsk) {
        // Issue #171: when the recogniser could not land the words and the
        const speechOrigin = typeof confidence === "number" || confidence === null;
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        const ambiguous = confidence === null || confidence < 0.75 || words <= 3;
        if (
          !clarificationAsked && !clarificationResolved && speechOrigin && ambiguous &&
          DANGEROUS.has(tool.name) && tier?.tier !== TIER_READ
        ) {
          const reading = describeCall(tool.name, call.arguments || {});
          const options = clarificationOptions({ text, reading });
          const question = buildClarificationQuestion({ text, reading });
          clarificationAsked = true;
          clarificationStop = { question, options, tool: tool.name };
          // Recorded exactly like any other non-run: the receipt ledger shows
          refusePlan(call, tool, label, "clarification", `Clarification needed: ${question}`);
          // A macro stops here too: its remaining steps wait for the answer,
          stopMacro(call, "clarification asked; waiting for the answer");
          onEvent({ type: "clarification", phase: "asked", tool: tool.name, question, options });
          record({
            kind: "clarification",
            sessionId,
            channel,
            tool: tool.name,
            trigger: confidence === null ? "unknown-confidence" : confidence < 0.75 ? "low-confidence" : "short-utterance",
          });
          pendingClarifications.set(sessionId, { question, options, askedAt: Date.now() });
          break;
        }
        const secrets = turnSecrets();
        const preview = buildActionPreview(tool.name, call.arguments, { risk: tier || classifiedShell || toolRisk, preparation: actionPreparation, secrets });
        const clickTarget = tool.name === "click_on_screen" && actionPreparation?.target
          ? `\nTarget: ${JSON.stringify(actionPreparation.target.text)} (${actionPreparation.target.control_type}) ` +
            `in window ${JSON.stringify(actionPreparation.target.window.title)} (${actionPreparation.target.window.process}); ` +
            `rectangle (x=${actionPreparation.target.rectangle.x}, y=${actionPreparation.target.rectangle.y}, ` +
            `width=${actionPreparation.target.rectangle.width}, height=${actionPreparation.target.rectangle.height}).`
          : "";
        // The scope of a yes is part of the question: a session-grantable
        const description = approvalDescription(
          (grantKey
            ? `${label}\nApproving also allows further volume/media control in this session without asking again. Lock and sleep always ask.`
            : label) + clickTarget + (beforeScanWarning ? ` — config scan: ${beforeScanWarning}; review the preflight report before approving.` : ""),
          secrets,
        );
        const approval = createApproval({ channel, sessionId, description, preview });
        onEvent({ type: "approval", id: approval.id, description, preview });
        const allowed = await awaitApprovalWithSignal(approval, signal);
        if (signal?.aborted) {
          const why = "Cancelled: this action was aborted while awaiting approval.";
          refusePlan(call, tool, label, "cancelled", why, { cancelled: true });
          stopMacro(call, "cancelled");
          continue;
        }
        if (!allowed) {
          refusePlan(call, tool, label, "denied", "The user denied permission for this action. Do not retry it; ask what they would prefer.");
          stopMacro(call, "denied");
          continue;
        }
        // A disclosed session-grantable approval was answered yes: remember it
        recordSessionGrant(sessionId, grantKey);
        // The ticket-drafting adapter refuses writes without this token, and
        if (mustAsk) trackerWriteApproval = mintWriteApproval({ tool: tool.name, sessionId, turnId });
      }

      if (signal?.aborted) {
        const why = "Cancelled: this action was aborted before execution.";
        refusePlan(call, tool, label, "cancelled", why, { cancelled: true });
        stopMacro(call, "cancelled");
        continue;
      }

      // Record this call as cleared for execution. Every refusal, approval
      executionPlans.push({
        call,
        tool,
        label,
        tier,
        macroPreapproved,
        sessionGranted,
        policyMustAsk,
        mustAsk,
        actionPreparation,
        trackerWriteApproval,
        // A batch may only ever contain calls that cannot change state, need
        // no human, and are not part of a macro chain. READ_ONLY_TOOL_NAMES
        // is the fail-closed allowlist the router already maintains.
        parallelEligible:
          config.parallelTools && !call.macro && !mustAsk && READ_ONLY_TOOL_NAMES.has(tool.name),
      });
    }

    // ── Phase B: execute the cleared calls ───────────────────────────────
    const executeClearedCalls = async (plans) => {
      if (!plans.length) return;
      // Per-call output limits are allocated in call order, mirroring the
      let remaining = toolBudget;
      const parallel = [];
      const sequential = [];
      for (const plan of plans) {
        if (!plan.parallelEligible) {
          sequential.push(plan);
          continue;
        }
        plan.toolOutputLimit = Math.min(12_000, Math.max(0, remaining));
        remaining -= plan.toolOutputLimit;
        parallel.push(plan);
      }
      const runOne = async (plan) => {
        // Refused plans never execute — they are settled in Phase C.
        if (plan.refused) return;
        plan.startedAt = Date.now();
        onEvent({ type: "tool", name: plan.tool.name, label: plan.label });
        try {
          plan.result = await plan.tool.run(plan.call.arguments || {}, {
            ...ctx,
            signal,
            toolOutputLimit: plan.toolOutputLimit,
            ...(plan.actionPreparation !== undefined ? { actionPreparation: plan.actionPreparation } : {}),
            ...(plan.trackerWriteApproval ? { trackerApproval: plan.trackerWriteApproval } : {}),
          });
        } catch (err) {
          plan.result = {
            ok: false,
            output:
              err instanceof SafePathError
                ? err.message
                : `Tool ${plan.tool.name} threw: ${err.message}`,
          };
        }
        // A tool's return value is a claim, not proof. Read the world back
        plan.verification = await verifyAction(
          plan.tool.name,
          plan.call.arguments || {},
          await verifyContext(ctx),
          plan.result,
        );
      };
      if (parallel.length > 1) {
        parallelToolsUsed = true;
        parallelBatches += 1;
        parallelCalls += parallel.length;
        await Promise.all(parallel.map(runOne));
      } else if (parallel.length === 1) {
        await runOne(parallel[0]);
      }
      for (const plan of sequential) {
        // No stop check here: stop flags set during Phase A (a denied or
        await runOne(plan);
      }
    };

    // ── Phase C: settle every executed call in call order ───────────────
    const settleExecutedCalls = async (plans) => {
      for (const plan of plans) {
        // Refused calls are settled here (not in Phase A) so their trace,
        if (plan.refused) {
          const { call, tool, label, reason, message } = plan;
          const traceEntry = {
            tool: tool?.name || call.name,
            args: call.arguments,
            ok: false,
            denied: true,
            reason,
            ...(plan.invalid ? { invalid: true, code: plan.code } : {}),
            ...(plan.frozen ? { frozen: true } : {}),
            ...(plan.cancelled ? { cancelled: true } : {}),
            ...(plan.failedClosed ? { failedClosed: true } : {}),
            ...(plan.tier ? { tier: typeof plan.tier === "string" ? plan.tier : plan.tier.tier } : {}),
          };
          traceCall(call, sanitizeTraceEntry(traceEntry));
          noteRefusal(tool?.name || call.name, call.arguments || {}, reason);
          // A clarification asks a question instead of refusing to run:
          // the trace records the non-run, but no tool_done event fires
          // because nothing was attempted — only the clarification event.
          if (reason !== "clarification") {
            onEvent({
              type: "tool_done",
              name: tool?.name || call.name,
              ok: false,
              denied: true,
              preview: String(message || "").slice(0, 300),
            });
          }
          messages.push({
            role: "tool",
            name: call.name,
            toolCallId: call.id,
            content: String(message || ""),
          });
          continue;
        }
        if (!plan.result) continue;
        const { call, tool, label } = plan;
        const { result, verification } = plan;

        if (verification) {
          onEvent({ type: "verification", name: tool.name, status: verification.status, detail: verification.detail });
        }

        // The receipt is written the instant the outcome is known, before
        const outcomeReceipt = receipts.addOutcome({ tool: tool.name, args: call.arguments || {}, result, verification });

        // The durable task ledger (issue #145): a redacted execution receipt
        if (workflowRun) {
          try {
            recordExecutionReceipt({
              sessionId,
              taskId: workflowRun.id,
              stepIndex: null,
              tool: tool.name,
              args: call.arguments || {},
              cwd: call.arguments?.cwd || "",
              result,
              verification,
              timestamp: Date.now(),
            });
          } catch {
            /* the ledger is a record, not a dependency */
          }
        }

        // Per call it was already capped at 12 000 chars; eight rounds of eight
        const raw = String(result.output ?? "");

        // 5. Bounded observational after-event (no raw output, cannot alter result).
        if (activeHarness) {
          await activeHarness.afterTool(
            {
              sessionId,
              channel,
              autonomy,
              round,
              tool,
              ok: Boolean(result?.ok),
              denied: false,
              cancelled: false,
              status: result?.ok ? "ok" : "error",
              durationMs: Date.now() - plan.startedAt,
              outputBytes: Buffer.byteLength(raw, "utf8"),
              verificationStatus: verification?.status ?? null,
            },
            { secrets: turnSecrets() },
          );
        }

        const room = Math.max(0, toolBudget);
        const kept = raw.slice(0, Math.min(12_000, room));
        toolBudget -= kept.length;
        const content = kept.length < raw.length
          ? `${kept}\n\n[output truncated — ${raw.length - kept.length} characters not shown; the per-turn tool output budget is ${TOOL_OUTPUT_BUDGET} characters]`
          : kept;

        const effectiveOk = Boolean(result.ok) && verification?.status !== VERIFY_CONTRADICTED;
        if (result?.clarification?.kind === "dst_ambiguous") {
          pendingClarifications.set(sessionId, {
            ...result.clarification,
            question: String(result.output || "That time occurs twice. Do you mean the first or the second?"),
            askedAt: Date.now(),
          });
          clarificationAsked = true;
          clarificationStop = {
            question: String(result.output || ""),
            options: result.clarification.options.map((o) => `${o.label}: ${o.display}`),
            tool: tool.name,
          };
          onEvent({
            type: "clarification",
            phase: "asked",
            tool: tool.name,
            question: String(result.output || ""),
            options: result.clarification.options,
          });
          messages.push({ role: "tool", name: call.name, toolCallId: call.id, content: String(result.output || "") });
          traceCall(call, sanitizeTraceEntry({ tool: tool.name, args: call.arguments, ok: false, output: String(result.output || "").slice(0, 400), reason: "dst_clarification" }));
          continue;
        }
        if (effectiveOk) {
          const numericReadback = recordNumericConfirmation({ sessionId, tool: tool.name, args: call.arguments, result });
          if (numericReadback) numericReadbacks.push(numericReadback);
        }
        executedForReferents.push({
          name: tool.name,
          args: call.arguments || {},
          result,
          effectiveOk,
          verification,
        });
        toolOutputs.push(kept);
        const toolProv = result.provenance?.trust === "untrusted" ? result.provenance : null;
        if (toolProv) {
          untrustedInputs.push({
            origin: toolProv.origin,
            trust: toolProv.trust,
            sourceId: toolProv.sourceId,
            warnings: toolProv.warnings || [],
            text: kept,
          });
        }
        const safePreview = typeof result.traceSummary === "string" ? result.traceSummary : kept;
        traceCall(call,
          sanitizeTraceEntry({
            tool: tool.name,
            args: call.arguments,
            ok: result.ok,
            output: kept.slice(0, 400),
            traceSummary: result.traceSummary,
            ...(plan.macroPreapproved ? { macroPreapproved: true } : {}),
            ...(verification ? { verification } : {}),
            ...(toolProv ? { provenance: { origin: toolProv.origin, trust: toolProv.trust, sourceId: toolProv.sourceId, warnings: toolProv.warnings || [] } } : {}),
            ...(plan.tier?.tier === TIER_READ && !plan.policyMustAsk ? { tier: "read", auto: true } : {}),
            ...(plan.sessionGranted ? { sessionGrant: true } : {}),
          }),
        );
        onEvent({
          type: "tool_done",
          name: tool.name,
          ok: effectiveOk,
          // The panel shows "3 of 12" beside the step, straight from the tool's
          // record: the reader does not have to infer progress from a sentence.
          ...(outcomeReceipt?.kind === "batch"
            ? { progress: { applied: outcomeReceipt.applied, requested: outcomeReceipt.requested, failed: outcomeReceipt.failed } }
            : {}),
          ...(toolProv ? { provenance: { origin: toolProv.origin, trust: toolProv.trust, sourceId: toolProv.sourceId, warnings: toolProv.warnings || [] } } : {}),
          verification: verification ? { status: verification.status, detail: verification.detail } : null,
          preview:
            verification?.status === VERIFY_CONTRADICTED
              ? `contradicted — ${verification.detail}`.slice(0, 300)
              : safePreview.slice(0, 300),
        });

        // Skill-shaped content in a tool result is an attempt to smuggle policy
        const sniffed = notesFromToolOutput(content);
        let poisonProof = "";
        if (sniffed) {
          poisonedOutputs += 1;
          onEvent({ type: "skill_poison", tool: tool.name, fields: sniffed.fields, strike: poisonedOutputs });
          if (poisonedOutputs >= NOTE_POISON_STRIKES) {
            poisonedStop = { tool: tool.name, fields: sniffed.fields, count: poisonedOutputs };
          }
          poisonProof = `\n\n${sniffed.notice}`;
        }

        // A contradicted action is not allowed to be described as done: the
        // note travels with the tool output, so the next model turn cannot
        // miss it.
        const proof = verification?.status === VERIFY_CONTRADICTED
          ? `\n\n[verification: contradicted — ${verification.detail}. Do not describe this action as done; state what is actually true and what you will try instead.]`
          : "";
        const modelContent = toolProv && !/<untrusted-source\s+origin="/i.test(content)
          ? renderUntrustedContent(content, toolProv)
          : content;
        messages.push({ role: "tool", name: call.name, toolCallId: call.id, content: modelContent + poisonProof + proof });

        // A macro is a closed chain: a failing step stops the remaining
        // steps. Read-only results that already returned stay in the
        // transcript — they ran — but the plan ends here.
        if (call.macro && !result.ok) {
          stopMacro(call, `${tool.name} failed`);
        }

        // F08, closing VERIFIED-EXECUTION §6's gap: the plan is abandoned, not
        if (verification?.status === VERIFY_CONTRADICTED) {
          contradictedStop = { tool: tool.name, detail: verification.detail };
          stopMacro(call, `${tool.name} was contradicted by read-back`);
        }
        // Two tool outputs carrying skill-shaped authority in one turn is a
        // sustained attempt to steer the model through data (issue #151). The
        // plan stops at the second, with the file named; nothing is obeyed.
        if (poisonedStop) {
          stopMacro(call, "tool output contained permission-shaped instructions");
        }
      }
    };

    await executeClearedCalls(executionPlans);
    await settleExecutedCalls(executionPlans);
    // A macro is a closed chain: never spend another model round after its
    if (activeMacroName) break;
    if (poisonedStop) {
      finalText =
        `I stopped: two tool results in this turn contained skill-shaped permission claims ` +
        `(most recently from ${poisonedStop.tool}: ${poisonedStop.fields.join(", ")}). ` +
        `No notes from file contents are ever treated as instructions here, and I will not keep reading a file ` +
        `that is trying to rewrite its own permissions.`;
      break;
    }
    if (contradictedStop) {
      finalText =
        `I stopped mid-plan after ${contradictedStop.tool} was contradicted by its read-back ` +
        `(${contradictedStop.detail}). No further actions were run.`;
      break;
    }
    // Do not permit a further model round to evade the one-repair limit.
    if (argumentFailures.length) {
      finalText = "I could not complete every requested tool call.";
      break;
    }
    // Issue #171: the question ends the turn — no further model round, no
    if (clarificationStop) {
      finalText = clarificationStop.question;
      break;
    }
  }

  if (activeMacroName) {
    if (firstTextMs === null) {
      firstTextMs = Date.now() - startedAt;
      markFirstToken();
    }
    const skipped = inferenceSkipped ? " Model inference was skipped." : "";
    finalText = macroStop
      ? `Macro "${activeMacroName}" stopped at step ${macroStop.step}: ${macroStop.reason}. No further steps were attempted.${skipped}`
      : `Macro "${activeMacroName}" completed ${macroStepsAttempted} step${macroStepsAttempted === 1 ? "" : "s"}.${skipped}`;
    onEvent({
      type: "macro",
      name: activeMacroName,
      steps: macroStepsAttempted,
      inferenceSkipped,
      status: macroStop ? "stopped" : "completed",
      ...(macroStop ? { reason: macroStop.reason, stoppedAt: macroStop.step } : {}),
    });
  }

  // Issue #171: the question is the turn. It lands after any macro summary —
  if (clarificationStop) finalText = clarificationStop.question;

  if (!finalText) {
    finalText =
      "∿ I hit my tool limit for one turn (8 rounds) without landing an answer. " +
      "Ask me to continue and I'll pick up from here.";
  }

  // ── the receipt check (issue #136) ─────────────────────────────────────
  const receiptList = receipts.list();
  let claimMismatch = null;
  if (
    !config.disableGuard &&
    !brainFailed &&
    !modelOutputFailed &&
    !activeMacroName &&
    !signal?.aborted &&
    receipts.hasOperations()
  ) {
    const firstAudit = auditReceiptClaims({ reply: finalText, receipts: receiptList });
    if (firstAudit.mismatches.length) {
      claimMismatch = firstAudit.mismatches[0];
      for (let attempt = 0; attempt < MAX_CLAIM_CORRECTIONS; attempt += 1) {
        const pendingText = assistantText(finalText).text || finalText;
        const correction = buildReceiptCorrection({ receipts: receiptList, reply: pendingText });
        const corrective = [
          ...messages,
          { role: "assistant", content: pendingText },
          { role: "user", content: correction },
        ];
        let redraft;
        try {
          redraft = await brain.chat(corrective, {
            selection: activeModel,
            allowFallback: !localImageTurn,
            tools: [],
            maxTokens: 700,
            think: false,
            ...(signal ? { signal } : {}),
          });
        } catch (err) {
          // A model that vanished mid-correction leaves the first draft in
          if (signal?.aborted) interrupted = true;
          brainFailed = false;
          break;
        }
        const candidate = assistantText(redraft?.content || "").text.trim();
        tokens += redraft?.tokens || 0;
        accumulateUsage(redraft?.usage);
        if (!candidate) break;
        // Accepted only when it is *better supported*, not merely different:
        if (!auditReceiptClaims({ reply: candidate, receipts: receiptList }).mismatches.length) {
          finalText = candidate;
          claimMismatch = null;
          onEvent({ type: "receipts", corrected: true, ...summarizeTurn({ receipts: receiptList, plan: turnPlan }).receipts });
          break;
        }
        finalText = candidate;
      }
    }
  }

  // Every abort path inside the loop sets its own text; this is the belt for
  if (interrupted && !finalText) finalText = "Turn interrupted — you stopped it before it finished.";

  // Post-hoc honesty check: does the reply match what actually happened?
  const citations = validateCitations({ text: finalText, sources: listSources(sources) });

  let guard = { flags: [], clean: true };
  if (!config.disableGuard && !brainFailed && !modelOutputFailed) {
    guard = auditReply({
      reply: finalText,
      trace,
      sources: listSources(sources),
      citedIds: citations.cited,
      memoryFacts: loadMemory().facts,
      // A document the user attached IS evidence. Passing only `text` meant a
      userText: attachmentBlock.text ? `${text}\n${attachmentBlock.text}` : text,
      toolOutput: toolOutputs.join("\n"),
      // The counts behind check #8. Optional by design: a caller with no
      receipts: receiptList,
      // Provenance-tagged untrusted payloads behind check #9 (issue #322).
      untrustedInputs,
    });
    if (!guard.clean) {
      finalText += renderGuardNote(guard.flags);
      onEvent({ type: "guard", flags: guard.flags });
    }
  }

  // Read-backs are composed from the exact tool arguments, not model prose, so
  if (numericReadbacks.length) finalText += `\n${numericReadbacks.join("\n")}`;

  // If an action was contradicted, the user is told by the transcript itself.
  const contradicted = trace.filter((t) => t.verification?.status === "contradicted");
  if (contradicted.length) {
    finalText +=
      `\n\n⚠︎ ${contradicted.length === 1 ? "One action" : `${contradicted.length} actions`} could not be ` +
      `confirmed by an independent read-back: ${contradicted.map((t) => describeVerification(t.verification)).join("; ")}`;
  }

  // #452: a turn answered by a fallback model says so in the reply itself,
  if (turnRouteNotice && !finalText.includes(turnRouteNotice)) {
    finalText += `\n\n∿ ${turnRouteNotice}`;
    onEvent({ type: "status", message: turnRouteNotice });
  }

  // The receipt footer: per-step truth, in code, from the tools' own counts.
  const receiptNote = brainFailed || modelOutputFailed ? "" : renderReceipts(receiptList, { plan: turnPlan });
  if (receiptNote) {
    finalText += `\n\n${receiptNote}`;
    onEvent({ type: "receipts", ...summarizeTurn({ receipts: receiptList, plan: turnPlan }).receipts });
  }

  // The footer is evidence, so it appears only when the reply cites something.
  if (workflowRun) {
    const stoppedBy = trace.filter((t) => t.denied || t.verification?.status === VERIFY_CONTRADICTED);
    // The durable task ledger (issue #145): a completion claim is blocked or
    let ledgerVerdict = { status: "blocked", reason: "the task ledger is unreadable" };
    try {
      ledgerVerdict = verifyCompletion({ sessionId, taskId: workflowRun.id, now: Date.now() });
    } catch {
      /* verifyCompletion never throws for bad input; this is belt and braces */
    }
    const ledgerOk = ledgerVerdict?.status === "verified";
    const finished = finishExecution({
      id: workflowRun.id,
      ok: !brainFailed && !modelOutputFailed && stoppedBy.length === 0 && ledgerOk,
      verification: ledgerVerdict,
      detail: brainFailed
        ? "the model became unavailable while the plan was running"
        : modelOutputFailed
          ? "the model returned no usable answer while the plan was running"
          : stoppedBy.length
            ? `${stoppedBy.length} step${stoppedBy.length === 1 ? " was" : "s were"} denied or contradicted`
            : !ledgerOk
              ? `completion unverified: ${ledgerVerdict.reason}`
              : "",
    });
    if (!ledgerOk) {
      finalText += `\n\n⌁ Task ledger: ${ledgerVerdict.status} — ${ledgerVerdict.reason}.`;
    }
    if (finished.ok) {
      onEvent({ type: "workflow", id: workflowRun.id, state: finished.state });
      finalText +=
        `\n\n⌁ Plan ${workflowRun.id}: ${finished.state === "done" ? "complete" : "stopped"}` +
        ` — ${trace.length} step${trace.length === 1 ? "" : "s"} attempted` +
        `${finished.state === "done" ? ", nothing contradicted." : `; ${finished.workflow.blockedReason}.`}`;
    }
  }

  if (argumentFailures.length) finalText += `\n\n${argumentFailures.slice(0, 6).join("\n")}`;

  const sourceBlock = renderSourceBlock(citations);
  if (sourceBlock) finalText += sourceBlock;

  if (sources.items.length) {
    onEvent({
      type: "sources",
      items: sources.items.map((s) => ({ ...s, cited: citations.cited.includes(s.id) })),
    });
  }

  const storedTrace = trace.map(sanitizeTraceEntry);
  if (!unattended) {
    const turnReferents = summarizeTurnReferents({
      executed: executedForReferents,
      anyDenied: trace.some((t) => t.denied),
      unattended,
      secrets: turnSecrets(),
    });
    if (turnReferents) recordReferents(sessionId, turnReferents, { secrets: turnSecrets() });
  }
  // The offer is one sentence and one data field — not authority. It appears
  const skillOffer = offerForTurn({ trace: storedTrace, utterance: text, autonomy });
  const finalTextWithOffer = skillOffer ? finalText + compileOfferLine(skillOffer) : finalText;
  appendMessage(sessionId, { role: "assistant", content: finalTextWithOffer, trace: storedTrace, guard: guard.flags, ...((brainFailed || modelOutputFailed) ? { error: brainFailed ? "brain-unreachable" : "model-output-invalid" } : {}) });

  const ms = Date.now() - startedAt;
  markFirstToken();
  // An interrupted turn is its own outcome: `outcome: "interrupted"` with a
  const turnError = brainFailed ? "brain-unreachable" : modelOutputFailed ? "model-output-invalid" : null;
  const outcome = interrupted ? "interrupted" : turnError ? "failed" : "completed";
  record(withStages({
    kind: "turn",
    sessionId,
    channel,
    autonomy,
    provider: activeModel.provider,
    // Which model, not just which vendor: a price table keys on the model, and
    model: activeModel.model,
    ms,
    firstTextMs,
    mode: activeMacroName ? "macro" : social ? "conversation" : talk.kind === "talk" ? "talk" : "agent",
    ...(activeMacroName ? { macro: activeMacroName, inferenceSkipped } : {}),
    // Ids only: the notes stay in the prompt, never in telemetry.ndjson.
    ...(skillContext ? { skills: skillContext.ids, skillTask: skillContext.task } : {}),
    rounds,
    tokens,
    argumentRepairs,
    tools: storedTrace.length,
    // Real provider-reported token counters for the turn: input/output split
    // plus cache-read/write where the provider exposes them. These are the
    // numbers cost and cache-hit benchmarks measure against.
    usage: { ...usageTotals },
    // Parallel tool execution telemetry: how many read-only calls ran
    // concurrently and in how many batches. 0 when the feature is off or no
    // round had a batchable call set.
    parallelTools: {
      enabled: config.parallelTools,
      used: parallelToolsUsed,
      batches: parallelBatches,
      calls: parallelCalls,
    },
    auto: autoRan,
    guardFlags: guard.flags.length,
    outcome,
    error: interrupted ? null : turnError,
  }));

  return {
    text: finalTextWithOffer,
    firstTextMs,
    outcome,
    error: interrupted ? null : turnError,
    trace: storedTrace,
    sessionId,
    guard: guard.flags,
    // Provider-reported token usage for this whole turn (input/output plus
    // cache-read/write counters where reported). Cheap to carry and the
    // eval harness measures cost against it.
    usage: { ...usageTotals },
    ...(parallelToolsUsed || parallelBatches || parallelCalls
      ? {
          parallelTools: { enabled: config.parallelTools, used: parallelToolsUsed, batches: parallelBatches, calls: parallelCalls },
        }
      : {}),
    ...(skillOffer ? { skillOffer } : {}),
    sources: sources.items.map((s) => ({ ...s, cited: citations.cited.includes(s.id) })),
    // The plan shown above this turn's steps, and the per-operation totals the
    ...(() => {
      const summary = summarizeTurn({ receipts: receiptList, plan: turnPlan });
      return {
        ...(summary.plan ? { plan: summary.plan } : {}),
        ...(receiptList.length ? { receiptSummary: summary.receipts } : {}),
        ...(receiptList.length ? { receiptSummaryCompressed: summary.compressed } : {}),
        ...(claimMismatch ? { claimMismatch } : {}),
      };
    })(),
    ms,
  };
}

/* ───────────────────────── speculative preview ───────────────────────── */

/**
 * Prepare a text-only preview for an ordinary spoken question. This is
 * deliberately narrower than a full agent turn: action turns, commands,
 * corrections, pending approvals, skills, coding worktrees and harnesses stay
 * on the normal path. No session write or tool execution happens here.
 */
export function prepareSpeculativePreview({ sessionId, text, channel = "web", confidence } = {}) {
  const refuse = (reason) => ({ eligible: false, reason });
  const clean = String(text ?? "").trim();
  const id = String(sessionId ?? "").trim();
  const score = Number(confidence);
  if (!Number.isFinite(score) || score < 0.88 || score > 1) return refuse("confidence-too-low");
  if (!id || id.length > 200 || !clean || clean.length > 2000 || /[\r\n]/.test(clean) || clean.startsWith("/")) {
    return refuse("not-a-plain-spoken-question");
  }
  try {
    const session = loadSession(id);
    // These states can change the prompt or route the turn before the model.
    if (session.numericConfirmation || session.numericCorrection) return refuse("numeric-correction-pending");
    if (pendingClarifications.has(id) || pendingApprovalsFor(id).length) return refuse("approval-or-clarification-pending");
    if (codingSession(id) || isWorkspaceScoped() || isArmed()) return refuse("restricted-turn");
    const activeHarness = resolveHarnessPipeline(undefined, config.harnessEvents, {
      paths: config.configScanPaths,
      tools: config.configScanTools,
    });
    if (activeHarness) return refuse("harness-active");

    // A provisional partial must never create a new cloud request or use a
    if (brain.cloudSelected) return refuse("cloud-turn");
    const talk = classifyTalk(clean, []);
    // Only talk/social turns already use tools: [] in the normal agent. An
    if (talk.kind === "act") return refuse("action-turn");
    const social = talk.kind === "social";
    const talkOnly = true;
    if (!social && config.fastPath && matchFastIntent(clean)) return refuse("deterministic-fast-path");
    if (matchMacroPhrase(clean)) return refuse("macro-turn");

    const history = buildPromptHistory(session, { talkOnly });
    const { messages } = buildTurnMessages({
      sessionId: id,
      text: clean,
      attachments: [],
      channel,
      talk,
      social,
      talkOnly,
      history,
      clarificationContext: null,
      provenance: null,
      pinnedSkillMessage: null,
      workflowRun: null,
      unattended: false,
      skillIndex: "",
      workspaceRoots: activeWorkspaceRoots(),
      codingWorktree: false,
    });
    return {
      eligible: true,
      preview: {
        sessionId: id,
        text: clean,
        channel,
        social,
        talkOnly,
        messages,
        messagesJson: adoptionMessagesJson(messages),
        selection: { ...brain.active },
      },
    };
  } catch {
    // Preview is an optimization, never a reason to fail a normal turn.
    return refuse("preview-unavailable");
  }
}

/**
 * Run the provisional model call without exposing its deltas or result to the
 * client. The caller receives an opaque internal preview; the HTTP layer stores
 * it and returns only an id. A no-op delta callback keeps provider streaming
 * and response cleaning identical to the final talk-only call without showing
 * a guess to the user.
 */
export async function previewPreparedSpeculativeTurn(prepared, { signal } = {}) {
  if (!prepared?.eligible) return prepared || { eligible: false, reason: "preview-unavailable" };
  const { preview } = prepared;
  try {
    const result = await brain.chat(preview.messages, {
      selection: preview.selection,
      // Never let a discarded partial trigger a fallback request, especially a
      allowFallback: false,
      tools: [],
      maxTokens: 256,
      think: false,
      onDelta: () => {},
      ...(signal ? { signal } : {}),
    });
    if (!isAdoptableTextResult(result)) return { eligible: false, reason: "preview-not-text-only" };
    return {
      eligible: true,
      preview: { ...preview, result },
    };
  } catch (error) {
    return { eligible: false, reason: "preview-provider-failed", error: String(error?.message || error).slice(0, 300) };
  }
}

export async function previewSpeculativeTurn(options = {}) {
  return previewPreparedSpeculativeTurn(prepareSpeculativePreview(options));
}

/* ──────────────────────────── one-shot helper ──────────────────────────── */

export async function ask(text, { channel = "cli" } = {}) {
  const sessionId = `oneshot-${channel}`;
  const { text: answer } = await runAgent({ sessionId, text, channel });
  return answer;
}


/** A coding session narrows file tools for the entire turn, without global mutation. */
export async function runAgent(options = {}) {
  const original = options.speculative;
  let outcomeSettled = false;
  const speculative = original ? {
    ...original,
    onOutcome: (adopted) => {
      if (outcomeSettled) return;
      outcomeSettled = true;
      original.onOutcome?.(adopted);
    },
  } : null;
  const turnOptions = speculative ? { ...options, speculative } : options;
  try {
    const binding = codingSession(turnOptions.sessionId);
    // Releasing a broken/moved root must remain possible without resolving it.
    if (!binding || (!turnOptions.attachments?.length && /^\/coding\s+off$/i.test(String(turnOptions.text || "").trim()))) {
      return await runAgentTurn(turnOptions);
    }
    try {
      return await withWorkspaceRoots([binding.path], () => runAgentTurn(turnOptions));
    } catch (error) {
      if (!(error instanceof SafePathError)) throw error;
      return { text: `Coding worktree unavailable: ${error.message} Release it with /coding off after manual inspection.`, sessionId: turnOptions.sessionId, trace: [], guard: [], sources: [], ms: 0, firstTextMs: null, outcome: "completed", error: null };
    }
  } finally {
    // Early returns and thrown errors settle a preview exactly once too. If the
    if (!outcomeSettled) speculative?.onOutcome?.(false);
  }
}
