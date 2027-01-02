/**
 * src/workflows.js — Quasnooze Phase 5C: Teachable, Verified Personal Workflows.
 *
 * Connects existing Quasnooze capabilities — Private Document Intelligence (5A),
 * Reversible Intelligent File Organization (5B), Tasks, Reminders, Memory, and
 * human-controlled scheduling (src/schedules.js) — into ONE durable, versioned,
 * parameterized, independently verified workflow studio.
 *
 * Core guarantees:
 *   - Never executes arbitrary code or widens permissions.
 *   - Never stores secrets directly inside workflow definitions.
 *   - Never skips approval gates on consequential steps (e.g. file moves, task writes).
 *   - Never marks a run VERIFIED unless every required step is independently verified.
 *   - Never automatically replays uncertain side effects after restart/interruption.
 *   - Imported workflows remain disabled until reviewed.
 */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, fstatSync, mkdirSync, openSync, readSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isProtectedPath, isSensitiveEnvFile, isWithin } from "./path-containment.js";
import { buildRecoveryPlan, formatRecoverySummary } from "./agent/recovery-plan.js";
import { DAYS, parseCadence } from "./schedules.js";
import { parseWhen, detectDstGap, formatClock } from "./timeparse.js";
import {
  zonedWallParts,
  zonedWallToUtcMs,
  zonedOffsetLabel,
  isNearDstTransition,
  resolveCalendarDateRange,
} from "./timezone.js";

export const WORKFLOW_STATES = Object.freeze([
  "DRAFT",
  "AWAITING_APPROVAL",
  "READY",
  "RUNNING",
  "PAUSED",
  "CANCELLED",
  "PARTIALLY_COMPLETED",
  "FAILED",
  "RECOVERY_REQUIRED",
  "COMPLETED_UNVERIFIED",
  "VERIFIED",
]);

export const PARAM_TYPES = Object.freeze([
  "folder", "file", "date", "time", "text", "number",
  "project", "application", "search_query", "output_format",
]);

export const ACTION_CATALOG = Object.freeze([
  { id: "tasks.list", label: "Read pending tasks", permission: "tasks.read", consequential: false, description: "Loads open tasks from your local task store." },
  { id: "tasks.add", label: "Create task", permission: "tasks.write", consequential: true, description: "Adds a new task (deduplicated against existing open titles)." },
  { id: "reminders.list", label: "Read upcoming reminders", permission: "reminders.read", consequential: false, description: "Loads pending reminders from your local store." },
  { id: "memory.list", label: "Read saved memory", permission: "memory.read", consequential: false, description: "Reads owner-scoped memory facts." },
  { id: "docs.search", label: "Search approved documents", permission: "docs.read", consequential: false, description: "Runs freshness-checked hybrid search in Document Intelligence." },
  { id: "docs.compare", label: "Compare two documents", permission: "docs.read", consequential: false, description: "Computes line-level diff between two approved documents." },
  { id: "organize.plan", label: "Preview file organization", permission: "files.read", consequential: false, description: "Scans an approved folder and builds an organization preview plan." },
  { id: "organize.execute", label: "Apply approved organization plan", permission: "files.organize", consequential: true, description: "Requires explicit approval gate; moves files with SHA-256 verification and undo." },
  { id: "summary.build", label: "Build grounded local summary", permission: "local.compute", consequential: false, description: "Assembles a structured summary citing verified previous-step outputs." },
  { id: "report.save", label: "Save report to approved folder", permission: "files.write", consequential: true, description: "Writes a summary report inside an explicitly approved folder (no overwrites)." },
  { id: "approval.gate", label: "Manual approval checkpoint", permission: "owner.approval", consequential: false, description: "Pauses the workflow until the owner explicitly approves continuing." },
]);

const ACTION_MAP = new Map(ACTION_CATALOG.map((a) => [a.id, a]));
const SECRET_PATTERN = /\b(sk-[a-zA-Z0-9]{16,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[a-zA-Z0-9-]{16,})\b|(?:password|secret|api[_-]?key|token)\s*[:=]\s*["']?[A-Za-z0-9_./+-]{10,}/i;
const MAX_STEPS = 50;
const MAX_WORKFLOWS = 100;
const MAX_EXECUTIONS = 200;
const MAX_VERSIONS = 25;

export function builtInTemplates() {
  return [
    {
      templateId: "tpl-daily-briefing",
      name: "Daily Personal Briefing",
      description: "Reads pending tasks, upcoming reminders, and recent approved documents, then builds a grounded morning summary with source references.",
      trigger: { kind: "daily", label: "daily at 09:00", minuteOfDay: 540, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
      parameters: [
        { name: "query", type: "search_query", required: false, defaultValue: "project status", label: "Document focus query" },
        { name: "days", type: "number", required: false, defaultValue: 7, label: "Recent document window (days)" },
        { name: "output_format", type: "output_format", required: false, defaultValue: "markdown", label: "Summary format" },
      ],
      steps: [
        { id: "s1", action: "tasks.list", label: "Read pending tasks", args: {}, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Task store read successfully" },
        { id: "s2", action: "reminders.list", label: "Read upcoming reminders", args: {}, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Reminder store read successfully" },
        { id: "s3", action: "docs.search", label: "Find recent documents", args: { query: "{{query}}", days: "{{days}}", limit: 5 }, required: false, retries: 1, timeoutMs: 10000, expectedOutcome: "Approved document matches returned" },
        { id: "s4", action: "summary.build", label: "Prepare daily briefing", args: { title: "Daily Personal Briefing", format: "{{output_format}}" }, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Grounded summary built from verified steps" },
      ],
    },
    {
      templateId: "tpl-project-prep",
      name: "Project Workspace Preparation",
      description: "Locates project documents, lists unfinished tasks, and summarizes recent project notes for a chosen project.",
      trigger: { kind: "manual", label: "Manual" },
      parameters: [
        { name: "project", type: "project", required: true, defaultValue: "Quasnooze", label: "Project name" },
        { name: "query", type: "search_query", required: false, defaultValue: "milestone", label: "Focus keywords" },
      ],
      steps: [
        { id: "s1", action: "docs.search", label: "Locate project documents", args: { query: "{{project}} {{query}}", limit: 8 }, required: true, retries: 0, timeoutMs: 10000, expectedOutcome: "Project documents located" },
        { id: "s2", action: "tasks.list", label: "Load unfinished tasks", args: { filter: "{{project}}" }, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Open tasks retrieved" },
        { id: "s3", action: "memory.list", label: "Load saved project context", args: {}, required: false, retries: 0, timeoutMs: 5000, expectedOutcome: "Owner memory read" },
        { id: "s4", action: "summary.build", label: "Build project workspace brief", args: { title: "Project Workspace: {{project}}", format: "markdown" }, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Briefing ready" },
      ],
    },
    {
      templateId: "tpl-monthly-organize",
      name: "Monthly Document Organization",
      description: "Scans an approved folder, builds an organization preview, pauses for explicit approval, executes moves with SHA-256 verification, and preserves undo.",
      trigger: { kind: "monthly", dayOfMonth: 1, minuteOfDay: 600, label: "monthly on day 1 at 10:00" },
      parameters: [
        { name: "folderId", type: "folder", required: true, defaultValue: "", label: "Approved folder ID" },
        { name: "strategy", type: "text", required: false, defaultValue: "category", label: "Organization strategy" },
      ],
      steps: [
        { id: "s1", action: "organize.plan", label: "Generate organization preview", args: { folderId: "{{folderId}}", strategy: "{{strategy}}" }, required: true, retries: 0, timeoutMs: 15000, expectedOutcome: "Preview plan with SHA-256 planHash generated" },
        { id: "s2", action: "approval.gate", label: "Approve organization preview", args: { message: "Review proposed file moves before applying changes." }, required: true, retries: 0, timeoutMs: 0, expectedOutcome: "Explicit owner approval recorded" },
        { id: "s3", action: "organize.execute", label: "Execute approved file moves", args: { conflictMode: "skip" }, required: true, retries: 0, timeoutMs: 60000, expectedOutcome: "All moved files SHA-256 verified and journaled for undo" },
        { id: "s4", action: "summary.build", label: "Prepare completion receipt", args: { title: "Monthly Organization Receipt", format: "markdown" }, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Receipt summarized with undo info" },
      ],
    },
    {
      templateId: "tpl-doc-change-summary",
      name: "Document Change Summary",
      description: "Compares two approved document versions, highlights differences with citations, and optionally saves the report to an approved folder.",
      trigger: { kind: "manual", label: "Manual" },
      parameters: [
        { name: "leftPath", type: "file", required: true, defaultValue: "", label: "Earlier document path" },
        { name: "rightPath", type: "file", required: true, defaultValue: "", label: "Latest document path" },
        { name: "reportFolder", type: "folder", required: false, defaultValue: "", label: "Save report folder (optional)" },
      ],
      steps: [
        { id: "s1", action: "docs.compare", label: "Compare document versions", args: { leftPath: "{{leftPath}}", rightPath: "{{rightPath}}" }, required: true, retries: 0, timeoutMs: 15000, expectedOutcome: "Line-level diff computed" },
        { id: "s2", action: "summary.build", label: "Summarize document changes", args: { title: "Document Change Summary", format: "markdown" }, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Cited change summary produced" },
        { id: "s3", action: "report.save", label: "Save summary report", args: { folder: "{{reportFolder}}", fileName: "change-summary.md" }, when: "param.reportFolder", required: false, retries: 0, timeoutMs: 5000, expectedOutcome: "Report saved safely inside approved folder" },
      ],
    },
    {
      templateId: "tpl-meeting-prep",
      name: "Meeting Preparation",
      description: "Searches approved meeting notes for prior decisions, collects unfinished tasks, builds a structured briefing, and optionally adds a follow-up task after approval.",
      trigger: { kind: "manual", label: "Manual" },
      parameters: [
        { name: "query", type: "search_query", required: false, defaultValue: "meeting decisions", label: "Meeting notes query" },
        { name: "followUpTask", type: "text", required: false, defaultValue: "", label: "Optional follow-up task title" },
      ],
      steps: [
        { id: "s1", action: "docs.search", label: "Search meeting notes", args: { query: "{{query}}", limit: 6 }, required: false, retries: 0, timeoutMs: 10000, expectedOutcome: "Relevant meeting notes loaded" },
        { id: "s2", action: "tasks.list", label: "Collect unfinished action items", args: {}, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Open tasks gathered" },
        { id: "s3", action: "summary.build", label: "Build meeting prep briefing", args: { title: "Meeting Preparation Briefing", format: "markdown" }, required: true, retries: 0, timeoutMs: 5000, expectedOutcome: "Structured briefing assembled" },
        { id: "s4", action: "approval.gate", label: "Approve suggested follow-up task", args: { message: "Confirm creating follow-up task before writing." }, when: "param.followUpTask", required: false, retries: 0, timeoutMs: 0, expectedOutcome: "Owner confirmed task creation" },
        { id: "s5", action: "tasks.add", label: "Add follow-up task", args: { title: "{{followUpTask}}" }, when: "param.followUpTask", required: false, retries: 0, timeoutMs: 5000, expectedOutcome: "Task persisted (or deduplicated)" },
      ],
    },
  ];
}

function scanForSecrets(value) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value || {});
  return SECRET_PATTERN.test(serialized);
}

function interpolate(value, ctx) {
  if (typeof value === "string") {
    return value.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key) => {
      if (key.startsWith("steps.")) {
        const [, stepId, field] = key.split(".");
        const out = ctx.stepOutputs[stepId];
        return out && field && out[field] !== undefined ? String(out[field]) : "";
      }
      return ctx.params[key] !== undefined && ctx.params[key] !== null ? String(ctx.params[key]) : "";
    });
  }
  if (Array.isArray(value)) return value.map((v) => interpolate(v, ctx));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolate(v, ctx);
    return out;
  }
  return value;
}

function evalCondition(when, ctx) {
  const expr = String(when || "").trim();
  if (!expr) return true;
  if (expr.startsWith("param.")) {
    const name = expr.slice("param.".length);
    const val = ctx.params[name];
    return val !== undefined && val !== null && String(val).trim() !== "" && val !== false && val !== 0;
  }
  if (expr.startsWith("step.")) {
    const parts = expr.split(".");
    return Boolean(ctx.stepOutputs[parts[1]]?.ok);
  }
  return true;
}

export function requiredPermissionsFor(steps = []) {
  const perms = new Set();
  for (const s of steps) {
    const def = ACTION_MAP.get(s.action);
    if (def) perms.add(def.permission);
  }
  return [...perms];
}

const TZ_ALIASES = new Map([
  ["ist", "Asia/Kolkata"],
  ["utc", "UTC"],
  ["gmt", "UTC"],
  ["est", "America/New_York"],
  ["edt", "America/New_York"],
  ["cst", "America/Chicago"],
  ["cdt", "America/Chicago"],
  ["mst", "America/Denver"],
  ["mdt", "America/Denver"],
  ["pst", "America/Los_Angeles"],
  ["pdt", "America/Los_Angeles"],
  ["bst", "Europe/London"],
  ["cet", "Europe/Berlin"],
  ["jst", "Asia/Tokyo"],
  ["sgt", "Asia/Singapore"],
]);

function extractSupportedTimezone(text) {
  const iana = String(text || "").match(/\b([A-Z][a-z]+(?:\/[A-Za-z_]+){1,2})\b/);
  if (iana) {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: iana[1] });
      return iana[1];
    } catch { /* not a valid IANA zone */ }
  }
  const alias = String(text || "").match(/\b(IST|UTC|GMT|EST|EDT|CST|CDT|MST|MDT|PST|PDT|BST|CET|JST|SGT)\b/);
  if (alias) return TZ_ALIASES.get(alias[1].toLowerCase()) || null;
  return null;
}

function parseClockTime(text, defaultMinutes = 540) {
  const s = String(text || "");
  const m = s.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!m) {
    if (/\bevening\b/i.test(s)) return { minuteOfDay: 18 * 60, ambiguous: false };
    if (/\bafternoon\b/i.test(s)) return { minuteOfDay: 14 * 60, ambiguous: false };
    if (/\bmidnight\b/i.test(s)) return { minuteOfDay: 0, ambiguous: false };
    if (/\bnoon\b/i.test(s)) return { minuteOfDay: 12 * 60, ambiguous: false };
    return { minuteOfDay: defaultMinutes, ambiguous: false };
  }
  let h = Number(m[1]);
  const mins = Number(m[2] || 0);
  const mer = m[3]?.toLowerCase() || "";
  if (mins < 0 || mins > 59 || h < 0 || h > 23) return { minuteOfDay: defaultMinutes, ambiguous: true };
  if (mer === "pm") {
    if (h < 12) h += 12;
  } else if (mer === "am") {
    if (h === 12) h = 0;
  } else if (m[2] !== undefined && (m[1].length === 2 && m[1].startsWith("0") || h === 0 || h > 12)) {
    // Explicit 24-hour clock format like "09:00", "00:30", or "17:00" is unambiguous.
    return { minuteOfDay: h * 60 + mins, ambiguous: false };
  } else if (h >= 1 && h <= 12) {
    // Bare hour 1..12 without AM/PM and without leading-zero 24h format (e.g. "at 7", "at 9") is genuinely ambiguous.
    return { minuteOfDay: h * 60 + mins, ambiguous: true };
  }
  return { minuteOfDay: h * 60 + mins, ambiguous: false };
}

function fmtMinutes(minuteOfDay) {
  const hh = String(Math.floor(minuteOfDay / 60)).padStart(2, "0");
  const mm = String(minuteOfDay % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Generalized natural-language schedule parser shared by parseTrigger() and parseWorkflowRequest().
 */
export function parseNaturalSchedule(rawText) {
  const text = String(rawText || "").trim();
  const lower = text.toLowerCase();
  const timezone = extractSupportedTimezone(text);
  const tzSuffix = timezone ? ` ${timezone}` : "";
  const timeInfo = parseClockTime(text, 540);
  const withTz = (obj) => (timezone ? { ...obj, timezone } : obj);

  // 1. Monday to Friday / Mon-Fri / Weekdays
  if (/\b(weekdays?|mon(?:day)?\s*(?:to|through|-|–)\s*fri(?:day)?)\b/i.test(lower)) {
    return {
      trigger: withTz({ kind: "weekdays", weekdays: [1, 2, 3, 4, 5], minuteOfDay: timeInfo.minuteOfDay, label: `weekdays at ${fmtMinutes(timeInfo.minuteOfDay)}${tzSuffix}` }),
      ambiguousTime: timeInfo.ambiguous,
    };
  }

  // 2. Weekends / Saturday and Sunday
  if (/\b(weekends?|sat(?:urday)?\s+(?:and|&)\s+sun(?:day)?)\b/i.test(lower)) {
    return {
      trigger: withTz({ kind: "weekdays", weekdays: [0, 6], minuteOfDay: timeInfo.minuteOfDay, label: `weekends at ${fmtMinutes(timeInfo.minuteOfDay)}${tzSuffix}` }),
      ambiguousTime: timeInfo.ambiguous,
    };
  }

  // 3. Monthly / First day of every month
  const firstOfMonth = /\b(first|1st)\s+day\s+of\s+(?:every|each)\s+month\b/i.test(lower);
  const monthly = lower.match(/\b(?:monthly|every\s+month)(?:\s+on\s+(?:the\s+)?(?:day\s+)?(\d{1,2})(?:st|nd|rd|th)?)?/i);
  if (firstOfMonth || monthly) {
    const dom = firstOfMonth ? 1 : Math.max(1, Math.min(28, Number(monthly?.[1]) || 1));
    const t = parseClockTime(text, 600);
    return {
      trigger: withTz({ kind: "monthly", dayOfMonth: dom, minuteOfDay: t.minuteOfDay, label: `monthly on day ${dom} at ${fmtMinutes(t.minuteOfDay)}${tzSuffix}` }),
      ambiguousTime: t.ambiguous,
    };
  }

  // 4. Multiple or single explicit weekdays (e.g. "every monday and wednesday at 9 AM", "every Friday at 6 PM")
  const everyDayClause = lower.match(/\bevery\s+((?:(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*(?:\s*(?:,|and|&)\s*)?)+)/i);
  if (everyDayClause) {
    const dayHits = [...new Set([...everyDayClause[1].matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*/gi)].map((m) => DAYS.indexOf(m[1].slice(0, 3).toLowerCase())).filter((d) => d >= 0))];
    if (dayHits.length === 1) {
      const d = dayHits[0];
      return {
        trigger: withTz({ kind: "weekly", day: d, minuteOfDay: timeInfo.minuteOfDay, label: `weekly on ${DAYS[d]} at ${fmtMinutes(timeInfo.minuteOfDay)}${tzSuffix}` }),
        ambiguousTime: timeInfo.ambiguous,
      };
    }
    if (dayHits.length > 1) {
      dayHits.sort((a, b) => a - b);
      return {
        trigger: withTz({ kind: "weekdays", weekdays: dayHits, minuteOfDay: timeInfo.minuteOfDay, label: `weekly (${dayHits.map((d) => DAYS[d]).join(", ")}) at ${fmtMinutes(timeInfo.minuteOfDay)}${tzSuffix}` }),
        ambiguousTime: timeInfo.ambiguous,
      };
    }
  }

  // 5. Daily / Every day / Every morning
  if (/\b(every\s+morning|every\s+day|every\s+evening|daily)\b/i.test(lower)) {
    return {
      trigger: withTz({ kind: "daily", minuteOfDay: timeInfo.minuteOfDay, label: `daily at ${fmtMinutes(timeInfo.minuteOfDay)}${tzSuffix}` }),
      ambiguousTime: timeInfo.ambiguous,
    };
  }

  return { trigger: { kind: "manual", label: "Manual" }, ambiguousTime: false };
}

/**
 * Strict schedule parser for workflow rescheduling & updates.
 * Unlike parseTrigger(), this NEVER silently degrades an unrecognized or
 * unsupported phrase to `kind: "manual"`. Manual conversion requires explicit intent.
 */
export function parseScheduleStrict(rawText, { fallbackTimezone = "", now = new Date() } = {}) {
  const text = String(rawText || "").trim();
  if (!text) {
    return { ok: false, needsClarification: true, reason: "empty_schedule", message: "Specify when the workflow should run (for example, 'every Monday at 5 PM' or 'manual')." };
  }
  const lower = text.toLowerCase();

  // Explicit timezone validation: reject phrases claiming an invalid zone or containing an unknown Area/Location IANA token.
  if (/\binvalid\s+time\s*zone\b/i.test(lower)) {
    return { ok: false, needsClarification: true, reason: "invalid_timezone", message: `That timezone is not valid. Keeping the existing schedule unchanged.` };
  }
  const explicitIana = text.match(/\b([A-Z][a-z]+(?:\/[A-Za-z_]+){1,2})\b/);
  if (explicitIana) {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: explicitIana[1] });
    } catch {
      return { ok: false, needsClarification: true, reason: "invalid_timezone", message: `"${explicitIana[1]}" is not a valid IANA timezone. Keeping the existing schedule unchanged.` };
    }
  }

  // Explicit manual conversion ONLY.
  if (/^(?:manual|(?:change|switch|set|convert|make)\s+(?:this|it|the\s+schedule)?\s*(?:to\s+)?manual)\s*\.?$/i.test(text)) {
    return { ok: true, explicitManual: true, trigger: { kind: "manual", label: "Manual" } };
  }
  if (/^(?:startup|on\s+start|when\s+app\s+starts)\s*\.?$/i.test(text)) {
    return { ok: true, trigger: { kind: "startup", label: "On startup" } };
  }

  // Reject unsupported ordinal/biweekly/quarterly recurrences rather than dropping them.
  if (/\bevery\s+(?:first|second|third|fourth|last|\d+(?:st|nd|rd|th)|other)\b|\bbi-?weekly\b|\bquarterly\b/i.test(lower)) {
    return {
      ok: false,
      needsClarification: true,
      reason: "unsupported_recurrence",
      message: `I don't support "${text}" yet (only daily, weekdays, weekends, weekly on named days, monthly on day 1–28, one-time dates, or manual). Existing schedule unchanged.`,
    };
  }

  const resolvedFallbackTz = fallbackTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const nat = parseNaturalSchedule(text);
  if (nat.trigger.kind !== "manual") {
    if (nat.ambiguousTime) {
      return {
        ok: false,
        needsClarification: true,
        reason: "ambiguous_time",
        message: `Did you mean AM or PM for "${text}"? Please clarify (for example, "9 AM" or "9 PM"). Existing schedule unchanged.`,
      };
    }
    const tz = nat.trigger.timezone || resolvedFallbackTz;
    return { ok: true, trigger: { ...nat.trigger, timezone: tz, label: nat.trigger.timezone ? nat.trigger.label : `${nat.trigger.label}` } };
  }

  // Explicit single-weekday move phrases like "Move this to Monday at 5 PM."
  const moveDay = lower.match(/\b(?:move|change|reschedule|set|run)(?:\s+(?:this|it|that|the\s+schedule))?\s+(?:to|on|for)\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i);
  if (moveDay) {
    const dayIdx = DAYS.indexOf(moveDay[1].slice(0, 3).toLowerCase());
    if (dayIdx >= 0) {
      const t = parseClockTime(text, 540);
      if (t.ambiguous) {
        return {
          ok: false,
          needsClarification: true,
          reason: "ambiguous_time",
          message: `Did you mean AM or PM for "${text}"? Please clarify (for example, "5 PM" or "5 AM"). Existing schedule unchanged.`,
        };
      }
      const explicitTz = extractSupportedTimezone(text);
      const tz = explicitTz || resolvedFallbackTz;
      const tzSuffix = explicitTz ? ` ${explicitTz}` : "";
      return {
        ok: true,
        trigger: { kind: "weekly", day: dayIdx, minuteOfDay: t.minuteOfDay, timezone: tz, label: `weekly on ${DAYS[dayIdx]} at ${fmtMinutes(t.minuteOfDay)}${tzSuffix}` },
      };
    }
  }

  // Standard cadence syntax like "weekly on fri at 18:00" or "daily at 09:00".
  const cad = parseCadence(text);
  if (cad) {
    const tz = extractSupportedTimezone(text) || resolvedFallbackTz;
    if (cad.kind === "daily") return { ok: true, trigger: { kind: "daily", minuteOfDay: cad.minuteOfDay, timezone: tz, label: cad.label } };
    if (cad.kind === "weekly") return { ok: true, trigger: { kind: "weekly", day: cad.day, minuteOfDay: cad.minuteOfDay, timezone: tz, label: cad.label } };
  }

  // One-off future date/time phrases like "Run it tomorrow evening."
  const oneOff = parseWhen(text, now, { timeZone: resolvedFallbackTz });
  if (oneOff && oneOff.at instanceof Date && Number.isFinite(oneOff.at.getTime())) {
    if (oneOff.ambiguous) {
      return {
        ok: false,
        needsClarification: true,
        reason: "dst_ambiguous",
        message: `That time occurs twice in ${resolvedFallbackTz} due to daylight saving time. Please pick an explicit offset or another time. Existing schedule unchanged.`,
      };
    }
    if (oneOff.at.getTime() <= now.getTime()) {
      return {
        ok: false,
        needsClarification: true,
        reason: "past_time",
        message: `That time has already passed. Pick a future date and time. Existing schedule unchanged.`,
      };
    }
    const tz = extractSupportedTimezone(text) || resolvedFallbackTz;
    return {
      ok: true,
      trigger: { kind: "once", at: oneOff.at.toISOString(), timezone: tz, label: `once at ${formatClock(oneOff.at, tz)}` },
    };
  }
  const gap = detectDstGap(text, now, { timeZone: resolvedFallbackTz });
  if (gap) {
    return {
      ok: false,
      needsClarification: true,
      reason: "dst_gap",
      message: `${gap.wallTime} on ${gap.date} does not exist in ${gap.timeZone} because clocks spring forward. Please pick another time. Existing schedule unchanged.`,
    };
  }

  return {
    ok: false,
    needsClarification: true,
    reason: "unrecognized_schedule",
    message: `I couldn't recognize "${text}" as a schedule, so I kept the existing schedule unchanged. Try "every Monday at 5 PM", "weekdays at 9 AM", "tomorrow evening", or "change this to manual".`,
  };
}

export function parseTrigger(raw) {
  if (raw && typeof raw === "object") {
    const kind = ["manual", "daily", "weekly", "monthly", "weekdays", "once", "startup", "event"].includes(raw.kind)
      ? raw.kind
      : "manual";
    return {
      kind,
      label: String(raw.label || kind).slice(0, 80),
      minuteOfDay: Number.isFinite(Number(raw.minuteOfDay)) ? Math.max(0, Math.min(1439, Math.round(Number(raw.minuteOfDay)))) : 540,
      day: Number.isFinite(Number(raw.day)) ? Math.max(0, Math.min(6, Math.round(Number(raw.day)))) : 1,
      dayOfMonth: Number.isFinite(Number(raw.dayOfMonth)) ? Math.max(1, Math.min(28, Math.round(Number(raw.dayOfMonth)))) : 1,
      at: raw.at ? String(raw.at).slice(0, 40) : null,
      weekdays: Array.isArray(raw.weekdays) ? raw.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : null,
      timezone: String(raw.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").slice(0, 64),
    };
  }
  const text = String(raw || "").trim();
  if (!text || /^manual$/i.test(text)) return { kind: "manual", label: "Manual" };
  if (/startup|on start|when app starts/i.test(text)) return { kind: "startup", label: "On startup" };
  const nat = parseNaturalSchedule(text);
  if (nat.trigger.kind !== "manual") return nat.trigger;
  const parsed = parseCadence(text);
  if (parsed) {
    if (parsed.kind === "daily") return { kind: "daily", minuteOfDay: parsed.minuteOfDay, label: parsed.label };
    if (parsed.kind === "weekly") return { kind: "weekly", day: parsed.day, minuteOfDay: parsed.minuteOfDay, label: parsed.label };
  }
  return { kind: "manual", label: "Manual" };
}

export function buildOccurrenceReportFileName({
  baseFileName = "workflow-report.md",
  dueMs = null,
  timeZone = "",
  workflowId = "",
  includeWorkflowTag = false,
} = {}) {
  const sanitized = String(baseFileName || "workflow-report.md").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-");
  if (!Number.isFinite(dueMs)) return sanitized;
  const dot = sanitized.lastIndexOf(".");
  const stem = dot > 0 ? sanitized.slice(0, dot) : sanitized;
  const ext = dot > 0 ? sanitized.slice(dot) : ".md";
  const tz = timeZone || undefined;
  const p = zonedWallParts(dueMs, tz);
  const stamp = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}-${String(p.hour).padStart(2, "0")}${String(p.minute).padStart(2, "0")}`;
  const dstSuffix = isNearDstTransition(dueMs, tz) ? `-${zonedOffsetLabel(dueMs, tz).replace("+", "p")}` : "";
  const wfTag = includeWorkflowTag && workflowId
    ? `-${createHash("sha256").update(String(workflowId)).digest("hex").slice(0, 6)}`
    : "";
  return `${stem}-${stamp}${dstSuffix}${wfTag}${ext}`;
}

export function computeNextRun(trigger, { enabled = true, fromMs = Date.now(), skipOnce = false } = {}) {
  if (!enabled || !trigger || trigger.kind === "manual" || trigger.kind === "startup" || trigger.kind === "event") {
    return null;
  }
  if (trigger.kind === "once") {
    const t = Date.parse(trigger.at || "");
    return Number.isFinite(t) && t > fromMs ? new Date(t).toISOString() : null;
  }
  const tz = trigger.timezone || undefined;
  const base = new Date(fromMs);
  const start = zonedWallParts(base, tz);
  const mins = Number.isFinite(trigger.minuteOfDay) ? trigger.minuteOfDay : 540;
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;

  if (trigger.kind === "daily") {
    let skipped = 0;
    for (let i = 0; i < 4; i++) {
      const d = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
      const ts = zonedWallToUtcMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh, mm, tz);
      if (ts > fromMs) {
        if (skipOnce && skipped === 0) { skipped++; continue; }
        return new Date(ts).toISOString();
      }
    }
    return null;
  }
  if (trigger.kind === "weekdays") {
    const allowed = new Set(trigger.weekdays || [1, 2, 3, 4, 5]);
    let skipped = 0;
    for (let i = 0; i < 16; i++) {
      const d = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
      const dow = d.getUTCDay();
      if (!allowed.has(dow)) continue;
      const ts = zonedWallToUtcMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh, mm, tz);
      if (ts > fromMs) {
        if (skipOnce && skipped === 0) { skipped++; continue; }
        return new Date(ts).toISOString();
      }
    }
    return null;
  }
  if (trigger.kind === "weekly") {
    const targetDay = trigger.day ?? 1;
    let skipped = 0;
    for (let i = 0; i < 21; i++) {
      const d = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
      if (d.getUTCDay() !== targetDay) continue;
      const ts = zonedWallToUtcMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh, mm, tz);
      if (ts > fromMs) {
        if (skipOnce && skipped === 0) { skipped++; continue; }
        return new Date(ts).toISOString();
      }
    }
    return null;
  }
  if (trigger.kind === "monthly") {
    const dom = Math.max(1, Math.min(28, trigger.dayOfMonth || 1));
    let skipped = 0;
    for (let mOff = 0; mOff < 3; mOff++) {
      const d = new Date(Date.UTC(start.year, start.month - 1 + mOff, dom));
      const ts = zonedWallToUtcMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh, mm, tz);
      if (ts > fromMs) {
        if (skipOnce && skipped === 0) { skipped++; continue; }
        return new Date(ts).toISOString();
      }
    }
    return null;
  }
  return null;
}

/**
 * Natural-language workflow builder (Method A).
 */
export function parseWorkflowRequest(rawText, { defaultTimezone = "" } = {}) {
  const text = String(rawText || "").trim();
  const lower = text.toLowerCase();
  if (!text) {
    return { needsClarification: true, question: "Describe the routine you want to automate — for example: 'Every morning at 9 AM, show my pending tasks, find documents modified yesterday and prepare a daily summary.'" };
  }

  const scheduleParsed = parseNaturalSchedule(text);
  if (scheduleParsed.ambiguousTime && scheduleParsed.trigger.kind !== "manual") {
    return {
      needsClarification: true,
      question: "The requested time is ambiguous — did you mean AM or PM (and which timezone, if different from your system clock)?",
      partialTrigger: scheduleParsed.trigger,
    };
  }
  const resolvedTz = scheduleParsed.trigger.timezone || defaultTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const trigger = scheduleParsed.trigger.kind !== "manual"
    ? { ...scheduleParsed.trigger, timezone: resolvedTz }
    : scheduleParsed.trigger;

  const steps = [];
  const params = [];
  let idx = 1;
  const pushStep = (action, label, args = {}, required = true) => {
    steps.push({ id: `s${idx++}`, action, label, args, required, retries: 0, timeoutMs: 15000, expectedOutcome: ACTION_MAP.get(action)?.description || "Completed" });
  };

  if (/\b(task|tasks|todo|pending work|action item)\b/i.test(lower)) {
    pushStep("tasks.list", "Read pending tasks", {});
  }
  if (/\b(reminder|reminders|upcoming)\b/i.test(lower)) {
    pushStep("reminders.list", "Read upcoming reminders", {});
  }
  if (/\b(memory|preferences|remembered)\b/i.test(lower)) {
    pushStep("memory.list", "Read saved memory", {});
  }
  if (/\b(document|documents|doc|docs|notes|modified|yesterday|invoice|meeting)\b/i.test(lower) && !/\borganiz\w*\b/i.test(lower)) {
    const inferredQuery = lower.includes("meeting") ? "meeting" : lower.includes("invoice") ? "invoice" : /\bproject\b/i.test(lower) ? "project" : "";
    const parsedRange = resolveCalendarDateRange(text);
    const inferredDays = lower.includes("yesterday") ? 2 : (/\b(this|last|past)\s+month\b/i.test(lower) ? 30 : 7);
    const dateRange = parsedRange ? parsedRange.matchedPhrase : (/\byesterday\b/i.test(lower) ? "" : (trigger.kind === "weekly" ? "this week" : ""));
    params.push({ name: "query", type: "search_query", required: false, defaultValue: inferredQuery, label: "Search query" });
    pushStep(
      "docs.search",
      "Search recent documents",
      {
        query: "{{query}}",
        days: inferredDays,
        ...(dateRange ? { dateRange } : {}),
        limit: 6,
      },
      false,
    );
  }
  if (/\b(compar(?:e|es|ed|ing|ison)|diff|differences|updated version)\b/i.test(lower)) {
    params.push({ name: "leftPath", type: "file", required: true, defaultValue: "", label: "Earlier file path" });
    params.push({ name: "rightPath", type: "file", required: true, defaultValue: "", label: "Newer file path" });
    pushStep("docs.compare", "Compare document versions", { leftPath: "{{leftPath}}", rightPath: "{{rightPath}}" }, true);
  }
  const wantsOrganize = /\b(organiz\w*|sort\w*|group\w*|tid(?:y|ying)|clean\s+up)\b/i.test(lower);
  const previewOnly = /\b(preview[- ]only|without\s+executing|without\s+moving|do\s+not\s+execute|don't\s+execute|only\s+prepare|prepare\s+the\s+(?:organization\s+)?plan\s+without)\b/i.test(lower);
  const wantsApprovalGate = /\b(ask\s+(?:me\s+)?before|approval|approve|confirm|proposed\s+changes\s+first|show\s+(?:me\s+)?a\s+preview|do\s+not\s+change\s+files\s+until)\b/i.test(lower);
  if (wantsOrganize || (wantsApprovalGate && /\b(moving|move|files|folder|downloads|documents)\b/i.test(lower))) {
    const folderMatch = text.match(/\b(?:my\s+|the\s+)?(Downloads|Documents|Desktop|Pictures)\b/i);
    params.push({ name: "folderId", type: "folder", required: true, defaultValue: "", label: folderMatch ? `Approved ${folderMatch[1]} folder ID` : "Approved folder ID" });
    params.push({ name: "strategy", type: "text", required: false, defaultValue: "category", label: "Strategy" });
    pushStep("organize.plan", "Preview file organization", { folderId: "{{folderId}}", strategy: "{{strategy}}" }, true);
    pushStep("approval.gate", "Approve organization plan", { message: "Review proposed file moves before applying." }, true);
    if (!previewOnly) {
      pushStep("organize.execute", "Apply approved organization", { conflictMode: "skip" }, true);
    }
  }
  const wantsSaveReport = /\b(?:save[s]?|write[s]?|create[s]?|prepare[s]?|export[s]?)\s+(?:a\s+|the\s+|my\s+)?(?:[a-z]+\s+){0,2}(?:report|summary|diff|differences)\b/i.test(lower)
    || /\b(?:save|export)\s+(?:it|results|changes)\b/i.test(lower);
  if (/\b(summary|summarize|brief|briefing|report)\b/i.test(lower) || wantsSaveReport || (steps.length > 0 && !steps.some((s) => s.action === "summary.build") && !wantsOrganize)) {
    pushStep("summary.build", "Prepare local summary", { title: "Workflow Summary", format: "markdown" }, true);
  }
  if (wantsSaveReport) {
    const defaultFileName = trigger.kind === "weekly"
      ? "weekly-summary.md"
      : trigger.kind === "daily"
        ? "daily-summary.md"
        : trigger.kind === "monthly"
          ? "monthly-summary.md"
          : "workflow-report.md";
    params.push({ name: "reportFolder", type: "folder", required: true, defaultValue: "", label: "Approved report folder" });
    pushStep("report.save", "Save verified summary report", { folder: "{{reportFolder}}", fileName: defaultFileName }, true);
  }

  if (!steps.length) {
    return {
      needsClarification: true,
      question: `I couldn't map "${text.slice(0, 80)}" to supported workflow steps yet. Choose from: reading tasks/reminders/memory, searching or comparing documents, previewing/applying file organization, or building/saving a local summary.`,
    };
  }

  return {
    needsClarification: false,
    draft: {
      name: text.length > 52 ? `${text.slice(0, 49)}...` : text,
      description: `Created from natural language: ${text}`,
      trigger,
      parameters: params,
      steps,
    },
  };
}

const MAX_TRIGGER_RECORDS = 2000;

function defaultState() {
  return {
    version: 2,
    schedulesPaused: false,
    workflows: [],
    executions: [],
    triggerRecords: {},
    updatedAt: null,
  };
}

function validateSteps(steps) {
  if (!Array.isArray(steps) || steps.length < 1) throw new Error("A workflow needs at least 1 step.");
  if (steps.length > MAX_STEPS) throw new Error(`A workflow may contain at most ${MAX_STEPS} steps.`);
  const seenIds = new Set();
  return steps.map((raw, i) => {
    const id = String(raw?.id || `s${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || `s${i + 1}`;
    if (seenIds.has(id)) throw new Error(`Duplicate step id "${id}".`);
    seenIds.add(id);
    const action = String(raw?.action || "");
    if (!ACTION_MAP.has(action)) throw new Error(`Step ${i + 1}: unsupported action "${action}".`);
    const args = raw?.args && typeof raw.args === "object" && !Array.isArray(raw.args) ? raw.args : {};
    if (scanForSecrets(args)) throw new Error(`Step ${i + 1}: secret-like value detected. Never store credentials inside workflow definitions.`);
    return {
      id,
      action,
      label: String(raw?.label || ACTION_MAP.get(action).label).slice(0, 120),
      args,
      when: typeof raw?.when === "string" ? raw.when.slice(0, 80) : "",
      required: raw?.required !== false,
      retries: Math.max(0, Math.min(3, Number(raw?.retries || 0) || 0)),
      timeoutMs: Math.max(0, Math.min(120_000, Number(raw?.timeoutMs ?? 15000) || 15000)),
      expectedOutcome: String(raw?.expectedOutcome || ACTION_MAP.get(action).description).slice(0, 200),
    };
  });
}

function validateParams(parameters) {
  if (!Array.isArray(parameters)) return [];
  const seen = new Set();
  return parameters.slice(0, 20).map((p, i) => {
    const name = String(p?.name || `param${i + 1}`).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 40);
    if (!name || seen.has(name)) throw new Error(`Invalid or duplicate parameter name "${p?.name}".`);
    seen.add(name);
    const type = PARAM_TYPES.includes(p?.type) ? p.type : "text";
    if (scanForSecrets(p?.defaultValue)) throw new Error(`Parameter "${name}": secret-like default rejected.`);
    return {
      name,
      type,
      label: String(p?.label || name).slice(0, 80),
      required: Boolean(p?.required),
      defaultValue: p?.defaultValue ?? "",
    };
  });
}

/**
 * Main Teachable Workflow Studio engine factory.
 */
export function createWorkflowEngine({
  loadState = () => null,
  saveState = (s) => s,
  services = {},
} = {}) {
  let teachingSession = null;
  const activeRuns = new Map(); // executionId -> { abortController, pauseRequested }
  const activeTriggerKeys = new Set(); // in-process concurrent trigger lock

  function getState() {
    const raw = loadState?.();
    if (!raw || typeof raw !== "object") return defaultState();
    return {
      ...defaultState(),
      ...raw,
      workflows: Array.isArray(raw.workflows) ? raw.workflows : [],
      executions: Array.isArray(raw.executions) ? raw.executions : [],
      triggerRecords: raw.triggerRecords && typeof raw.triggerRecords === "object" && !Array.isArray(raw.triggerRecords)
        ? { ...raw.triggerRecords }
        : {},
    };
  }

  function pruneTriggerRecords(records) {
    const entries = Object.entries(records || {});
    if (entries.length <= MAX_TRIGGER_RECORDS) return records;
    // Never evict in_flight or recovery_required records; evict oldest completed/failed first.
    const protectedEntries = entries.filter(([, v]) => v?.status === "in_flight" || v?.status === "recovery_required");
    const evictable = entries
      .filter(([, v]) => v?.status !== "in_flight" && v?.status !== "recovery_required")
      .sort((a, b) => String(a[1]?.finishedAt || a[1]?.startedAt || "").localeCompare(String(b[1]?.finishedAt || b[1]?.startedAt || "")));
    const keepEvictableCount = Math.max(0, MAX_TRIGGER_RECORDS - protectedEntries.length);
    const kept = [...protectedEntries, ...evictable.slice(-keepEvictableCount)];
    return Object.fromEntries(kept);
  }

  function persist(state) {
    state.updatedAt = new Date().toISOString();
    state.executions = state.executions.slice(-MAX_EXECUTIONS);
    state.triggerRecords = pruneTriggerRecords(state.triggerRecords);
    saveState(state);
    return state;
  }

  function reconcileInterruptedExecutions(state = null) {
    const target = state || getState();
    let changed = false;
    const now = new Date().toISOString();
    for (const exec of target.executions) {
      if (exec.status === "RUNNING" && !activeRuns.has(exec.executionId)) {
        exec.status = "RECOVERY_REQUIRED";
        exec.verified = false;
        exec.finishedAt = now;
        const stepLabel = exec.checkpoint?.inFlightStep?.action || "unknown step";
        exec.recoveryOptions = [
          `Previous run was interrupted during "${stepLabel}" — inspect side effects before resuming.`,
          "Do NOT automatically repeat uncertain consequential actions.",
        ];
        if (exec.triggerKey && target.triggerRecords[exec.triggerKey]) {
          target.triggerRecords[exec.triggerKey].status = "recovery_required";
          target.triggerRecords[exec.triggerKey].finishedAt = now;
        }
        changed = true;
      }
    }
    for (const [, rec] of Object.entries(target.triggerRecords)) {
      if (rec?.status === "in_flight" && !activeRuns.has(rec.executionId)) {
        rec.status = "recovery_required";
        rec.finishedAt = now;
        changed = true;
      }
    }
    if (changed) persist(target);
    return changed;
  }

  function createWorkflow(input, { imported = false, nowMs = Date.now() } = {}) {
    const state = getState();
    if (state.workflows.length >= MAX_WORKFLOWS) {
      throw new Error(`Maximum ${MAX_WORKFLOWS} workflows reached.`);
    }
    const name = String(input?.name || "").trim().slice(0, 100);
    if (!name) throw new Error("Workflow name is required.");
    const steps = validateSteps(input?.steps);
    const parameters = validateParams(input?.parameters);
    const trigger = parseTrigger(input?.trigger);
    if (scanForSecrets(input?.description)) throw new Error("Secret-like value detected in workflow description.");

    const now = new Date(nowMs).toISOString();
    // Imported workflows MUST remain disabled until explicitly reviewed.
    const enabled = imported ? false : Boolean(input?.enabled);
    const wf = {
      id: `wf-${nowMs.toString(36)}-${randomBytes(3).toString("hex")}`,
      name,
      description: String(input?.description || "").slice(0, 400),
      version: 1,
      status: imported ? "DRAFT" : "READY",
      imported: Boolean(imported),
      reviewed: !imported,
      enabled,
      skipNextRun: false,
      trigger,
      parameters,
      steps,
      permissions: requiredPermissionsFor(steps),
      lastExecution: null,
      lastMissedRun: null,
      history: [{ version: 1, at: now, summary: imported ? "Imported (disabled pending review)" : "Created", steps, parameters, trigger }],
      createdAt: now,
      updatedAt: now,
    };
    wf.nextRunAt = wf.enabled && !state.schedulesPaused ? computeNextRun(wf.trigger, { enabled: true, fromMs: nowMs }) : null;
    state.workflows.push(wf);
    persist(state);
    return wf;
  }

  function updateWorkflow(id, patch, summary = "Updated workflow", { nowMs = Date.now() } = {}) {
    const state = getState();
    const wf = state.workflows.find((w) => w.id === id);
    if (!wf) throw new Error("Workflow not found.");
    if (patch.name !== undefined) {
      const n = String(patch.name || "").trim().slice(0, 100);
      if (!n) throw new Error("Workflow name cannot be empty.");
      wf.name = n;
    }
    if (patch.description !== undefined) {
      if (scanForSecrets(patch.description)) throw new Error("Secret-like value detected.");
      wf.description = String(patch.description).slice(0, 400);
    }
    let structural = false;
    if (patch.steps !== undefined) {
      wf.steps = validateSteps(patch.steps);
      wf.permissions = requiredPermissionsFor(wf.steps);
      structural = true;
    }
    if (patch.parameters !== undefined) {
      wf.parameters = validateParams(patch.parameters);
      structural = true;
    }
    if (patch.trigger !== undefined) {
      if (typeof patch.trigger === "string") {
        const strict = parseScheduleStrict(patch.trigger, { fallbackTimezone: wf.trigger?.timezone || "", now: new Date(nowMs) });
        if (!strict.ok) throw new Error(strict.message);
        wf.trigger = strict.trigger;
      } else {
        wf.trigger = parseTrigger(patch.trigger);
      }
      structural = true;
    }
    if (typeof patch.reviewed === "boolean") wf.reviewed = patch.reviewed;
    if (typeof patch.enabled === "boolean") {
      if (patch.enabled && wf.imported && !wf.reviewed) {
        throw new Error("Imported workflows must be explicitly reviewed before enabling.");
      }
      wf.enabled = patch.enabled;
    }
    if (typeof patch.skipNextRun === "boolean") wf.skipNextRun = patch.skipNextRun;

    const now = new Date(nowMs).toISOString();
    if (structural) {
      wf.version = (wf.version || 1) + 1;
      wf.history = [...(wf.history || []), { version: wf.version, at: now, summary: String(summary).slice(0, 120), steps: wf.steps, parameters: wf.parameters, trigger: wf.trigger }].slice(-MAX_VERSIONS);
      wf.status = "READY";
    }
    wf.nextRunAt = wf.enabled && !state.schedulesPaused ? computeNextRun(wf.trigger, { enabled: true, fromMs: nowMs, skipOnce: wf.skipNextRun }) : null;
    wf.updatedAt = now;
    persist(state);
    return wf;
  }

  function restoreVersion(id, version) {
    const state = getState();
    const wf = state.workflows.find((w) => w.id === id);
    if (!wf) throw new Error("Workflow not found.");
    const snap = (wf.history || []).find((h) => h.version === Number(version));
    if (!snap) throw new Error(`Version ${version} not found.`);
    return updateWorkflow(id, { steps: snap.steps, parameters: snap.parameters, trigger: snap.trigger }, `Restored version ${version}`);
  }

  function duplicateWorkflow(id) {
    const state = getState();
    const wf = state.workflows.find((w) => w.id === id);
    if (!wf) throw new Error("Workflow not found.");
    return createWorkflow({
      name: `${wf.name} (copy)`,
      description: wf.description,
      trigger: { kind: "manual", label: "Manual" },
      parameters: structuredClone(wf.parameters),
      steps: structuredClone(wf.steps),
      enabled: false,
    });
  }

  function deleteWorkflow(id) {
    const state = getState();
    const before = state.workflows.length;
    state.workflows = state.workflows.filter((w) => w.id !== id);
    if (state.workflows.length === before) return false;
    persist(state);
    return true;
  }

  function exportWorkflow(id) {
    const state = getState();
    const wf = state.workflows.find((w) => w.id === id);
    if (!wf) throw new Error("Workflow not found.");
    return {
      schemaVersion: 1,
      name: wf.name,
      description: wf.description,
      trigger: wf.trigger,
      parameters: wf.parameters,
      steps: wf.steps,
      permissions: wf.permissions,
    };
  }

  function setAllSchedulesPaused(paused) {
    const state = getState();
    state.schedulesPaused = Boolean(paused);
    for (const wf of state.workflows) {
      wf.nextRunAt = wf.enabled && !state.schedulesPaused ? computeNextRun(wf.trigger, { enabled: true, skipOnce: wf.skipNextRun }) : null;
    }
    persist(state);
    return { schedulesPaused: state.schedulesPaused };
  }

  function emergencyStopAll() {
    let stopped = 0;
    for (const ctrl of activeRuns.values()) {
      ctrl.abortController.abort();
      stopped++;
    }
    setAllSchedulesPaused(true);
    return { stoppedRuns: stopped, schedulesPaused: true };
  }

  // Method C: Explicit teaching session (NO keystrokes, NO credentials, NO background capture!)
  function startTeaching(name = "Taught workflow") {
    teachingSession = {
      sessionId: `teach-${Date.now().toString(36)}`,
      name: String(name || "Taught workflow").slice(0, 100),
      startedAt: new Date().toISOString(),
      active: true,
      actions: [],
    };
    return teachingSession;
  }

  function recordTaughtAction({ action, label, args = {} }) {
    if (!teachingSession || !teachingSession.active) {
      throw new Error("No active teaching session. Click Start Teaching first.");
    }
    if (!ACTION_MAP.has(action)) {
      throw new Error(`Action "${action}" cannot be recorded into a taught workflow.`);
    }
    if (scanForSecrets(args)) {
      throw new Error("Blocked: secret-like argument cannot be recorded in a taught workflow.");
    }
    const entry = {
      id: `s${teachingSession.actions.length + 1}`,
      action,
      label: String(label || ACTION_MAP.get(action).label).slice(0, 120),
      args,
      recordedAt: new Date().toISOString(),
    };
    teachingSession.actions.push(entry);
    return teachingSession;
  }

  function stopTeaching({ save = false, description = "" } = {}) {
    if (!teachingSession) return { stopped: false };
    teachingSession.active = false;
    teachingSession.stoppedAt = new Date().toISOString();
    const captured = teachingSession;
    teachingSession = null;
    if (save && captured.actions.length) {
      const wf = createWorkflow({
        name: captured.name,
        description: description || `Explicitly taught workflow (${captured.actions.length} actions).`,
        trigger: { kind: "manual", label: "Manual" },
        parameters: [],
        steps: captured.actions,
        enabled: false,
      });
      return { stopped: true, saved: true, workflow: wf };
    }
    return { stopped: true, saved: false, draft: captured };
  }

  function checkDrift(wf, resolvedParams = {}) {
    const issues = [];
    for (const step of wf.steps) {
      if (!ACTION_MAP.has(step.action)) {
        issues.push({ stepId: step.id, kind: "unsupported_action", message: `Unsupported action "${step.action}".` });
        continue;
      }
      if (step.action === "organize.plan") {
        const fid = interpolate(step.args.folderId || "", { params: resolvedParams, stepOutputs: {} });
        if (!fid) issues.push({ stepId: step.id, kind: "missing_param", message: "Approved folder ID is required for organize.plan." });
        else if (services.hasOrganizeFolder && !services.hasOrganizeFolder(fid)) {
          issues.push({ stepId: step.id, kind: "missing_folder", message: `Approved folder "${fid}" is missing or revoked.` });
        }
      }
      if (step.action === "docs.compare") {
        const lp = interpolate(step.args.leftPath || "", { params: resolvedParams, stepOutputs: {} });
        const rp = interpolate(step.args.rightPath || "", { params: resolvedParams, stepOutputs: {} });
        if ((lp && !existsSync(lp)) || (rp && !existsSync(rp))) {
          issues.push({ stepId: step.id, kind: "missing_file", message: "One or both comparison files are missing." });
        }
      }
      if (step.action === "report.save") {
        const folder = interpolate(step.args.folder || "", { params: resolvedParams, stepOutputs: {} });
        if (folder && (isProtectedPath(folder) || isSensitiveEnvFile(folder))) {
          issues.push({ stepId: step.id, kind: "permission_denied", message: `Cannot write reports into protected path "${folder}".` });
        }
      }
    }
    return issues;
  }

  async function runStep(step, ctx) {
    const args = interpolate(step.args, ctx);
    switch (step.action) {
      case "tasks.list": {
        const tasks = (services.loadTasks ? services.loadTasks() : []).filter((t) => !t.done && !t.cancelled);
        const filter = String(args.filter || "").toLowerCase();
        const matched = filter ? tasks.filter((t) => String(t.title || "").toLowerCase().includes(filter)) : tasks;
        return {
          ok: true,
          verified: true,
          evidence: `Read ${matched.length} open task(s) from task store.`,
          summary: `${matched.length} open task(s)`,
          data: matched,
        };
      }
      case "tasks.add": {
        const title = String(args.title || "").trim().slice(0, 300);
        if (!title) return { ok: false, verified: false, error: "Task title is empty." };
        const existing = (services.loadTasks ? services.loadTasks() : []).find((t) => !t.done && !t.cancelled && String(t.title || "").toLowerCase() === title.toLowerCase());
        if (existing) {
          return { ok: true, verified: true, skippedDuplicate: true, evidence: `Deduplicated: open task "${title}" already exists.`, summary: `Already exists: ${title}`, data: existing };
        }
        if (!services.saveTask) return { ok: false, verified: false, error: "Task store unavailable." };
        const created = services.saveTask({ id: `task-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, title, done: false, cancelled: false, createdAt: new Date().toISOString() });
        const check = (services.loadTasks ? services.loadTasks() : []).some((t) => t.id === created.id);
        return { ok: check, verified: check, evidence: check ? `Verified task ${created.id} persisted.` : "Task read-back failed.", summary: `Added task: ${title}`, data: created };
      }
      case "reminders.list": {
        const list = services.pendingReminders ? services.pendingReminders() : [];
        return { ok: true, verified: true, evidence: `Read ${list.length} pending reminder(s).`, summary: `${list.length} pending reminder(s)`, data: list };
      }
      case "memory.list": {
        const mem = services.loadMemory ? services.loadMemory() : { facts: [] };
        const facts = Array.isArray(mem.facts) ? mem.facts : [];
        return { ok: true, verified: true, evidence: `Read ${facts.length} memory fact(s).`, summary: `${facts.length} memory fact(s)`, data: facts };
      }
      case "docs.search": {
        if (!services.docSearch) return { ok: false, verified: false, error: "Document Intelligence unavailable." };
        const range = args.dateRange
          ? resolveCalendarDateRange(String(args.dateRange), {
            now: new Date(Number.isFinite(ctx.dueMs) ? ctx.dueMs : ctx.nowMs),
            timeZone: ctx.trigger?.timezone || undefined,
          })
          : null;
        const res = await services.docSearch({
          query: String(args.query || ""),
          days: range ? 0 : Number(args.days || 0),
          ...(range ? { startMs: range.startMs, endMs: range.endMs } : {}),
          limit: Number(args.limit || 5),
          ...(args.folderId ? { folderId: String(args.folderId) } : {}),
        });
        const hits = res.hits || [];
        const rangeNote = range ? ` [${range.label}: ${range.startDate} to ${range.endDate} ${range.timeZone}]` : "";
        return {
          ok: true,
          verified: true,
          evidence: hits.length
            ? `Searched approved documents${rangeNote} (${hits.length} fresh hit(s) in ${res.searchMs ?? 0} ms).`
            : `No approved documents matched${rangeNote}.`,
          summary: `${hits.length} matching doc(s)${rangeNote}`,
          data: hits,
        };
      }
      case "docs.compare": {
        if (!services.docCompare) return { ok: false, verified: false, error: "Document compare unavailable." };
        const diff = await services.docCompare({ leftPath: String(args.leftPath || ""), rightPath: String(args.rightPath || "") });
        const addedCount = Array.isArray(diff?.added) ? diff.added.length : (Number(diff?.addedCount) || 0);
        const removedCount = Array.isArray(diff?.removed) ? diff.removed.length : (Number(diff?.removedCount) || 0);
        return {
          ok: true,
          verified: true,
          evidence: `Compared documents (+${addedCount} / -${removedCount} lines).`,
          summary: diff?.identical ? "Identical" : `+${addedCount} / -${removedCount} lines`,
          data: { ...diff, addedCount, removedCount },
        };
      }
      case "organize.plan": {
        if (!services.organizePlan) return { ok: false, verified: false, error: "File organizer unavailable." };
        const plan = await services.organizePlan({
          folderId: String(args.folderId || ""),
          strategy: String(args.strategy || "category"),
          ...(args.request ? { request: String(args.request) } : {}),
          ...(args.excludeExts ? { excludeExts: Array.isArray(args.excludeExts) ? args.excludeExts : String(args.excludeExts).split(",").map((s) => s.trim()).filter(Boolean) } : {}),
        });
        ctx.lastPlan = plan;
        return {
          ok: Boolean(plan?.planId),
          verified: Boolean(plan?.planHash),
          evidence: `Generated preview plan ${plan.planId} (${plan.operations?.length || 0} moves, hash ${String(plan.planHash || "").slice(0, 10)}).`,
          summary: `${plan.operations?.length || 0} planned move(s)`,
          data: { planId: plan.planId, planHash: plan.planHash, count: plan.operations?.length || 0 },
        };
      }
      case "organize.execute": {
        if (!ctx.lastPlan) return { ok: false, verified: false, error: "No organization preview plan in this run." };
        if (!ctx.approved) return { ok: false, verified: false, pauseForApproval: true, error: "Awaiting explicit owner approval before moving files." };
        if (!services.organizeExecute) return { ok: false, verified: false, error: "File organizer execute unavailable." };
        const out = await services.organizeExecute({
          planId: ctx.lastPlan.planId,
          planHash: ctx.lastPlan.planHash,
          approved: true,
          conflictMode: args.conflictMode || "skip",
        });
        ctx.lastBatch = out.batch;
        return {
          ok: out.batch.verified === true,
          verified: out.batch.verified === true,
          evidence: `Applied ${out.batch.counts.applied}, SHA-256 verified ${out.batch.counts.verified}, skipped ${out.batch.counts.skipped}, failed ${out.batch.counts.failed}.`,
          summary: `Batch ${out.batch.batchId} (${out.batch.status})`,
          data: { batchId: out.batch.batchId, counts: out.batch.counts, status: out.batch.status },
        };
      }
      case "approval.gate": {
        if (ctx.approved) {
          return { ok: true, verified: true, evidence: "Explicit owner approval recorded.", summary: "Approved", data: { approved: true } };
        }
        return { ok: false, verified: false, pauseForApproval: true, message: String(args.message || "Owner approval required to continue."), summary: "Awaiting approval" };
      }
      case "summary.build": {
        const refMs = Number.isFinite(ctx.dueMs) ? ctx.dueMs : ctx.nowMs;
        const lines = [`# ${args.title || "Workflow Summary"}`, `Generated: ${new Date(refMs).toISOString()}`];
        if (ctx.occurrenceKey) lines.push(`Occurrence: ${ctx.occurrenceKey}`);
        if (ctx.trigger?.timezone && ctx.trigger.kind !== "manual") lines.push(`Timezone: ${ctx.trigger.timezone}`);
        lines.push("");
        const citations = [];
        for (const [sid, out] of Object.entries(ctx.stepOutputs)) {
          lines.push(`## Step ${sid}: ${out.label}`);
          lines.push(`- Outcome: ${out.summary}`);
          if (Array.isArray(out.data)) {
            for (const item of out.data.slice(0, 8)) {
              if (item?.title) lines.push(`  - ${item.title}`);
              else if (item?.text) lines.push(`  - ${item.text}`);
              else if (item?.fileName) {
                lines.push(`  - ${item.fileName} (lines ${item.start}-${item.end})`);
                citations.push(item.path || item.fileName);
              }
            }
          }
          lines.push("");
        }
        const text = lines.join("\n");
        ctx.lastSummary = text;
        return { ok: true, verified: true, evidence: `Built summary (${text.length} chars, ${citations.length} source citation(s)).`, summary: `${text.length} char summary`, data: { text, citations } };
      }
      case "report.save": {
        const rawFolder = String(args.folder || "").trim();
        const baseFileName = String(args.fileName || "workflow-report.md").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-");
        const isRecurring = ctx.triggerSource === "schedule" && ctx.trigger?.kind && !["manual", "startup", "event"].includes(ctx.trigger.kind);
        if (!rawFolder) {
          if (step.required) {
            return { ok: false, verified: false, error: "Required report folder is missing." };
          }
          return {
            ok: true,
            verified: false,
            skipped: true,
            evidence: "Optional report folder not supplied; step skipped (not counted as verified).",
            summary: "Skipped (optional)",
          };
        }
        const folder = resolve(rawFolder);
        if (services.isApprovedFolder && !services.isApprovedFolder(folder)) {
          return { ok: false, verified: false, error: "Report folder is not inside an approved directory." };
        }
        const dueMsForName = isRecurring ? (Number.isFinite(ctx.dueMs) ? ctx.dueMs : ctx.nowMs) : null;
        let fileName = isRecurring
          ? buildOccurrenceReportFileName({
            baseFileName,
            dueMs: dueMsForName,
            timeZone: ctx.trigger?.timezone || "",
            workflowId: ctx.workflowId,
            includeWorkflowTag: false,
          })
          : baseFileName;
        let target = resolve(join(folder, fileName));
        if (!isWithin(folder, target)) return { ok: false, verified: false, error: "Report filename escaped target folder." };

        // Cross-workflow deterministic disambiguation (never overwrite another workflow's report,
        // and NEVER treat an unrelated pre-existing external file as proof of success).
        if (isRecurring && existsSync(target)) {
          const owningExec = (ctx.existingExecutions || []).find((ex) => (
            ex.stepResults || []
          ).some((sr) => sr.action === "report.save" && sr.data?.path && resolve(sr.data.path) === target));
          if (owningExec && owningExec.workflowId === ctx.workflowId && owningExec.triggerKey === ctx.occurrenceKey) {
            // Check exact checksum match for idempotent retry of the same occurrence.
            const prevStep = (owningExec.stepResults || []).find((sr) => sr.action === "report.save" && sr.data?.path && resolve(sr.data.path) === target);
            const expectedBufRetry = Buffer.from(ctx.lastSummary || "No summary generated.", "utf8");
            const expectedShaRetry = createHash("sha256").update(expectedBufRetry).digest("hex");
            if (prevStep?.data?.sha256 === expectedShaRetry) {
              return {
                ok: true,
                verified: true,
                evidence: `Existing report ${fileName} already verified for occurrence ${ctx.occurrenceKey}.`,
                summary: `Verified ${fileName}`,
                data: { ...prevStep.data, idempotentMatch: true },
              };
            }
            return {
              ok: false,
              verified: false,
              error: `Conflicting existing report "${fileName}" for occurrence ${ctx.occurrenceKey}; refusing to overwrite.`,
            };
          }
          if (owningExec && owningExec.workflowId !== ctx.workflowId) {
            fileName = buildOccurrenceReportFileName({
              baseFileName,
              dueMs: dueMsForName,
              timeZone: ctx.trigger?.timezone || "",
              workflowId: ctx.workflowId,
              includeWorkflowTag: true,
            });
            target = resolve(join(folder, fileName));
            if (!isWithin(folder, target)) return { ok: false, verified: false, error: "Report filename escaped target folder." };
          }
        }

        mkdirSync(dirname(target), { recursive: true });
        const expectedBuf = Buffer.from(ctx.lastSummary || "No summary generated.", "utf8");
        const expectedSha256 = createHash("sha256").update(expectedBuf).digest("hex");
        let fd = null;
        let created = false;
        let actualBuf = null;
        try {
          fd = openSync(target, "wx+", 0o600);
          created = true;
          writeSync(fd, expectedBuf, 0, expectedBuf.byteLength);
          fsyncSync(fd);
          // Independent read-back verification on the exact same open file descriptor (no TOCTOU race).
          const st = fstatSync(fd);
          actualBuf = Buffer.alloc(st.size);
          let offset = 0;
          while (offset < st.size) {
            const n = readSync(fd, actualBuf, offset, st.size - offset, offset);
            if (n <= 0) break;
            offset += n;
          }
          actualBuf = actualBuf.subarray(0, offset);
          closeSync(fd);
          fd = null;
        } catch (err) {
          if (fd !== null) {
            try { closeSync(fd); } catch { /* ignore */ }
          }
          if (err?.code === "EEXIST") {
            return { ok: false, verified: false, error: `Report file "${fileName}" already exists; refusing to silently overwrite.` };
          }
          if (created) {
            try { unlinkSync(target); } catch { /* surface error below */ }
          }
          return { ok: false, verified: false, error: `Interrupted or failed report write: ${err.message}` };
        }
        const actualSha256 = createHash("sha256").update(actualBuf).digest("hex");
        const intact = isWithin(folder, resolve(target))
          && actualBuf.byteLength === expectedBuf.byteLength
          && actualSha256 === expectedSha256
          && actualBuf.equals(expectedBuf);
        if (!intact) {
          return {
            ok: false,
            verified: false,
            error: `Report content integrity mismatch after write (expected sha256:${expectedSha256.slice(0, 12)}, got sha256:${actualSha256.slice(0, 12)}).`,
            data: { path: target, fileName, occurrenceKey: ctx.occurrenceKey || null, expectedSha256, actualSha256 },
          };
        }
        return {
          ok: true,
          verified: true,
          evidence: `Independently verified report (${actualBuf.byteLength} bytes, sha256:${actualSha256.slice(0, 12)}, fsynced) at ${fileName}.`,
          summary: `Verified ${fileName}`,
          data: {
            path: target,
            fileName,
            occurrenceKey: ctx.occurrenceKey || null,
            dueAt: Number.isFinite(dueMsForName) ? new Date(dueMsForName).toISOString() : null,
            bytes: actualBuf.byteLength,
            sha256: actualSha256,
            fsynced: true,
            verified: true,
          },
        };
      }
      default:
        return { ok: false, verified: false, error: `Unsupported action "${step.action}".` };
    }
  }

  async function executeWorkflow({
    workflowId,
    params = {},
    approved = false,
    dryRun = false,
    triggerSource = "manual",
    resumeExecutionId = null,
    idempotencyKey = "",
    executionId: requestedExecutionId = "",
    nowMs = Date.now(),
    dueMs = null,
  }) {
    const state = getState();
    reconcileInterruptedExecutions(state);
    const wf = state.workflows.find((w) => w.id === workflowId);
    if (!wf) throw new Error("Workflow not found.");
    if (triggerSource === "schedule" && (state.schedulesPaused || !wf.enabled)) {
      return { skipped: true, reason: "Schedule is disabled or paused." };
    }

    const triggerKey = String(idempotencyKey || (requestedExecutionId ? `exec:${requestedExecutionId}` : "")).trim();
    if (triggerKey && !resumeExecutionId) {
      if (activeTriggerKeys.has(triggerKey)) {
        return {
          skipped: true,
          duplicate: true,
          reason: "Duplicate concurrent trigger ignored (persistent idempotency guard).",
        };
      }
      const prior = state.triggerRecords[triggerKey];
      if (prior && ["in_flight", "completed", "recovery_required"].includes(prior.status)) {
        return {
          skipped: true,
          duplicate: true,
          priorExecutionId: prior.executionId,
          priorStatus: prior.status,
          priorWorkflowVersion: prior.workflowVersion,
          reason: prior.status === "recovery_required"
            ? "Previous trigger outcome is uncertain (recovery required); refusing automatic replay."
            : "Duplicate trigger ignored (durable idempotency record).",
        };
      }
      activeTriggerKeys.add(triggerKey);
    }
    try {

    // Resolve and validate typed parameters
    const resolvedParams = {};
    for (const p of wf.parameters) {
      const val = params[p.name] !== undefined && params[p.name] !== "" ? params[p.name] : p.defaultValue;
      if (p.required && (val === undefined || val === null || String(val).trim() === "")) {
        throw new Error(`Missing required parameter "${p.label || p.name}".`);
      }
      resolvedParams[p.name] = p.type === "number" ? Number(val || 0) : val;
    }

    const driftIssues = checkDrift(wf, resolvedParams);
    if (driftIssues.length && !dryRun) {
      const exec = {
        executionId: `exec-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`,
        workflowId: wf.id,
        workflowName: wf.name,
        workflowVersion: wf.version,
        triggerSource,
        status: "RECOVERY_REQUIRED",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        driftIssues,
        stepResults: [],
        verified: false,
        paramsHash: createHash("sha256").update(JSON.stringify(resolvedParams)).digest("hex").slice(0, 12),
      };
      state.executions.push(exec);
      wf.lastExecution = { executionId: exec.executionId, status: exec.status, at: exec.finishedAt, verified: false };
      wf.status = "RECOVERY_REQUIRED";
      persist(state);
      return exec;
    }

    if (dryRun) {
      return {
        dryRun: true,
        workflowId: wf.id,
        workflowVersion: wf.version,
        permissions: wf.permissions,
        driftIssues,
        plannedSteps: wf.steps.map((s) => ({
          id: s.id,
          action: s.action,
          label: s.label,
          consequential: Boolean(ACTION_MAP.get(s.action)?.consequential),
          args: interpolate(s.args, { params: resolvedParams, stepOutputs: {} }),
        })),
      };
    }

    // Load resume checkpoint if provided (never repeats already-completed consequential steps!)
    let existingExec = resumeExecutionId
      ? state.executions.find((e) => e.executionId === resumeExecutionId && e.workflowId === wf.id)
      : null;

    if (existingExec && existingExec.workflowVersion !== wf.version) {
      throw new Error(`Cannot resume execution ${existingExec.executionId}: workflow changed from v${existingExec.workflowVersion} to v${wf.version}. Start a fresh preview instead.`);
    }
    if (existingExec && existingExec.status === "RECOVERY_REQUIRED") {
      throw new Error(`Execution ${existingExec.executionId} requires manual recovery before continuing.`);
    }

    const executionId = existingExec
      ? existingExec.executionId
      : (requestedExecutionId ? String(requestedExecutionId).trim() : `exec-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`);
    const startIndex = existingExec ? existingExec.stepResults.filter((r) => r.status === "completed" || r.status === "skipped").length : 0;

    const exec = existingExec || {
      executionId,
      workflowId: wf.id,
      workflowName: wf.name,
      workflowVersion: wf.version,
      triggerSource,
      triggerKey: triggerKey || "",
      status: "RUNNING",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      paramsHash: createHash("sha256").update(JSON.stringify(resolvedParams)).digest("hex").slice(0, 12),
      stepResults: [],
      approvals: approved ? [{ at: new Date().toISOString(), decision: "approved" }] : [],
      verified: false,
      undoBatchId: null,
      recoveryOptions: [],
    };
    if (existingExec && approved) {
      exec.approvals.push({ at: new Date().toISOString(), decision: "approved_resume" });
    }
    exec.status = "RUNNING";
    if (!existingExec) state.executions.push(exec);
    if (triggerKey && !existingExec) {
      state.triggerRecords[triggerKey] = {
        triggerKey,
        executionId,
        workflowId: wf.id,
        workflowVersion: wf.version,
        status: "in_flight",
        startedAt: exec.startedAt,
        finishedAt: null,
      };
    }
    const isTerminalStatus = (s) => ["VERIFIED", "COMPLETED_UNVERIFIED", "FAILED", "CANCELLED", "PARTIALLY_COMPLETED"].includes(s);
    const hasPendingTrigger = Boolean(triggerKey && !existingExec);
    if (hasPendingTrigger || existingExec) {
      persist(state);
    }

    const abortController = new AbortController();
    const runCtrl = { abortController, pauseRequested: false };
    activeRuns.set(executionId, runCtrl);

    const ctx = {
      params: resolvedParams,
      approved: Boolean(approved),
      workflowId: wf.id,
      trigger: wf.trigger,
      triggerSource,
      occurrenceKey: triggerKey || "",
      dueMs: Number.isFinite(dueMs) ? dueMs : (triggerSource === "schedule" ? nowMs : null),
      nowMs,
      existingExecutions: state.executions,
      stepOutputs: {},
      lastPlan: existingExec?.checkpoint?.lastPlan || null,
      lastBatch: null,
      lastSummary: existingExec?.checkpoint?.lastSummary || "",
    };
    for (const prev of exec.stepResults) {
      if (prev.status === "completed") ctx.stepOutputs[prev.stepId] = { ok: true, label: prev.label, summary: prev.summary, data: prev.data };
    }

    let finalStatus = "VERIFIED";
    let allRequiredVerified = true;

    try {
      for (let i = startIndex; i < wf.steps.length; i++) {
        const step = wf.steps[i];
        const isConsequential = Boolean(ACTION_MAP.get(step.action)?.consequential);
        const isLastStep = i === wf.steps.length - 1;
        if (abortController.signal.aborted) {
          finalStatus = exec.stepResults.some((r) => r.status === "completed") ? "PARTIALLY_COMPLETED" : "CANCELLED";
          break;
        }
        if (runCtrl.pauseRequested) {
          finalStatus = "PAUSED";
          break;
        }
        if (!evalCondition(step.when, ctx)) {
          exec.stepResults.push({ stepId: step.id, action: step.action, label: step.label, status: "skipped", verified: false, reason: `Condition "${step.when}" not met.` });
          if (step.required) allRequiredVerified = false;
          continue;
        }

        // Durable pre-side-effect checkpoint strictly before consequential steps.
        exec.checkpoint = {
          nextIndex: i,
          inFlightStep: { stepId: step.id, action: step.action, startedAt: new Date().toISOString() },
          lastPlan: ctx.lastPlan,
          lastSummary: ctx.lastSummary,
        };
        if (isConsequential) {
          persist(state);
        }

        let attempt = 0;
        let out = null;
        while (attempt <= step.retries) {
          attempt++;
          try {
            out = await runStep(step, ctx);
            if (out.ok || out.pauseForApproval) break;
          } catch (err) {
            out = { ok: false, verified: false, error: err.message };
          }
        }

        if (out?.pauseForApproval) {
          exec.stepResults.push({ stepId: step.id, action: step.action, label: step.label, status: "awaiting_approval", message: out.message || "Approval required." });
          exec.checkpoint = { nextIndex: i, inFlightStep: null, lastPlan: ctx.lastPlan, lastSummary: ctx.lastSummary };
          exec.recoveryOptions = ["Approve and resume from this checkpoint", "Cancel execution without modifying files"];
          finalStatus = "AWAITING_APPROVAL";
          allRequiredVerified = false;
          break;
        }

        if (out?.ok) {
          if (step.required && (!out.verified || out.skipped)) allRequiredVerified = false;
          ctx.stepOutputs[step.id] = { ok: true, label: step.label, summary: out.summary, data: out.data };
          if (ctx.lastBatch?.batchId) exec.undoBatchId = ctx.lastBatch.batchId;
          exec.stepResults.push({
            stepId: step.id,
            action: step.action,
            label: step.label,
            status: out.skipped ? "skipped" : "completed",
            verified: Boolean(out.verified) && !out.skipped,
            evidence: out.evidence || "",
            summary: out.summary || "",
            attempts: attempt,
            data: step.action === "summary.build"
              ? { text: out.data?.text }
              : (step.action === "report.save" ? out.data : undefined),
          });
          exec.checkpoint = { nextIndex: i + 1, inFlightStep: null, lastPlan: ctx.lastPlan, lastSummary: ctx.lastSummary };
          if (isConsequential && !isLastStep) {
            persist(state);
          }
        } else {
          exec.stepResults.push({
            stepId: step.id,
            action: step.action,
            label: step.label,
            status: "failed",
            verified: false,
            error: out?.error || "Step failed.",
            attempts: attempt,
          });
          exec.checkpoint = { nextIndex: i, inFlightStep: null, lastPlan: ctx.lastPlan, lastSummary: ctx.lastSummary };
          if (step.required) {
            finalStatus = exec.stepResults.some((r) => r.status === "completed") ? "PARTIALLY_COMPLETED" : "FAILED";
            allRequiredVerified = false;
            exec.recoveryOptions = ["Review failed step error", "Fix workflow arguments or permissions", "Undo any applied file batch"];
            break;
          }
          allRequiredVerified = false;
        }
      }
    } finally {
      activeRuns.delete(executionId);
    }

    if (finalStatus === "VERIFIED" && !allRequiredVerified) {
      finalStatus = "COMPLETED_UNVERIFIED";
    }
    exec.status = finalStatus;
    exec.verified = finalStatus === "VERIFIED";
    exec.finishedAt = new Date().toISOString();
    if (["FAILED", "PARTIALLY_COMPLETED", "RECOVERY_REQUIRED", "CANCELLED", "COMPLETED_UNVERIFIED"].includes(finalStatus)) {
      const receipts = (exec.stepResults || []).map((r, idx) => ({
        stepIndex: idx,
        tool: r.action,
        label: r.label || r.action || `Step ${idx + 1}`,
        ok: r.status === "completed",
        status: r.status === "completed" ? (r.verified ? "verified" : "unverified") : r.status,
        error: r.error || "",
        journalId: r.status === "completed" && exec.undoBatchId ? exec.undoBatchId : null,
      }));
      const plannedSteps = (wf.steps || []).map((s, idx) => ({
        stepIndex: idx,
        tool: s.action,
        label: s.label || s.action || `Step ${idx + 1}`,
      }));
      exec.recoveryPlan = buildRecoveryPlan({
        receipts,
        plannedSteps,
        interrupted: finalStatus === "RECOVERY_REQUIRED",
      });
      exec.recoverySummary = formatRecoverySummary(exec.recoveryPlan);
    }
    // Prune bulky resumable plan/summary blobs from terminal historical executions
    // so workflows.json stays compact during long runs; keep full checkpoint on
    // AWAITING_APPROVAL, PAUSED, RUNNING, and RECOVERY_REQUIRED states.
    if (isTerminalStatus(finalStatus)) {
      exec.checkpoint = null;
    }
    if (exec.triggerKey && state.triggerRecords[exec.triggerKey]) {
      const recStatus = finalStatus === "RECOVERY_REQUIRED"
        ? "recovery_required"
        : (finalStatus === "FAILED" || finalStatus === "CANCELLED" ? "failed" : "completed");
      state.triggerRecords[exec.triggerKey].status = recStatus;
      state.triggerRecords[exec.triggerKey].finishedAt = exec.finishedAt;
    }
    wf.lastExecution = { executionId: exec.executionId, status: exec.status, at: exec.finishedAt, verified: exec.verified };
    wf.status = finalStatus === "VERIFIED" ? "READY" : finalStatus;
    if (triggerSource === "schedule") {
      wf.skipNextRun = false;
      wf.nextRunAt = wf.enabled && !state.schedulesPaused ? computeNextRun(wf.trigger, { enabled: true, fromMs: nowMs }) : null;
    }
    persist(state);
    return exec;
    } finally {
      if (triggerKey && !resumeExecutionId) activeTriggerKeys.delete(triggerKey);
    }
  }

  /**
   * Evaluate and run scheduled workflows that are due at `now`.
   *
   * Missed-run policy ("skip_and_record"):
   *   If a scheduled occurrence is older than `graceMs`, do NOT automatically
   *   replay stale or potentially consequential actions. Record the missed
   *   occurrence on the workflow and advance `nextRunAt` strictly past `now`.
   *
   * Duplicate & crash safety:
   *   Uses a deterministic occurrence idempotency key (`sched:<wfId>:<ver>:<dueIso>`).
   *   Any occurrence already recorded as completed, in_flight, or recovery_required
   *   is never executed a second time automatically.
   */
  async function runDueWorkflows({ now = new Date(), graceMs = 15 * 60_000 } = {}) {
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    const nowIso = new Date(nowMs).toISOString();
    const state = getState();
    reconcileInterruptedExecutions(state);
    if (state.schedulesPaused) return [];

    const outcomes = [];
    let stateMutated = false;

    for (const wf of state.workflows) {
      if (!wf.enabled) continue;
      if (!wf.trigger || ["manual", "startup", "event"].includes(wf.trigger.kind)) continue;

      if (!wf.nextRunAt) {
        const fromMs = Date.parse(wf.updatedAt || wf.createdAt || "") || nowMs;
        wf.nextRunAt = computeNextRun(wf.trigger, { enabled: true, fromMs, skipOnce: wf.skipNextRun });
        stateMutated = true;
      }
      if (!wf.nextRunAt) continue;

      const dueMs = Date.parse(wf.nextRunAt);
      if (!Number.isFinite(dueMs) || nowMs < dueMs) continue;

      const dueIso = new Date(dueMs).toISOString();
      const occurrenceKey = `sched:${wf.id}:v${wf.version}:${dueIso}`;

      // Respect explicit skip-next-run flag
      if (wf.skipNextRun) {
        wf.skipNextRun = false;
        wf.nextRunAt = computeNextRun(wf.trigger, { enabled: true, fromMs: nowMs });
        state.triggerRecords[occurrenceKey] = {
          triggerKey: occurrenceKey,
          executionId: null,
          workflowId: wf.id,
          workflowVersion: wf.version,
          status: "skipped",
          startedAt: nowIso,
          finishedAt: nowIso,
        };
        stateMutated = true;
        outcomes.push({ workflowId: wf.id, dueAt: dueIso, status: "skipped", reason: "skipNextRun was set." });
        continue;
      }

      // Never auto-replay an interrupted/uncertain execution
      if (wf.lastExecution?.status === "RECOVERY_REQUIRED" || wf.status === "RECOVERY_REQUIRED") {
        outcomes.push({
          workflowId: wf.id,
          dueAt: dueIso,
          status: "recovery_required",
          skipped: true,
          reason: "Previous execution requires manual recovery; refusing automatic scheduled replay.",
        });
        continue;
      }

      const prior = state.triggerRecords[occurrenceKey];
      if (prior && ["in_flight", "completed", "recovery_required", "skipped"].includes(prior.status)) {
        // Advance nextRunAt so we don't re-evaluate this already-handled occurrence forever
        wf.nextRunAt = computeNextRun(wf.trigger, { enabled: true, fromMs: Math.max(nowMs, dueMs) });
        stateMutated = true;
        outcomes.push({
          workflowId: wf.id,
          dueAt: dueIso,
          status: "duplicate",
          skipped: true,
          priorStatus: prior.status,
          priorExecutionId: prior.executionId || null,
        });
        continue;
      }

      // Missed-run policy: do NOT auto-replay occurrences past the grace window
      if (nowMs > dueMs + graceMs) {
        wf.lastMissedRun = {
          dueAt: dueIso,
          detectedAt: nowIso,
          lateMs: nowMs - dueMs,
          policy: "skip_and_record",
          reason: "Missed schedule grace window; not automatically replayed.",
        };
        state.triggerRecords[occurrenceKey] = {
          triggerKey: occurrenceKey,
          executionId: null,
          workflowId: wf.id,
          workflowVersion: wf.version,
          status: "missed",
          startedAt: nowIso,
          finishedAt: nowIso,
        };
        wf.nextRunAt = computeNextRun(wf.trigger, { enabled: true, fromMs: nowMs });
        stateMutated = true;
        outcomes.push({ workflowId: wf.id, dueAt: dueIso, status: "missed", skipped: true, lateMs: nowMs - dueMs });
        continue;
      }

      // Persist any prior housekeeping mutations before launching executeWorkflow (which reads fresh state)
      if (stateMutated) {
        persist(state);
        stateMutated = false;
      }

      try {
        const exec = await executeWorkflow({
          workflowId: wf.id,
          triggerSource: "schedule",
          approved: false,
          idempotencyKey: occurrenceKey,
          nowMs: Math.max(nowMs, dueMs),
          dueMs,
        });
        outcomes.push({
          workflowId: wf.id,
          dueAt: dueIso,
          status: exec?.skipped ? "skipped" : exec?.status,
          executionId: exec?.executionId || null,
          verified: Boolean(exec?.verified),
          skipped: Boolean(exec?.skipped),
          duplicate: Boolean(exec?.duplicate),
        });
      } catch (err) {
        // Missing required parameters or drifted workflow: record failure & advance past this occurrence
        const fresh = getState();
        const targetWf = fresh.workflows.find((w) => w.id === wf.id);
        if (targetWf) {
          targetWf.lastExecution = { executionId: null, status: "FAILED", at: nowIso, verified: false, error: err.message };
          targetWf.nextRunAt = computeNextRun(targetWf.trigger, { enabled: true, fromMs: Math.max(nowMs, dueMs) });
        }
        fresh.triggerRecords[occurrenceKey] = {
          triggerKey: occurrenceKey,
          executionId: null,
          workflowId: wf.id,
          workflowVersion: wf.version,
          status: "failed",
          startedAt: nowIso,
          finishedAt: nowIso,
          error: err.message,
        };
        persist(fresh);
        outcomes.push({ workflowId: wf.id, dueAt: dueIso, status: "failed", error: err.message });
      }
    }

    if (stateMutated) persist(state);
    return outcomes;
  }

  function controlRun(executionId, action) {
    const ctrl = activeRuns.get(executionId);
    if (!ctrl) return { ok: false, message: "Execution is not currently active." };
    if (action === "cancel") {
      ctrl.abortController.abort();
      return { ok: true, action: "cancel" };
    }
    if (action === "pause") {
      ctrl.pauseRequested = true;
      return { ok: true, action: "pause" };
    }
    return { ok: false, message: "Use cancel or pause." };
  }

  function getOverview({ nowMs = Date.now() } = {}) {
    const state = getState();
    reconcileInterruptedExecutions(state);
    return {
      schedulesPaused: state.schedulesPaused,
      actions: ACTION_CATALOG,
      paramTypes: PARAM_TYPES,
      states: WORKFLOW_STATES,
      templates: builtInTemplates(),
      teachingSession,
      workflows: state.workflows.map((w) => ({
        ...w,
        nextRunAt: w.enabled && !state.schedulesPaused
          ? (w.nextRunAt && Date.parse(w.nextRunAt) > nowMs - 15 * 60_000
            ? w.nextRunAt
            : computeNextRun(w.trigger, { enabled: true, fromMs: nowMs, skipOnce: w.skipNextRun }))
          : null,
      })),
      executions: [...state.executions].reverse().slice(0, 60),
      triggerRecordCount: Object.keys(state.triggerRecords || {}).length,
    };
  }

  return {
    getOverview,
    createWorkflow,
    updateWorkflow,
    restoreVersion,
    duplicateWorkflow,
    deleteWorkflow,
    exportWorkflow,
    importWorkflow: (payload) => createWorkflow(payload, { imported: true }),
    setAllSchedulesPaused,
    emergencyStopAll,
    startTeaching,
    recordTaughtAction,
    stopTeaching,
    checkDrift,
    executeWorkflow,
    runDueWorkflows,
    controlRun,
    reconcileInterruptedExecutions,
    parseWorkflowRequest,
  };
}
