/**
 * tool-router.js — progressive, intent- and referent-aware tool schema routing
 * for constrained local context windows (e.g. 8,192 tokens on qwen4:8b).
 *
 * Instead of attaching all 41–51+ tool schemas (~4,500–5,100 tokens) to every
 * single message, route only:
 *   1. The compact everyday core tools (ordinary turns < 800 tokens target),
 *   2. Domain tool groups touched by the current prompt, active session referents,
 *      prior tool calls in the same turn, or uploaded attachments,
 *   3. Owner-installed extensions (`mcp__*`, custom tools, `run_macro`).
 *
 * All parameter names, types, enums, and required fields stay completely intact.
 */
import { FLAGSHIP_TOOL_GROUPS, FLAGSHIP_TOOL_NAMES } from "./flagship-tools.js";
import { toolFamily } from "./agent/referents.js";
import { sortToolsForStablePrefix, toolSchemaName } from "./prompt-cache.js";

/** Core everyday tools kept on compact ordinary turns (tasks, reminders, memory, calc, time). */
export const CORE_TOOL_NAMES = new Set([
  "time_now",
  "calculator",
  "add_task",
  "list_tasks",
  "update_task",
  "cancel_task",
  "complete_task",
  "remind",
  "list_reminders",
  "cancel_reminder",
  "remember",
  "recall",
  "forget",
]);

/** Secondary task/reminder lifecycle tools attached only when a turn touches tasks/reminders or uses them. */
const TASK_LIFECYCLE_EXTRAS = new Set(["reopen_task", "reschedule_reminder"]);
const WORKFLOW_INSPECT_EXTRAS = new Set(["workflow_inspect"]);
const WORKFLOW_CONTROL_EXTRAS = new Set(["workflow_control"]);

export const TOOL_GROUPS = Object.freeze({
  core: Object.freeze([...CORE_TOOL_NAMES]),
  docs: Object.freeze([...FLAGSHIP_TOOL_GROUPS.docs, "search_documents"]),
  organize: Object.freeze([...FLAGSHIP_TOOL_GROUPS.organize]),
  workflow: Object.freeze([...FLAGSHIP_TOOL_GROUPS.workflow, "schedule"]),
  files: Object.freeze([
    "read_file", "write_file", "list_dir", "grep", "scan_project",
    "move_path", "rename_path", "trash_path", "undo_last", "list_recent_changes",
  ]),
  shell: Object.freeze(["shell"]),
  web: Object.freeze(["search_web", "open_url"]),
  history: Object.freeze(["search_history"]),
  desktop: Object.freeze([
    "list_windows", "focus_window", "minimise_window", "close_window",
    "type_text", "find_on_screen", "click_on_screen", "launch_app",
    "screenshot", "system_control",
  ]),
  clipboard: Object.freeze(["read_clipboard", "write_clipboard"]),
  tracker: Object.freeze(["tracker_list_tickets", "tracker_read_ticket", "tracker_draft_ticket"]),
});

const KNOWN_GROUPED_TOOLS = new Set([
  ...Object.values(TOOL_GROUPS).flat(),
  ...TASK_LIFECYCLE_EXTRAS,
  ...WORKFLOW_INSPECT_EXTRAS,
  ...WORKFLOW_CONTROL_EXTRAS,
]);

const REFERENT_FAMILY_TO_GROUPS = Object.freeze({
  document: ["docs"],
  search: ["docs"],
  organize: ["organize"],
  workflow: ["workflow"],
  schedule: ["workflow"],
  file: ["files"],
  shell: ["shell"],
  url: ["web"],
  window: ["desktop"],
  screen: ["desktop"],
  app: ["desktop"],
  system: ["desktop"],
  clipboard: ["clipboard"],
  ticket: ["tracker"],
});

/** Minimal everyday tool subset used when a message is pure conversation (no action verbs or referents). */
const MINIMAL_CORE_TOOLS = new Set([
  "time_now",
  "calculator",
  "add_task",
  "list_tasks",
  "remind",
  "list_reminders",
  "remember",
  "recall",
]);

function addGroup(set, groupName) {
  const members = TOOL_GROUPS[groupName];
  if (!members) return;
  for (const name of members) set.add(name);
}

/**
 * Fail-closed allowlist of positively proven read-only & preview-only tools.
 * Anything NOT in this set — including dynamically registered tools, MCP tools,
 * and every tool marked `dangerous: true` — is stripped automatically whenever
 * a turn is classified as read-only, how-to, negated, preview-only, or cancelled.
 */
export const READ_ONLY_TOOL_NAMES = Object.freeze(new Set([
  "time_now",
  "calculator",
  "list_tasks",
  "list_reminders",
  "recall",
  "search_history",
  "docs_search",
  "docs_compare",
  "docs_ask",
  "search_documents",
  "organize_list_folders",
  "organize_plan",
  "workflow_list",
  "workflow_inspect",
  "read_file",
  "list_dir",
  "grep",
  "scan_project",
  "list_recent_changes",
  "search_web",
  "open_url",
  "list_windows",
  "find_on_screen",
  "tracker_list_tickets",
  "tracker_read_ticket",
]));

/**
 * General structural intent classifier separating:
 *   - CANCELLATION_CURRENT (abort current generation/request, NOT a stored object)
 *   - EXPLAIN_OR_HOWTO     (information/explanation without executing)
 *   - NEGATED_ACTION       (explicit refusal to mutate/execute/cancel)
 *   - PREVIEW_ONLY         (plan/preview/diff before approval)
 *   - READ_ONLY_LIST       (pure listing/inspection requests)
 *   - ACTION               (normal execution / conditional-approval turns)
 */
export function classifyTurnIntent(rawText) {
  const t = String(rawText || "").toLowerCase().trim();
  if (!t) return "ACTION";

  // 1. Current-generation / current-request cancellation (never matches "cancel my 5 PM reminder" or "stop the running workflow").
  const isCurrentCancel =
    /^(?:(?:actually|please|ok|okay|hey)[,\s]+)*(?:never\s*mind|stop(?:\s+what\s+you(?:'re|\s+are)\s+doing|\s+now|\s+generating|\s+right\s+now)?|abort|drop\s+it|forget\s+(?:that|this|the|my)?\s*(?:request|message|instruction)|cancel\s+(?:that|this|the)\s*(?:request|message|instruction|current\s+operation|current\s+turn|generation))[.!\s]*$/.test(t);
  if (isCurrentCancel) return "CANCELLATION_CURRENT";

  // 2. Explicit conditional-approval execution request stays actionable (normal approval gate still enforces confirmation).
  const isApprovedAction =
    /\b(?:move|delete|trash|rename|write|run|execute|apply|organize|organise)\b/.test(t)
    && /\bafter\s+i\s+approve\b/.test(t)
    && !/\b(?:don'?t|do\s+not|without|before\s+doing)\b/.test(t);
  if (isApprovedAction) return "ACTION";

  // 3. Explicit negation / non-mutation guards anywhere in the clause.
  const hasNegatedVerb =
    /\b(?:don'?t|do\s+not|must\s+not|never|shouldn'?t|no)\s+(?:(?:actually|really|just|silently|automatically|ever|yet|please)\s+)*(?:delete|remove|move|rename|trash|write|change|modify|edit|touch|execute|run|save|cancel|stop|pause|update|complete|reopen|apply|alter)\b/.test(t)
    || /\bdon'?t\s+want\s+(?:you\s+)?to\s+(?:delete|remove|move|rename|trash|write|change|modify|edit|touch|execute|run|save|cancel|alter)\b/.test(t)
    || /\bleave\s+(?:everything|all(?:\s+files|\s+documents)?|it|them|this|that)\s+(?:alone|untouched|as\s+is|unchanged)\b/.test(t)
    || /\bwithout\s+(?:running|executing|modifying|changing|deleting|moving|touching|applying|saving)\b/.test(t)
    || /\bdo\s+not\s+execute\b/.test(t)
    || /\bwas\s+(?:only|just)\s+asking\b/.test(t);
  if (hasNegatedVerb) return "NEGATED_ACTION";

  // 4. Plan / preview-only before any mutation.
  const isPreviewOnly =
    /\b(?:just|only)\s+preview\b/.test(t)
    || /\bbefore\s+(?:doing|making|running|changing|moving|deleting)\s+anything\b/.test(t)
    || /\bshow\s+me\s+what\s+would\s+(?:happen|change|be\s+(?:deleted|moved|modified|renamed|changed))\b/.test(t)
    || /\bexplain\s+(?:the\s+)?(?:plan|changes?)\s+and\s+(?:then\s+)?ask\s+for\s+approval\b/.test(t);
  if (isPreviewOnly) return "PREVIEW_ONLY";

  // 5. Pure how-to / explanation / retrospective questions (polite prefixes allowed).
  const isExplainOrHowTo =
    /^(?:(?:please|hey|can\s+you|could\s+you|would\s+you|just)[,\s]+)*(?:tell\s+me\s+)?(?:how\s+(?:to\b|(?:do|would|can|should|could)\s+i\b)|explain\b|what\s+(?:happened|did\s+you\s+change|does\s+(?:this|that|the)\s+(?:command|tool|script|button)\s+do))\b/.test(t);
  if (isExplainOrHowTo) return "EXPLAIN_OR_HOWTO";

  // 6. Explicit read-only listing requests.
  const isReadOnlyList =
    /^\s*(?:please\s+)?(?:only\s+)?(?:show|list|view|display)\s+(?:me\s+)?(?:the\s+|my\s+)?(?:files?|folders?|directories|documents?|tasks?|reminders?|workflows?)\b/.test(t)
    && !/\b(?:and|then)\s+(?:delete|remove|move|rename|trash|write|update|cancel|complete|run|execute|organize|organise)\b/.test(t);
  if (isReadOnlyList) return "READ_ONLY_LIST";

  return "ACTION";
}

function metaFor(toolMeta, name) {
  if (!toolMeta) return null;
  if (typeof toolMeta.get === "function") return toolMeta.get(name) || null;
  return toolMeta[name] || null;
}

/** Rough schema cost in tokens, using the same chars/token yardstick as budget.js. */
export function estimateToolSchemaTokens(schema) {
  return Math.ceil(JSON.stringify(schema || {}).length / 3.6) + 4;
}

/**
 * Rank the tools `selectToolsForTurn` already decided are reachable.
 *
 * Selection (which groups may be offered at all) stays fail-closed and
 * deterministic in `selectToolsForTurn`. Ranking only answers a narrower
 * question: when the token budget cannot carry every reachable schema, which
 * ones are dropped first? Already-executed tools are pinned to the top so a
 * multi-round turn never loses a tool it is mid-flight with; then the groups
 * this turn actually touched, then the always-useful core, then extensions.
 * Ties break alphabetically so the ranking itself is reproducible.
 */
export function rankToolNamesForTurn({
  text = "",
  route = null,
  names = null,
  groups = null,
  executedTools = [],
  toolMeta = null,
} = {}) {
  const selected = new Set(names || route?.names || []);
  const selectedGroups = new Set(groups || route?.groups || []);
  const executed = new Set(executedTools);
  const lowerText = String(text || "").toLowerCase();
  const ranked = [];

  for (const name of selected) {
    let score = 0;
    const reasons = [];
    if (executed.has(name)) { score += 1000; reasons.push("executed-this-turn"); }
    for (const group of selectedGroups) {
      if (TOOL_GROUPS[group]?.includes(name)) {
        score += group === "core" ? 25 : 45;
        reasons.push(`group:${group}`);
      }
    }
    if (FLAGSHIP_TOOL_NAMES.has(name)) {
      if (FLAGSHIP_TOOL_GROUPS.docs.includes(name) && selectedGroups.has("docs")) { score += 40; reasons.push("group:docs"); }
      if (FLAGSHIP_TOOL_GROUPS.organize.includes(name) && selectedGroups.has("organize")) { score += 40; reasons.push("group:organize"); }
      if (FLAGSHIP_TOOL_GROUPS.workflow.includes(name) && selectedGroups.has("workflow")) { score += 40; reasons.push("group:workflow"); }
    }
    if (CORE_TOOL_NAMES.has(name)) { score += 60; reasons.push("core"); }
    if (!KNOWN_GROUPED_TOOLS.has(name) && !FLAGSHIP_TOOL_NAMES.has(name)) { score += 35; reasons.push("extension"); }
    if (READ_ONLY_TOOL_NAMES.has(name)) { score += 12; reasons.push("read-only"); }
    const meta = metaFor(toolMeta, name);
    if (meta?.dangerous) { score -= 15; reasons.push("dangerous"); } else { score += 5; }
    let lexical = 0;
    for (const token of String(name).split("_")) {
      if (token.length >= 3 && lowerText.includes(token)) lexical += 3;
    }
    if (lexical) { score += Math.min(15, lexical); reasons.push("name-in-text"); }
    ranked.push({ name, score, reasons });
  }

  return ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

/**
 * Apply the dynamic top-K budget to rendered tool schemas.
 *
 * `rankedNames` decides what survives; the survivors are then emitted in
 * canonical name order (`sortToolsForStablePrefix`) so a local KV cache sees
 * a byte-identical prefix for a given selected set. `mustKeepNames` (tools
 * already executed in this turn) are kept even when they alone bust the
 * budget — dropping them mid-turn would strand the loop — and the overflow is
 * reported instead of hidden.
 */
export function pruneToolSchemas(schemas = [], {
  maxTokens = 1450,
  maxTools = null,
  mustKeepNames = new Set(),
  rankedNames = null,
} = {}) {
  const list = Array.isArray(schemas) ? [...schemas] : [];
  const rankIndex = new Map();
  if (Array.isArray(rankedNames)) rankedNames.forEach((name, i) => rankIndex.set(name, i));
  const keep = new Set(mustKeepNames || []);
  const capTokens = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0 ? Number(maxTokens) : 1450;
  const capTools = Number.isFinite(Number(maxTools)) && Number(maxTools) > 0 ? Math.floor(Number(maxTools)) : null;

  const scored = list.map((schema) => ({
    schema,
    name: toolSchemaName(schema),
    tokens: estimateToolSchemaTokens(schema),
    priority: rankIndex.has(toolSchemaName(schema)) ? rankIndex.get(toolSchemaName(schema)) : Number.MAX_SAFE_INTEGER,
  }));
  scored.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

  const kept = [];
  const dropped = [];
  let tokens = 0;
  for (const item of scored) {
    const mandatory = keep.has(item.name);
    const fitsTokens = tokens + item.tokens <= capTokens;
    const fitsCount = capTools === null || kept.length < capTools;
    if (mandatory || (fitsTokens && fitsCount)) {
      kept.push(item);
      tokens += item.tokens;
    } else {
      dropped.push(item.name);
    }
  }

  const ordered = sortToolsForStablePrefix(kept.map((item) => item.schema));
  return {
    schemas: ordered,
    keptNames: ordered.map((schema) => toolSchemaName(schema)).filter(Boolean),
    droppedNames: dropped.sort(),
    tokens,
    maxTokens: capTokens,
    maxTools: capTools,
    overflow: tokens > capTokens || (capTools !== null && kept.length > capTools),
  };
}

/**
 * Determine which tool groups match a user request + active session referents.
 * Returns `{ names, groups, rankedNames, rankedTools, compactDescriptions, intentHint, readOnlyEnforced }`.
 */
export function selectToolsForTurn({
  text = "",
  referents = null,
  hasAttachments = false,
  executedTools = [],
  allRegisteredNames = null,
  toolMeta = null,
} = {}) {
  const t = String(text || "").toLowerCase();
  const groups = new Set();
  const names = new Set();

  const refTargets = referents?.targets && typeof referents.targets === "object" ? referents.targets : {};
  const hasDocRef = Boolean(refTargets.document || refTargets.search);
  const hasOrgRef = Boolean(refTargets.organize);
  const hasWfRef = Boolean(refTargets.workflow || refTargets.schedule);
  const hasFileRef = Boolean(refTargets.file);
  const hasTaskRef = Boolean(refTargets.task || refTargets.reminder);

  // 1. Active session referents keep their tool families reachable even when the
  //    follow-up omits literal keywords ("compare them", "undo that", "use the same folder").
  for (const family of Object.keys(refTargets)) {
    const mapped = REFERENT_FAMILY_TO_GROUPS[family];
    if (mapped) mapped.forEach((g) => groups.add(g));
  }

  // 2. Keep any tool group already used earlier in this same turn (round > 0).
  for (const toolName of executedTools) {
    names.add(toolName);
    const fam = toolFamily(toolName);
    const mapped = REFERENT_FAMILY_TO_GROUPS[fam];
    if (mapped) mapped.forEach((g) => groups.add(g));
    if (FLAGSHIP_TOOL_NAMES.has(toolName)) {
      if (FLAGSHIP_TOOL_GROUPS.docs.includes(toolName)) groups.add("docs");
      if (FLAGSHIP_TOOL_GROUPS.organize.includes(toolName)) groups.add("organize");
      if (FLAGSHIP_TOOL_GROUPS.workflow.includes(toolName)) groups.add("workflow");
    }
  }

  // 3. Domain intent detection (broad enough for natural paraphrases & short follow-ups).
  const wantsDocs = hasAttachments
    ? /\b(approved folder|document library|compare|versions?|other documents?|my documents?|previous version|search|which one|costs? more|cheaper|difference)\b/.test(t)
    : /\b(doc|docs|document|documents|proposal|proposals|report|reports|invoice|invoices|gst|pdf|pdfs|compare|comparison|diff|version|versions|previous version|other document|budget|lakh|crore|financial year|fiscal year|summary|summarize|summarise|cite|citation|source|sources|clause|contract|policy|notes|which one|costs? more|cheaper|higher|lower|more expensive|difference between)\b/.test(t);

  const wantsOrg = /\b(organize|organise|downloads|desktop|tidy|sort|group|batch|plan|preview|undo|revert|rollback|bring\s+back|put\s+back|just\s+moved|restore\s+(?:those|them|files?)|put\s+(?:those|them|these)\s+(?:somewhere|away|together|into)|leave\s+(?:those|these|the)\s+files?\s+alone|pdfs?|untouched|exclude|duplicates?|cleanup|clean up)\b/.test(t);

  const wantsWf = /\b(workflow|workflows|routine|routines|every\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|day|week|month|weekday|weekend|morning|evening)|weekly|monthly|daily\s+at|schedule|scheduled|automate|automation|automatically|on\s+its\s+own|happen\s+(?:automatically|every)|recur|recurring|save\s+(?:it|that|this|the\s+report|the\s+summary)|do\s+(?:this|that)\s+every|do\s+the\s+same\s+(?:thing|task|report)|repeat\s+(?:this|that)|pause|resume|last\s+(?:run|execution|successful)|why\s+did\s+it\s+fail|move\s+it\s+to|when\s+(?:will|does)\s+it\s+run|next\s+run|run\s+next)\b/.test(t);

  const wantsFiles = /\b(file|files|dir|directory|folders?|read\s+(?:file|the|this|my)|write\s+(?:file|to)|edit\s+(?:file|the|this)|save\s+(?:file|to|as)|open\s+(?:file|folder|dir|path)|rename|move\s+(?:file|path|the)|trash|delete\s+(?:file|path|the)|grep|search code|project|repo|recent changes|revert\s+(?:file|edit)|path|src\/|test\/|package\.json|\.js|\.ts|\.md|\.json|\.txt)\b/.test(t);

  const wantsShell = /\b(shell|command|terminal|bash|powershell|cmd|run\s+npm|run\s+git|run\s+node|pytest|npm\s+|git\s+|curl\s+|python\s+|script|build|compile|execute\s+command)\b/.test(t);

  const wantsWeb = /\b(web|online|internet|google|browse|url|https?:\/\/|website|open\s+site|look\s+up|latest\s+news)\b/.test(t);

  const wantsHistory = /\b(history|earlier|last\s+time|previous\s+chat|did\s+we\s+talk|remember\s+when|what\s+did\s+i\s+say|yesterday['’]?s?\s+chat)\b/.test(t);

  const wantsDesktop = /\b(window|windows|focus|minimi[sz]e|close\s+app|click|screen|type\s+text|launch|open\s+app|screenshot|volume|brightness|mute|battery|dark\s+mode|lock\s+screen|bluetooth|wifi|wi-fi)\b/.test(t);

  const wantsClipboard = /\b(clipboard|copied|paste|copy\s+this)\b/.test(t);

  const wantsTracker = /\b(ticket|tickets|jira|linear|issue|issues|sprint|bug|backlog)\b/.test(t);

  const wantsTaskOrRemind = /\b(task|tasks|todo|to-do|remind|reminder|reminders|change\s+it|make\s+(?:that|it)|undo\s+that|cancel|update|re-?open|reschedule|postpone|move|finish|complete|done|tomorrow|friday|monday|tuesday|wednesday|thursday|saturday|sunday|evening|morning|afternoon|tonight|pm|am)\b/.test(t);

  const wantsMemory = /\b(remember|recall|my\s+preference|my\s+name|my\s+timezone|save\s+this\s+fact)\b/.test(t)
    || (/\bforget\b/.test(t) && !/\bforget\s+(?:that|this|the|my)?\s*(?:request|message|instruction|last\s+request)\b/.test(t));

  // Pure standalone current-request cancellations never attach tools (including dynamic extensions).
  const intentHint = classifyTurnIntent(t);
  if (intentHint === "CANCELLATION_CURRENT" && executedTools.length === 0) {
    return {
      names: new Set(),
      groups: new Set(),
      rankedNames: [],
      rankedTools: [],
      compactDescriptions: true,
      intentHint,
      readOnlyEnforced: true,
    };
  }

  const wantsCalcOrTime = /\b(time|clock|date|day\s+is\s+it|timezone|calculate|math|percent|gst|plus|minus|times|divided|total|sum|[\d]+\s*[+\-*/%]\s*[\d]+)\b/.test(t);

  if (wantsDocs) groups.add("docs");
  if (wantsOrg) groups.add("organize");
  if (wantsWf) groups.add("workflow");
  if (wantsFiles) groups.add("files");
  if (wantsShell) groups.add("shell");
  if (wantsWeb) groups.add("web");
  if (wantsHistory) groups.add("history");
  if (wantsDesktop) groups.add("desktop");
  if (wantsClipboard) groups.add("clipboard");
  if (wantsTracker) groups.add("tracker");

  // Short deictic follow-ups ("save it", "cancel that", "undo that", "compare them", "exclude pdfs")
  if (/\b(compare\s+(?:them|those|both|the\s+two))\b/.test(t)) groups.add("docs");
  if (/\b(save\s+(?:it|that|this))\b/.test(t)) {
    groups.add("workflow");
    if (hasDocRef) groups.add("docs");
    if (hasFileRef) groups.add("files");
  }
  if (/\b(undo\s+(?:it|that|this)|revert\s+(?:it|that|this))\b/.test(t)) {
    if (hasOrgRef) groups.add("organize");
    if (hasFileRef || !hasOrgRef) groups.add("files");
    if (!hasOrgRef) groups.add("organize");
  }
  if (/\b(cancel\s+(?:that|it|this)(?:\s+(?:task|routine|workflow|reminder))?)\b/.test(t)) {
    groups.add("core");
    if (hasWfRef || /\b(routine|workflow)\b/.test(t)) groups.add("workflow");
  }
  if (/\b(same\s+folder)\b/.test(t)) {
    if (hasWfRef) groups.add("workflow");
    if (hasOrgRef) groups.add("organize");
    if (!hasWfRef && !hasOrgRef) groups.add("files");
  }

  // Decide whether full core or minimal core is appropriate.
  const hasDomainGroups = groups.size > 0;
  const isSimpleTaskRead = /\b(list|show|what|any)\b/.test(t) && /\b(tasks?|todos?|reminders?)\b/.test(t) && !/\b(update|cancel|delete|complete|finish|change|move|reschedule)\b/.test(t);
  const needsFullCore = !isSimpleTaskRead && (wantsTaskOrRemind || wantsMemory || wantsCalcOrTime || hasTaskRef || hasDomainGroups);
  const wantsTaskLifecycle = /\b(task|tasks|todo|to-do|remind|reminder|reminders|re-?open|reschedule|postpone|make\s+(?:that|it)|change\s+it|undo\s+that)\b/.test(t);
  if (needsFullCore) {
    groups.add("core");
    addGroup(names, "core");
    if (wantsTaskLifecycle || hasTaskRef || executedTools.some((n) => TASK_LIFECYCLE_EXTRAS.has(n))) {
      for (const extra of TASK_LIFECYCLE_EXTRAS) names.add(extra);
    }
  } else {
    // Ordinary small-talk / quick read-only Q&A: keep compact minimal everyday tools (< 800 tokens).
    for (const n of MINIMAL_CORE_TOOLS) names.add(n);
  }

  for (const g of groups) {
    if (g !== "core") addGroup(names, g);
  }

  // Also ensure workflow creation stays available when the user asks to repeat a doc/org action.
  if ((hasDocRef || hasOrgRef) && /\b(every|weekly|monthly|routine|automate|schedule)\b/.test(t)) {
    addGroup(names, "workflow");
  }
  const wantsWfInspect = /\b(last\s+(?:run|execution|successful)|why\s+did\s+it\s+fail|failed\s+run|when\s+(?:will|does)\s+it\s+run|next\s+run|run\s+next)\b/.test(t);
  if (wantsWfInspect || executedTools.includes("workflow_inspect")) {
    for (const extra of WORKFLOW_INSPECT_EXTRAS) names.add(extra);
  }
  const wantsWfControl = /\b(pause|resume|reschedule|move\s+it\s+to|delete\s+(?:that|the)\s+(?:workflow|routine))\b/.test(t);
  if (wantsWfControl || executedTools.includes("workflow_control")) {
    for (const extra of WORKFLOW_CONTROL_EXTRAS) names.add(extra);
  }

  // Always preserve owner-installed extensions (custom tools, MCP tools, run_macro).
  if (allRegisteredNames) {
    for (const regName of allRegisteredNames) {
      if (!KNOWN_GROUPED_TOOLS.has(regName) && !FLAGSHIP_TOOL_NAMES.has(regName)) {
        names.add(regName);
      }
    }
  }

  // Fail-closed read-only enforcement for non-action intents: keep ONLY tools
  // positively listed in READ_ONLY_TOOL_NAMES and NOT flagged dangerous in toolMeta.
  // Dynamically registered tools and MCP extensions are stripped automatically unless
  // already executed earlier in this same turn.
  const readOnlyEnforced = intentHint !== "ACTION";
  if (readOnlyEnforced) {
    if (intentHint === "PREVIEW_ONLY" && (hasOrgRef || /\b(organize|organise|folder|files?|downloads|desktop|changes?|plan|preview|deleted|moved)\b/.test(t))) {
      names.add("organize_plan");
      names.add("organize_list_folders");
    }
    for (const toolName of [...names]) {
      if (executedTools.includes(toolName)) continue;
      const meta = toolMeta && (typeof toolMeta.get === "function" ? toolMeta.get(toolName) : toolMeta[toolName]);
      const isDangerous = Boolean(meta?.dangerous);
      if (isDangerous || !READ_ONLY_TOOL_NAMES.has(toolName)) {
        names.delete(toolName);
      }
    }
  }

  const rankedTools = rankToolNamesForTurn({ text: t, names, groups, executedTools, toolMeta });
  return {
    names,
    groups,
    rankedNames: rankedTools.map((entry) => entry.name),
    rankedTools,
    compactDescriptions: true,
    intentHint,
    readOnlyEnforced,
  };
}
