// Only called from the resident companion pipe. No agent, prompt, history,
// clipboard, shell, generic URL or network client is available to this router.
// This lane is the strict no-AI lane: every shape below is matched locally and
// executed deterministically through the companion bridge. Anything it cannot
// prove is a refusal or an explicit escalation — never a guess.
const help = "Say open Paint, close Paint, switch to Notepad, minimise this window, show running apps, type followed by text, press enter, open Notepad and type hello, scroll down, or search the web for a topic. Saying Computer first works too.";
const sensitive = /[\p{Cc}\p{Cf}@\\/:=]|(?:\d[ ().+-]*){5}|\b(?:pass[ -]?words?|passphrase|bank|cvv|security code|date of birth|passport|mobile number|my name|my number|e[ -]?mail|credentials?|passcodes?|secrets?|tokens?|pins?|otp|api[ -]?key|private key|credit card|social security|address|phone|email|account number|aadhaar|pan card|verification code|one time|clipboard|my location)\b|[a-z0-9_-]{28}/iu;

// Verbs that make an utterance a multi-step task for the agent lane rather
// than a single deterministic action here: a second verb after "and", or an
// opener like write/create/save that this router has no native verb for.
// The one compound this lane executes natively — open/switch to an app and
// type into it — is matched earlier as launch_type/focus_type and never
// reaches this escalation, so "no AI" mode stays genuinely model-free.
const AGENT_SECOND_VERBS = "(?:type|write|dictate|search|find|open|launch|start|save|download|create|draft|compose)";
const AGENT_TASK_VERBS = "(?:write|create|make|draft|compose|save|download|convert|print|send)";

/**
 * The Q&A lane's escalation check: should this utterance go to the agent
 * (tools + approvals) instead of the chat-only local answers? Mirrors the
 * compound/task-verb shapes parseComputerCommand escalates, with the same
 * sensitive-phrase screen applied first. Questions never escalate.
 */
export function agentTaskUtterance(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/^please\s+/i, "");
  if (!text || text.length > 2000 || text.endsWith("?") || sensitive.test(text.normalize("NFKC"))) return null;
  const compound = new RegExp(`\\s+and\\s+(?:then\\s+)?${AGENT_SECOND_VERBS}\\b`, "i").test(text);
  const taskVerb = new RegExp(`^${AGENT_TASK_VERBS}\\b`, "i").test(text);
  return compound || taskVerb ? text : null;
}

const APP_NAME = /^[\p{L}\d][\p{L}\d _-]*$/u;
const APP_BANNED = /\b(?:and|then|except|without|don't|not)\b/i;
const validAppName = (name) =>
  typeof name === "string" && name.length >= 1 && name.length <= 60 &&
  APP_NAME.test(name) && !APP_BANNED.test(name);

// Spoken key grammar for `press …`: an optional modifier stack and one key,
// separated by "+" or spaces ("ctrl+s", "control shift s", "page up", "f5").
// The returned canonical value is re-validated token-by-token in the
// companion; this parser only ever emits tokens from the closed sets below.
const KEY_ALIASES = new Map(Object.entries({
  enter: "enter", return: "enter", escape: "escape", esc: "escape",
  tab: "tab", space: "space", backspace: "backspace", delete: "delete", del: "delete",
  up: "up", down: "down", left: "left", right: "right",
  home: "home", end: "end", pageup: "pageup", pagedown: "pagedown", insert: "insert",
}));
const MODIFIER_ALIASES = new Map(Object.entries({
  ctrl: "ctrl", control: "ctrl", alt: "alt", shift: "shift", win: "win", windows: "win", meta: "win",
}));
const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function canonicalKeySpec(raw) {
  let spec = String(raw ?? "").trim().toLowerCase()
    .replace(/page\s+down/g, "pagedown").replace(/page\s+up/g, "pageup");
  let count = 1;
  const countMatch = /^(.+?)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+times$/.exec(spec);
  if (countMatch) {
    spec = countMatch[1].trim();
    count = /^\d+$/.test(countMatch[2]) ? Number(countMatch[2]) : COUNT_WORDS[countMatch[2]];
    if (!Number.isInteger(count) || count < 1 || count > 10) return null;
  }
  const parts = spec.split(/\s*\+\s*|\s+/).filter(Boolean);
  if (!parts.length || parts.length > 5) return null;
  const keyToken = parts[parts.length - 1];
  let key = KEY_ALIASES.get(keyToken);
  if (!key) {
    if (/^[a-z0-9]$/.test(keyToken)) key = keyToken;
    else if (/^f(?:[1-9]|1[0-2])$/.test(keyToken)) key = keyToken;
    else return null;
  }
  const modifiers = [];
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIER_ALIASES.get(part);
    if (!modifier || modifiers.includes(modifier)) return null;
    modifiers.push(modifier);
  }
  const canonical = [...modifiers, key].join("+");
  return count > 1 ? `${canonical}*${count}` : canonical;
}

// One-word deterministic shortcuts for the keyboard shapes people actually
// say mid-task. Each is exactly the `press …` canonical form.
const KEY_SHORTCUTS = new Map(Object.entries({
  "select all": "ctrl+a",
  undo: "ctrl+z",
  redo: "ctrl+y",
  copy: "ctrl+c",
  cut: "ctrl+x",
  paste: "ctrl+v",
  save: "ctrl+s",
}));

const WINDOW_VERB_KINDS = new Map(Object.entries({
  close: "close_window",
  minimise: "minimise_window",
  minimize: "minimise_window",
  restore: "restore_window",
}));

// Spoken app names resolve against window process/title exactly the way the
// companion's native `focus` action does, aliases included, so every verb in
// this lane agrees about which window "Notepad" means.
const SPOKEN_APP_ALIASES = new Map(Object.entries({
  "file explorer": "explorer",
  edge: "msedge",
  "microsoft edge": "msedge",
  "google chrome": "chrome",
  paint: "mspaint",
}));
const canonicalSpokenApp = (name) => {
  const lower = String(name ?? "").trim().toLowerCase();
  return SPOKEN_APP_ALIASES.get(lower) ?? lower;
};

export function parseComputerCommand(raw) {
  if (typeof raw !== "string" || raw.length > 512 || sensitive.test(raw.normalize("NFKC"))) {
    return { reason: "Private or unsupported input. Nothing was sent." };
  }
  const text = raw.trim().replace(/^please\s+/i, "");
  if (/^(?:help|commands)[.!?]?$/i.test(text)) return { reason: help };
  const clean = text.replace(/[.!?]$/, "");
  const scroll = /^scroll (up|down)$/i.exec(clean);
  if (scroll) return { action: "scroll", value: scroll[1].toLowerCase() };
  // "open Google and search for X" is the search action itself: the browser
  // lands on the results page, which is what typing X into Google would do.
  const googleSearch = /^open google and search(?: for)? (.+)$/i.exec(clean);
  if (googleSearch && googleSearch[1].trim().length <= 160 && /^[\p{L}\p{M}\d ,'+#-]+$/u.test(googleSearch[1].trim())) return { action: "search", value: googleSearch[1].trim() };
  // Exact-phrase comparison, not a regex: "google" here is an app name to
  // match verbatim.
  const googleOpen = ["open google", "launch google", "start google", "open google chrome", "launch google chrome", "start google chrome"];
  if (googleOpen.includes(clean.toLowerCase())) return { action: "open_url", value: "https://www.google.com/" };
  // The one native compound: open (or switch to) an app and type into it, in
  // one breath, with no model in between. The companion executes both halves
  // under the same nonce — launch, wait for that app's window, capture its
  // focused field, confirm, type, and verify — so the typing target is never
  // captured before the app exists. Value is "<app>\n<text>" (<= 320 chars
  // enforced companion-side as well).
  const composite = /^(open|launch|start|switch to|focus)\s+(.{1,60}?)\s+and\s+(?:then\s+)?(?:type|dictate)\s+(.{1,240})$/i.exec(text);
  if (composite && validAppName(composite[2].trim())) {
    const verb = composite[1].toLowerCase();
    return {
      action: /^(open|launch|start)$/.test(verb) ? "launch_type" : "focus_type",
      value: `${composite[2].trim()}\n${composite[3].trim()}`,
    };
  }
  // Any other second verb after "and" is a plan the deterministic lane does
  // not execute: escalate verbatim to the agent lane, where the steps run
  // behind the approval gate.
  const compound = new RegExp(`^.{1,160}?\\s+and\\s+(?:then\\s+)?${AGENT_SECOND_VERBS}\\b`, "i").exec(clean);
  if (compound) return { action: "agent", value: clean };
  const app = /^(open|launch|start|switch to|focus) (.{1,60})$/i.exec(clean);
  if (app && validAppName(app[2]) && !APP_BANNED.test(app[2])) {
    return { action: /^(open|launch|start)$/i.test(app[1]) ? "launch" : "focus", value: app[2].trim() };
  }
  // Window verbs by app name ("close Notepad") or by the window in front of
  // the user ("minimise this window"). JS resolves the handle from
  // list_windows; the companion window kinds re-validate it live.
  const windowVerb = /^(close|minimise|minimize|restore)\s+(.{1,60})$/i.exec(clean);
  if (windowVerb) {
    const verb = windowVerb[1].toLowerCase() === "minimize" ? "minimise" : windowVerb[1].toLowerCase();
    const target = windowVerb[2].trim();
    if (/^this window$/i.test(target)) return { action: `${verb}_this_window`, value: "this" };
    if (validAppName(target)) return { action: `${verb}_app`, value: target };
    return { reason: help };
  }
  if (/^(?:show (?:running|open) (?:apps|windows)|what is open|list windows|show windows)$/i.test(clean)) {
    return { action: "list_windows", value: "" };
  }
  const search = /^(?:search (?:the web|google)|look up) (?:for )?(.{1,160})$/i.exec(clean);
  if (search && /^[\p{L}\p{M}\d ,'+#-]+$/u.test(search[1])) return { action: "search", value: search[1] };
  const searchOnGoogle = /^search for (.+) on google$/i.exec(clean);
  if (searchOnGoogle && searchOnGoogle[1].length <= 160 && /^[\p{L}\p{M}\d ,'+#-]+$/u.test(searchOnGoogle[1])) return { action: "search", value: searchOnGoogle[1] };
  const shortcut = KEY_SHORTCUTS.get(clean.toLowerCase());
  if (shortcut) return { action: "key", value: shortcut };
  const press = /^press (.+)$/i.exec(clean);
  if (press) {
    const keyspec = canonicalKeySpec(press[1]);
    if (keyspec) return { action: "key", value: keyspec };
    return { reason: help };
  }
  if (new RegExp(`^${AGENT_TASK_VERBS}\\b`, "i").test(clean)) return { action: "agent", value: clean };
  const draft = /^(?:type|dictate) (.{1,320})$/i.exec(text);
  if (draft) return { action: "type", value: draft[1] };
  return { reason: help };
}

function spokenError(err) {
  switch (err?.code) {
    case "DENIED": return "Cancelled. Nothing was submitted.";
    case "UNKNOWN_APP": return err.message && err.message.length <= 500 ? err.message : "That app is unavailable. Choose an approved app.";
    case "AMBIGUOUS": return "Several windows match. Use a more specific window title.";
    case "NO_TARGET": return "No matching window or supported control is ready.";
    case "FIELD": return "Focus a text box and try again.";
    case "CHANGED": return "The target changed or approval expired. Please try again.";
    default: return "I could not verify the result. Check the app before trying again.";
  }
}

function matchWindow(windows, spoken) {
  const wanted = canonicalSpokenApp(spoken);
  const spokenLower = String(spoken ?? "").trim().toLowerCase();
  return windows.filter((w) =>
    String(w?.process ?? "").toLowerCase() === wanted ||
    String(w?.title ?? "").trim().toLowerCase() === spokenLower);
}

async function runWindowVerb(bridge, parsed) {
  const list = await bridge.os({ kind: "list_windows" }, { timeoutMs: 45000 });
  const windows = Array.isArray(list?.windows) ? list.windows : [];
  if (parsed.action === "list_windows") {
    if (!windows.length) return "No windows are open.";
    const shown = windows.slice(0, 8).map((w) => {
      const process = String(w?.process ?? "window");
      const title = String(w?.title ?? "").trim();
      return title && title.toLowerCase() !== process.toLowerCase() ? `${process} — ${title.slice(0, 60)}` : process;
    });
    const more = windows.length > 8 ? `; and ${windows.length - 8} more` : "";
    return `Open windows: ${shown.join("; ")}${more}.`;
  }
  let target = null;
  if (parsed.value === "this") {
    target = windows.find((w) => w?.focused === true) ?? null;
    if (!target) return "No matching window or supported control is ready.";
  } else {
    const matches = matchWindow(windows, parsed.value);
    if (matches.length === 0) return "No matching window or supported control is ready.";
    if (matches.length > 1) return "Several windows match. Use a more specific window title.";
    target = matches[0];
  }
  const verb = parsed.action.replace(/_(?:app|this_window)$/, "");
  const kind = WINDOW_VERB_KINDS.get(verb);
  if (!kind || target?.handle == null || target.handle === "") {
    return "No matching window or supported control is ready.";
  }
  const result = await bridge.os({ kind, handle: String(target.handle) }, { timeoutMs: 45000 });
  return typeof result === "string" ? result : result.text;
}

// Only send the parsed operation back to the same native session. Never
// retry an uncertain operation and never repeat a private error aloud.
export async function handleComputerCommand(event, bridge) {
  const parsed = parseComputerCommand(event.text);
  if (parsed.reason) return parsed.reason;
  try {
    if (parsed.action === "list_windows" || parsed.action.endsWith("_app") && WINDOW_VERB_KINDS.has(parsed.action.slice(0, -4)) ||
        (parsed.action.endsWith("_this_window") && WINDOW_VERB_KINDS.has(parsed.action.slice(0, -12)))) {
      return await runWindowVerb(bridge, parsed);
    }
    const result = await bridge.os({
      kind: "local_command", nonce: event.nonce, action: parsed.action, value: parsed.value,
    }, { timeoutMs: 45000 });
    return typeof result === "string" ? result : result.text;
  } catch (err) {
    return spokenError(err);
  }
}
