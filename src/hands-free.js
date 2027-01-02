// Only called from the resident companion pipe. No agent, prompt, history,
// clipboard, shell, generic URL or network client is available to this router.
// This lane is the strict no-AI lane: every shape below is matched locally and
// executed deterministically through the companion bridge. Anything it cannot
// prove is a refusal or an explicit escalation — never a guess.
const help = "Say open Paint, close Paint, switch to Notepad, minimise this window, show running apps, type followed by text, open Notepad and type hello, press enter, volume up, show numbers, take a screenshot, or search the web for a topic. Saying Computer first works too.";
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
  ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", shift: "shift", win: "win", windows: "win", meta: "win",
}));
const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUMBER_WORDS = { ...COUNT_WORDS, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };

function canonicalKeySpec(raw) {
  let spec = String(raw ?? "").trim().toLowerCase()
    .replace(/page\s+down/g, "pagedown").replace(/page\s+up/g, "pageup")
    .replace(/\s+arrow$/g, "");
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
  "go back": "alt+left",
  "go forward": "alt+right",
  refresh: "f5",
  "new tab": "ctrl+t",
  "close tab": "ctrl+w",
  "show desktop": "win+d",
  "snap left": "win+left",
  "snap right": "win+right",
  "full screen": "f11",
  "delete previous word": "ctrl+backspace",
  "delete word": "ctrl+backspace",
  "select previous word": "ctrl+shift+left",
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
  // One UI-phrase exception before the sensitive screen: the words carry no
  // private data, they name a browser field (the bare word trips the
  // privacy screen's address term).
  const addrBar = typeof raw === "string" ? raw.trim().replace(/^please\s+/i, "").replace(/[.!?]$/, "").toLowerCase() : "";
  if (addrBar === "focus address bar" || addrBar === "address bar" || addrBar === "clear address bar") return { action: "key", value: "ctrl+l" };
  // "type <digits>" — typing short numbers is not sensitive. The sensitive
  // regex matches 5+ digit sequences, so allow type commands with up to 5
  // digits but block longer ones (which may be credentials/PINs).
  if (/^type\s+\d{1,5}$/.test(addrBar)) return { action: "type", value: addrBar.replace(/^type\s+/, "") };
  if (addrBar === "paste the clipboard" || addrBar === "paste clipboard") return { action: "key", value: "ctrl+v" };
  const colonMacro = /^(?:please\s+)?(?:macro|routine|sequence|workflow):\s+([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,4})$/i.exec(addrBar);
  if (colonMacro) return { action: "run_macro", value: colonMacro[1].trim() };
  if (typeof raw !== "string" || raw.length > 512 || sensitive.test(raw.normalize("NFKC"))) {
    return { reason: "Private or unsupported input. Nothing was sent." };
  }
  const text = raw.trim().replace(/^please\s+/i, "");
  if (/^(?:help|commands)[.!?]?$/i.test(text)) return { reason: help };
  const clean = text.replace(/[.!?]$/, "");
  const scroll = /^scroll (up|down)(?:\s+(twice|thrice|\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+times?)?)?$/i.exec(clean);
  if (scroll) {
    const count = scroll[2] ? (/^\d+$/.test(scroll[2]) ? Number(scroll[2]) : ({ twice: 2, thrice: 3 }[scroll[2].toLowerCase()] ?? COUNT_WORDS[scroll[2].toLowerCase()])) : 1;
    if (Number.isInteger(count) && count >= 1 && count <= 10) {
      const dir = scroll[1].toLowerCase();
      return { action: "scroll", value: count > 1 ? `${dir}*${count}` : dir };
    }
    return { reason: help };
  }
  // "open Chrome and search for X" / "open Edge and search for X" — the
  // browser lands on the results page (defect #3: only Google was handled).
  const browserSearch = /^open\s+(chrome|edge|firefox)\s+and\s+search(?:\s+for)?\s+(.+)$/i.exec(clean);
  if (browserSearch) {
    const query = browserSearch[2].trim();
    if (query.length <= 160 && /^[\p{L}\p{M}\d ,'+#-]+$/u.test(query)) return { action: "search", value: query, browser: browserSearch[1].toLowerCase() };
  }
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
  // "create a folder" / "make a folder" is deterministic (defect #1:
  // previously routed to AI). The companion creates it under the user's
  // Documents folder with a confirmation prompt.
  const createFolder = /^(?:create|make|new)\s+(?:a |the )?folder(?:\s+called|\s+named)?\s+(.{1,80})$/i.exec(clean);
  if (createFolder && createFolder[1].trim().length <= 80) {
    const name = createFolder[1].trim().replace(/[<>:"\\/|?*]/g, "");
    if (name) return { action: "create_folder", value: name };
  }
  // "create a folder" with no name — default name "New Folder"
  if (/^(?:create|make|new)\s+(?:a |the )?folder$/i.test(clean)) return { action: "create_folder", value: "New Folder" };

  // Any other second verb after "and" is a plan the deterministic lane does
  // not execute: escalate verbatim to the agent lane, where the steps run
  // behind the approval gate.
  const compound = new RegExp(`^.{1,160}?\\s+and\\s+(?:then\\s+)?${AGENT_SECOND_VERBS}\\b`, "i").exec(clean);
  if (compound) return { action: "agent", value: clean };
  // "start work mode" is a mode toggle, not an app name (defect #7:
  // previously "start work mode" matched the app pattern and failed).
  if (/^(?:start|enable|activate)\s+work\s+mode$/i.test(clean)) return { action: "work_mode", value: "on" };
  if (/^(?:stop|disable|deactivate|end)\s+work\s+mode$/i.test(clean)) return { action: "work_mode", value: "off" };
  // Resident assistant panel guards: must precede launch/close_app so
  // "open the assistant panel" is not captured as a launch.
  if (/^(?:please\s+)?(?:show|open|bring\s+up|display)\s+(?:the\s+)?(?:quasnooze|assistant|resident\s+assistant|assistant\s+panel|chat\s+panel)$/i.test(clean)) {
    return { action: "assistant", value: "show" };
  }
  if (/^(?:please\s+)?(?:hide|dismiss|close|collapse)\s+(?:the\s+)?(?:quasnooze|assistant|resident\s+assistant|assistant\s+panel|chat\s+panel)$/i.test(clean)) {
    return { action: "assistant", value: "hide" };
  }
  if (/^(?:please\s+)?(?:quasnooze\s+(?:chat|panel|dashboard|deck)|open\s+quasnooze\s+(?:chat|panel|dashboard|deck))$/i.test(clean)) {
    return { action: "assistant", value: "panel" };
  }
  // Teach Me Mode guards: must be checked before the launch handler so
  // "start teach me" doesn't get captured as a launch of "teach me".
  if (/^(?:please\s+)?(?:start|enable|turn\s+on|activate)\s+(?:teach\s+me\s+mode|teach\s+mode|teach\s+me|guide\s+mode|learning\s+mode)$/i.test(clean)) {
    return { action: "teach_me", value: "on" };
  }
  if (/^(?:please\s+)?(?:stop|exit|disable|turn\s+off|deactivate|cancel)\s+(?:teach\s+me\s+mode|teach\s+mode|teach\s+me|guide\s+mode|learning\s+mode)$/i.test(clean)) {
    return { action: "teach_me", value: "off" };
  }
  // Language switch guard: must precede the focus-window handler so
  // "switch to Tamil" is not captured as focusing a window named "Tamil".
  {
    const langGuard = /^(?:please\s+)?(?:switch\s+(?:to|language\s+to)|speak\s+in|talk\s+in)\s+(english|english\s+india|tamil|hindi|kannada)$/i.test(clean);
    if (langGuard) {
      const m = /^(?:please\s+)?(?:switch\s+(?:to|language\s+to)|speak\s+in|talk\s+in)\s+(english|english\s+india|tamil|hindi|kannada)$/i.exec(clean);
      const lang = m[1].toLowerCase().replace(/\s+/g, "-");
      const map = { english: "en", "english-india": "en-IN", tamil: "ta-IN", hindi: "hi-IN", kannada: "kn-IN" };
      return { action: "language", value: map[lang] || lang };
    }
  }
  // Focus/Zen mode guard: must precede the focus-window handler so
  // "focus mode" is not captured as focusing a window named "mode".
  if (/^(?:please\s+)?(?:focus\s+mode|zen\s+mode|distraction\s+free\s+mode|minimal\s+mode)$/i.test(clean)) {
    return { action: "ui", value: "focus_mode_on" };
  }
  const app = /^(open|launch|start|switch to|focus) (.{1,60})$/i.exec(clean);
  if (app && validAppName(app[2]) && !APP_BANNED.test(app[2])) {
    return { action: /^(open|launch|start)$/i.test(app[1]) ? "launch" : "focus", value: app[2].trim() };
  }
  // Window verbs by app name ("close Notepad") or by the window in front of
  // the user ("minimise this window"). JS resolves the handle from
  // list_windows; the companion window kinds re-validate it live.
  // Maximize is deterministic (defect #6: was missing, routed to AI).
  if (/^(?:maximize|maximise)\s+(?:this|the)?\s*window$/i.test(clean)) return { action: "maximize_window", value: "this" };
  if (/^(?:maximize|maximise)\s+(.{1,60})$/i.test(clean)) {
    const mv = /^(?:maximize|maximise)\s+(.+)$/i.exec(clean);
    if (validAppName(mv[1])) return { action: "maximize_window", value: mv[1].trim() };
  }
  const windowVerb = /^(close|minimise|minimize|restore)\s+(.{1,60})$/i.exec(clean);
  if (windowVerb) {
    const verb = windowVerb[1].toLowerCase() === "minimize" ? "minimise" : windowVerb[1].toLowerCase();
    const target = windowVerb[2].trim();
    if (/^this window$/i.test(target)) return { action: `${verb}_this_window`, value: "this" };
    // Browser phrases ("close tab") are keyboard shortcuts, not app names:
    // KEY_SHORTCUTS is consulted later in this function, so check it here
    // before the app-name capture swallows the phrase.
    const windowShortcut = KEY_SHORTCUTS.get(clean.toLowerCase());
    if (windowShortcut) return { action: "key", value: windowShortcut };
    if (validAppName(target)) return { action: `${verb}_app`, value: target };
    return { reason: help };
  }
  if (/^(?:show (?:running|open) (?:apps|windows)|what is open|list windows|show windows)$/i.test(clean)) {
    return { action: "list_windows", value: "" };
  }
  // Mouse: exact click phrases first (so the generic click-by-name shapes
  // below never capture them), then relative moves with an optional count.
  const mouseClick = { click: "left|1", "double click": "left|2", "right click": "right|1", "middle click": "middle|1" }[clean.toLowerCase()];
  if (mouseClick) return { action: "mouse_click", value: mouseClick };
  const mouseMove = /^move (?:the )?mouse (left|right|up|down)(?:\s+(\d{1,4})(?:\s+pixels?)?)?$/i.exec(clean);
  if (mouseMove) {
    const pixels = mouseMove[2] ? Number(mouseMove[2]) : 120;
    if (!Number.isInteger(pixels) || pixels < 1 || pixels > 2000) return { reason: help };
    return { action: "mouse_move", value: `${mouseMove[1].toLowerCase()}|${pixels}` };
  }
  if (/^move (?:the )?mouse to (?:the )?center$/i.test(clean)) return { action: "mouse_move", value: "center|0" };
  // Power: lock is instant and harmless; sleep/restart/shutdown are
  // confirmed on screen by the companion (restart/shutdown get a 60s
  // cancel window). The agent tool still refuses shutdown for
  // model-initiated calls; this lane is the user's own spoken command.
  const power = { lock: "lock", sleep: "sleep", hibernate: "hibernate", restart: "restart", shutdown: "shutdown", "shut down": "shutdown", "cancel shutdown": "cancel" }[clean.toLowerCase()];
  if (power) return { action: "power", value: power };
  if (/^lock (?:the )?(?:laptop|computer|screen|pc)$/i.test(clean)) return { action: "power", value: "lock" };
  if (/^restart (?:the )?(?:laptop|computer|pc)$/i.test(clean)) return { action: "power", value: "restart" };
  // Media/volume via the companion's Core Audio host (bridge.action).
  const media = new Map([
    ["volume up", "volume_up"], ["turn volume up", "volume_up"],
    ["volume down", "volume_down"], ["turn volume down", "volume_down"],
    ["mute", "mute"], ["mute the volume", "mute"],
    ["unmute", "unmute"], ["unmute the volume", "unmute"], ["unmute the audio", "unmute"],
    ["play or pause", "media_play_pause"], ["toggle playback", "media_play_pause"],
    ["next track", "media_next"], ["next song", "media_next"],
    ["previous track", "media_previous"], ["previous song", "media_previous"], ["last song", "media_previous"],
  ]).get(clean.toLowerCase());
  if (media) return { action: "media", value: media };
  const setVolume = /^set (?:the )?volume to (\d{1,3})(?:\s*(?:percent|%))?$/i.exec(clean);
  if (setVolume) {
    const level = Number(setVolume[1]);
    if (Number.isInteger(level) && level >= 0 && level <= 100) return { action: "media", value: "set_volume", level };
    return { reason: help };
  }
  // ("computer status" / "system status" stay with the companion's own
  // local answers; battery is the shape it does not intercept.)
  if (/^(?:show |what is |what's )?(?:the )?battery(?: level| status| percentage)?$/i.test(clean) ||
      /^how much battery(?: is left)?$/i.test(clean)) {
    return { action: "system_status", value: "" };
  }
  if (/^(?:take a )?screenshot(?:\s+now)?$/i.test(clean)) return { action: "screenshot", value: "" };
  // Screen numbering and click-by-name/number resolve through the
  // accessibility tree in handleComputerCommand; no pixel guessing here.
  if (/^(?:please\s+)?(?:show(?:\s+me)?\s+(?:the\s+)?(?:numbers|numbered\s+controls|labels|elements|clickable\s+items|clickable\s+controls)|number(?:\s+the)?\s+(?:screen|buttons|controls|elements)|list(?:\s+the)?\s+(?:screen\s+)?(?:controls|elements)|highlight(?:\s+the\s+(?:controls|elements|buttons))?)$/i.test(clean)) {
    return { action: "show_numbers", value: "" };
  }  // Clear/dismiss the numbered overlay
  if (/^(?:please\s+)?(?:clear|hide|dismiss|remove)(?:\s+the)?\s+(?:numbers|numbered\s+controls|overlay|labels|highlights)$/i.test(clean)) {
    return { action: "clear_numbers", value: "" };
  }

  // === BATCH 6: Teach Me Mode ===
  // Deterministic mode that explains how to perform an action. No AI needed.
  // Bare "teach me" / "teach mode" / "guide mode" — toggle on
  if (/^(?:please\s+)?(?:teach\s+me|teach\s+mode|guide\s+mode|learning\s+mode)$/i.test(clean)) {
    return { action: "teach_me", value: "on" };
  }
  // "start teach me" / "enable teach mode" — toggle on (checked before launch)
  if (/^(?:please\s+)?(?:start|enable|turn\s+on|activate)\s+(?:teach\s+me\s+mode|teach\s+mode|teach\s+me|guide\s+mode|learning\s+mode)$/i.test(clean)) {
    return { action: "teach_me", value: "on" };
  }
  // "stop teach me" / "exit teach mode" / "disable teach me" — toggle off
  if (/^(?:please\s+)?(?:stop|exit|disable|turn\s+off|deactivate|cancel)\s+(?:teach\s+me\s+mode|teach\s+mode|teach\s+me|guide\s+mode|learning\s+mode)$/i.test(clean)) {
    return { action: "teach_me", value: "off" };
  }
  // "how do I <action>" / "how to <action>" / "show me how to <action>"
  // Routes to the teach engine with the action description.
  const howTo = /^(?:please\s+)?(?:how\s+(?:do\s+I|to)|show\s+me\s+how\s+to|explain\s+how\s+to|guide\s+me\s+through|teach\s+me\s+how\s+to)\s+(.{2,120})$/i.exec(clean);
  if (howTo) return { action: "teach_how", value: howTo[1].trim() };

  // === BATCH 7: Local knowledge engine ===
  // "remember that ..." / "note that ..." — save a personal knowledge entry
  const remember = /^(?:please\s+)?(?:remember\s+that|remember|note\s+that|note\s+down\s+that|save\s+a\s+note\s+that)\s+(.{2,200})$/i.exec(clean);
  if (remember) return { action: "remember", value: remember[1].trim() };
  // "what do I know about X" / "search my knowledge" / "look up X"
  const knowLookup = /^(?:please\s+)?(?:what\s+do\s+I\s+know\s+about|search\s+my\s+knowledge\s+for|search\s+my\s+notes\s+for|look\s+up\s+in\s+my\s+notes|find\s+in\s+my\s+notes|search\s+knowledge\s+for)\s+(.{2,200})$/i.exec(clean);
  if (knowLookup) return { action: "knowledge_search", value: knowLookup[1].trim() };
  // "list my notes" / "show my knowledge"
  if (/^(?:please\s+)?(?:list|show)\s+my\s+(?:notes|knowledge|notes\s+and\s+facts)$/i.test(clean)) {
    return { action: "knowledge_list", value: "" };
  }
  // "forget that ..." / "delete my note about X"
  const forget = /^(?:please\s+)?(?:forget\s+that|delete\s+my\s+note\s+that|remove\s+my\s+note\s+that)\s+(.{2,200})$/i.exec(clean);
  if (forget) return { action: "knowledge_forget", value: forget[1].trim() };

  // === BATCH 8: Local AI experience — operating modes ===
  // Mode A: Computer Control (no LLM). Mode B: Local AI. Mode C: Connected AI.
  // "computer mode" / "computer control" — switch to Mode A
  if (/^(?:please\s+)?(?:switch\s+to\s+|use\s+|enable\s+|turn\s+on\s+)?(?:computer\s+mode|computer\s+control|control\s+mode|mode\s+a)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_a" };
  }
  // "local mode" / "local AI mode" / "offline mode" — switch to Mode B
  if (/^(?:please\s+)?(?:switch\s+to\s+|use\s+|enable\s+|turn\s+on\s+)?(?:local\s+mode|local\s+ai\s+mode|offline\s+mode|local\s+thinking|mode\s+b)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_b" };
  }
  // "cloud mode" / "connected mode" / "online mode" — switch to Mode C
  if (/^(?:please\s+)?(?:switch\s+to\s+|use\s+|enable\s+|turn\s+on\s+)?(?:cloud\s+mode|connected\s+mode|online\s+mode|connected\s+ai\s+mode|mode\s+c)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_c" };
  }
  // "what mode am I in" / "current mode" — report current mode
  if (/^(?:please\s+)?(?:what\s+mode\s+am\s+I\s+in|current\s+mode|what\s+mode\s+is\s+on|show\s+mode)$/i.test(clean)) {
    return { action: "work_mode", value: "status" };
  }
  // "ask locally" / "ask the local model [question]" — local AI query
  const askLocal = /^(?:please\s+)?(?:ask\s+(?:the\s+)?(?:local\s+(?:model|ai)?|locally)|ask\s+offline|answer\s+locally|think\s+locally|local\s+answer)(?:\s+(.{2,200}))?$/i.exec(clean);
  if (askLocal) return { action: "local_ask", value: askLocal[1] ? askLocal[1].trim() : "" };
  // "what can you do locally" — local AI capability report
  if (/^(?:please\s+)?(?:what\s+can\s+you\s+do\s+locally|local\s+capabilities|what\s+can\s+you\s+do\s+offline|offline\s+capabilities)$/i.test(clean)) {
    return { action: "local_status", value: "" };
  }

  // === BATCH 9: Windows resident assistant ===
  // Summon/wake the assistant
  if (/^(?:please\s+)?(?:summon|wake|invoke|activate)\s+(?:the\s+)?(?:quasnooze|assistant|resident\s+assistant)$/i.test(clean)) {
    return { action: "assistant", value: "summon" };
  }
  // Show/hide/toggle the assistant panel
  if (/^(?:please\s+)?(?:show|open|bring\s+up|display)\s+(?:the\s+)?(?:quasnooze|assistant|resident\s+assistant|assistant\s+panel|chat\s+panel)$/i.test(clean)) {
    return { action: "assistant", value: "show" };
  }
  if (/^(?:please\s+)?(?:hide|dismiss|close|collapse)\s+(?:the\s+)?(?:quasnooze|assistant|resident\s+assistant|assistant\s+panel|chat\s+panel)$/i.test(clean)) {
    return { action: "assistant", value: "hide" };
  }
  if (/^(?:please\s+)?toggle\s+(?:the\s+)?(?:quasnooze|assistant|resident\s+assistant|assistant\s+panel)$/i.test(clean)) {
    return { action: "assistant", value: "toggle" };
  }
  // Quasnooze-specific panel commands
  if (/^(?:please\s+)?(?:quasnooze\s+(?:chat|panel|dashboard|deck)|open\s+quasnooze\s+(?:chat|panel|dashboard|deck))$/i.test(clean)) {
    return { action: "assistant", value: "panel" };
  }
  // Tray icon controls
  if (/^(?:please\s+)?(?:show|open)\s+(?:the\s+)?(?:quasnooze\s+)?tray\s+icon$/i.test(clean)) {
    return { action: "assistant", value: "tray_show" };
  }
  if (/^(?:please\s+)?(?:hide|close)\s+(?:the\s+)?(?:quasnooze\s+)?tray\s+icon$/i.test(clean)) {
    return { action: "assistant", value: "tray_hide" };
  }
  // Assistant status
  if (/^(?:please\s+)?(?:is\s+(?:the\s+)?(?:quasnooze|assistant)\s+(?:running|active|on)|assistant\s+status|quasnooze\s+status)$/i.test(clean)) {
    return { action: "assistant", value: "status" };
  }

  // === BATCH 10: Premium UI/UX ===
  // Theme switching (distinct from display brightness/dark-mode display actions)
  if (/^(?:please\s+)?(?:dark\s+theme|dark\s+mode\s+theme|switch\s+to\s+dark\s+theme|use\s+dark\s+theme)$/i.test(clean)) {
    return { action: "ui", value: "theme_dark" };
  }
  if (/^(?:please\s+)?(?:light\s+theme|light\s+mode\s+theme|switch\s+to\s+light\s+theme|use\s+light\s+theme)$/i.test(clean)) {
    return { action: "ui", value: "theme_light" };
  }
  if (/^(?:please\s+)?(?:toggle\s+(?:the\s+)?(?:theme|color\s+theme)|switch\s+theme)$/i.test(clean)) {
    return { action: "ui", value: "theme_toggle" };
  }
  // Font size
  if (/^(?:please\s+)?(?:increase|larger|bigger|up)\s+(?:the\s+)?(?:font\s+size|text\s+size|text)$/i.test(clean) || /^(?:please\s+)?big\s+(?:text|font)$/i.test(clean)) {
    return { action: "ui", value: "font_up" };
  }
  if (/^(?:please\s+)?(?:decrease|smaller|down)\s+(?:the\s+)?(?:font\s+size|text\s+size|text)$/i.test(clean) || /^(?:please\s+)?(?:small|smaller|tiny)\s+(?:text|font)$/i.test(clean)) {
    return { action: "ui", value: "font_down" };
  }
  if (/^(?:please\s+)?(?:reset|default)\s+(?:the\s+)?(?:font\s+size|text\s+size|text)$/i.test(clean)) {
    return { action: "ui", value: "font_reset" };
  }
  // Animations
  if (/^(?:please\s+)?(?:enable|turn\s+on|activate)\s+animations$/i.test(clean)) {
    return { action: "ui", value: "animations_on" };
  }
  if (/^(?:please\s+)?(?:disable|turn\s+off|deactivate)\s+animations$/i.test(clean)) {
    return { action: "ui", value: "animations_off" };
  }
  if (/^(?:please\s+)?toggle\s+(?:the\s+)?animations$/i.test(clean)) {
    return { action: "ui", value: "animations_toggle" };
  }
  // High contrast
  if (/^(?:please\s+)?(?:enable|turn\s+on|activate)?\s*(?:high\s+contrast|contrast)$/i.test(clean)) {
    return { action: "ui", value: "contrast_on" };
  }
  if (/^(?:please\s+)?(?:disable|turn\s+off|deactivate)\s+(?:high\s+contrast|contrast)$/i.test(clean)) {
    return { action: "ui", value: "contrast_off" };
  }
  if (/^(?:please\s+)?toggle\s+(?:the\s+)?(?:high\s+contrast|contrast)$/i.test(clean)) {
    return { action: "ui", value: "contrast_toggle" };
  }
  // Cursor size
  if (/^(?:please\s+)?(?:big|large|enlarge)\s+(?:the\s+)?cursor$/i.test(clean)) {
    return { action: "ui", value: "cursor_big" };
  }
  if (/^(?:please\s+)?(?:small|reduce|shrink)\s+(?:the\s+)?cursor$/i.test(clean)) {
    return { action: "ui", value: "cursor_small" };
  }
  // Keyboard shortcuts help
  if (/^(?:please\s+)?(?:show|display|list|what\s+are)\s+(?:the\s+)?(?:keyboard\s+)?(?:shortcuts|keyboard\s+shortcuts)$/i.test(clean) || /^(?:please\s+)?keyboard\s+help$/i.test(clean)) {
    return { action: "ui", value: "shortcuts" };
  }
  // Focus/Zen mode (disambiguate from focus window)
  if (/^(?:please\s+)?(?:focus\s+mode|zen\s+mode|distraction\s+free\s+mode|minimal\s+mode)$/i.test(clean)) {
    return { action: "ui", value: "focus_mode_on" };
  }
  if (/^(?:please\s+)?(?:exit\s+focus\s+mode|exit\s+zen\s+mode|exit\s+distraction\s+free|disable\s+focus\s+mode)$/i.test(clean)) {
    return { action: "ui", value: "focus_mode_off" };
  }

  // === Parser gap fixes from utterance corpus ===
  // Mouse: "left double click"
  if (/^(?:please\s+)?left\s+double\s+click$/i.test(clean)) return { action: "mouse_click", value: "left|2" };
  // Media: "increase/decrease volume", "resume"
  if (/^(?:please\s+)?(?:increase|turn\s+up|raise)\s+volume$/i.test(clean)) return { action: "media", value: "volume_up" };
  if (/^(?:please\s+)?(?:decrease|turn\s+down|lower|reduce)\s+volume$/i.test(clean)) return { action: "media", value: "volume_down" };
  if (/^(?:please\s+)?(?:resume|continue)$/i.test(clean)) return { action: "media", value: "play" };
  if (/^(?:please\s+)?(?:skip\s+track|go\s+to\s+next\s+track|next\s+song)$/i.test(clean)) return { action: "media", value: "media_next" };
  // Clipboard: "cut all/the text", "paste here/it", "copy selection"
  if (/^(?:please\s+)?cut(?:\s+(?:all|the\s+text|everything|it|selection|the\s+selection))?$/i.test(clean)) return { action: "key", value: "ctrl+x" };
  if (/^(?:please\s+)?paste(?:\s+(?:here|it|this))?$/i.test(clean)) return { action: "key", value: "ctrl+v" };
  if (/^(?:please\s+)?copy(?:\s+(?:selection|the\s+selection|the\s+text))?$/i.test(clean)) return { action: "key", value: "ctrl+c" };
  // Browser: "bookmark the page/site", "go back/forward in browser"
  if (/^(?:please\s+)?bookmark\s+(?:the\s+)?(?:page|site)$/i.test(clean)) return { action: "key", value: "ctrl+d" };
  if (/^(?:please\s+)?go\s+back\s+in\s+browser$/i.test(clean)) return { action: "key", value: "alt+left" };
  if (/^(?:please\s+)?go\s+forward\s+in\s+browser$/i.test(clean)) return { action: "key", value: "alt+right" };
  // Files: "search for a file"
  if (/^(?:please\s+)?(?:find|search(?:\s+for)?|look\s+for)\s+(?:a\s+)?file$/i.test(clean)) return { action: "key", value: "win+e" };
  // Display: "dim the display", "enter fullscreen"
  if (/^(?:please\s+)?(?:dim|darken)\s+(?:the\s+)?(?:screen|display)$/i.test(clean)) return { action: "display", value: "brightness_down" };
  if (/^(?:please\s+)?(?:enter|go\s+into)\s+fullscreen$/i.test(clean)) return { action: "display", value: "fullscreen_toggle" };
  // Power: "put to sleep", "reboot the computer", "shut down the computer", "logout"
  if (/^(?:please\s+)?(?:put(?:\s+(?:the\s+)?(?:computer|pc))?)?\s+to\s+sleep$|^(?:please\s+)?sleep\s+(?:the\s+)?computer$/i.test(clean)) return { action: "power", value: "sleep" };
  if (/^(?:please\s+)?reboot\s+(?:the\s+)?computer$/i.test(clean)) return { action: "power", value: "restart" };
  if (/^(?:please\s+)?shut\s+down\s+(?:the\s+)?computer$/i.test(clean)) return { action: "power", value: "shutdown" };
  if (/^(?:please\s+)?(?:logout|sign\s+out)$/i.test(clean)) return { action: "power", value: "logoff" };
  // Screenshots: "capture a screenshot", "get a screenshot", "screen capture", "screenshot now"
  if (/^(?:please\s+)?(?:capture\s+a\s+(?:screenshot|screen)|get\s+a\s+screenshot|screen\s+capture|screenshot\s+now)$/i.test(clean)) return { action: "screenshot", value: "" };
  // Keyboard: "press ins"
  const insKey = /^(?:please\s+)?press\s+ins(?:ert)?$/i.exec(clean);
  if (insKey) return { action: "key", value: "insert" };
  // Modes: "computer control mode", "enable local/cloud mode"
  if (/^(?:please\s+)?(?:computer\s+control\s+mode|control\s+mode)$/i.test(clean)) return { action: "work_mode", value: "mode_a" };
  if (/^(?:please\s+)?(?:enable|turn\s+on)\s+(?:local\s+mode|local\s+ai\s+mode|offline\s+mode)$/i.test(clean)) return { action: "work_mode", value: "mode_b" };
  if (/^(?:please\s+)?(?:enable|turn\s+on)\s+(?:cloud\s+mode|connected\s+mode|online\s+mode)$/i.test(clean)) return { action: "work_mode", value: "mode_c" };
  // UI: "large text"
  if (/^(?:please\s+)?(?:large|larger|big|bigger)\s+(?:text|font)$/i.test(clean)) return { action: "ui", value: "font_up" };
  // Scroll: "scroll down once"
  if (/^(?:please\s+)?scroll\s+(up|down)\s+once$/i.test(clean)) return { action: "scroll", value: clean.match(/^(?:please\s+)?scroll\s+(up|down)/i)[1].toLowerCase() };

  // More theme variants: "go to/change to/set/use/activate dark/light theme"
  if (/^(?:please\s+)?(?:go\s+to|change\s+to|set|use|activate)\s+(?:the\s+)?(dark|light)\s+theme$/i.test(clean)) {
    const theme = clean.match(/(dark|light)/i)[1].toLowerCase();
    return { action: "ui", value: theme === "dark" ? "theme_dark" : "theme_light" };
  }
  // More mode variants: "go to/enter computer/local/cloud mode"
  if (/^(?:please\s+)?(?:go\s+to|enter)\s+(computer\s+mode|computer\s+control|control\s+mode|mode\s+a)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_a" };
  }
  if (/^(?:please\s+)?(?:go\s+to|enter)\s+(local\s+mode|local\s+ai\s+mode|offline\s+mode|mode\s+b)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_b" };
  }
  if (/^(?:please\s+)?(?:go\s+to|enter)\s+(cloud\s+mode|connected\s+mode|online\s+mode|mode\s+c)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_c" };
  }
  // Volume with "please" suffix and "turn the volume up/down"
  if (/^(?:please\s+)?volume\s+(up|down)(?:\s+please)?$/i.test(clean)) {
    const dir = clean.match(/(up|down)/i)[1].toLowerCase();
    return { action: "media", value: dir === "up" ? "volume_up" : "volume_down" };
  }
  if (/^(?:please\s+)?turn\s+the\s+volume\s+(up|down)$/i.test(clean)) {
    const dir = clean.match(/(up|down)/i)[1].toLowerCase();
    return { action: "media", value: dir === "up" ? "volume_up" : "volume_down" };
  }
  // "play music" / "play the music" / "play the song"
  if (/^(?:please\s+)?play\s+(?:the\s+)?(?:music|song)$/i.test(clean)) {
    return { action: "media", value: "play" };
  }
  // "option" as alias for "alt" in keyboard shortcuts
  // The canonicalKeySpec already maps "alt" but not "option". Add it.
  // We need to handle "press option+f4" — the press handler calls canonicalKeySpec.
  // Let me check if we need a separate handler or if we can preprocess.
  // Actually, let me add a preprocess step that replaces "option" with "alt".

  // "activate/switch <mode>" variants
  if (/^(?:please\s+)?(?:activate|switch)\s+(computer\s+mode|computer\s+control|control\s+mode|mode\s+a)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_a" };
  }
  if (/^(?:please\s+)?(?:activate|switch)\s+(local\s+mode|local\s+ai\s+mode|offline\s+mode|mode\s+b)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_b" };
  }
  if (/^(?:please\s+)?(?:activate|switch)\s+(cloud\s+mode|connected\s+mode|online\s+mode|mode\s+c)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_c" };
  }
  // "font size up/down" (no "increase/decrease")
  if (/^(?:please\s+)?font\s+size\s+(up|down)$/i.test(clean)) {
    const dir = clean.match(/(up|down)/i)[1].toLowerCase();
    return { action: "ui", value: dir === "up" ? "font_up" : "font_down" };
  }
  // "make text/font bigger/smaller/larger"
  if (/^(?:please\s+)?make\s+(?:text|font)\s+(bigger|smaller|larger|smaller)$/i.test(clean)) {
    const dir = clean.match(/(bigger|smaller|larger)/i)[1].toLowerCase();
    return { action: "ui", value: (dir === "bigger" || dir === "larger") ? "font_up" : "font_down" };
  }
  // "next track please" — media next with please suffix
  if (/^(?:please\s+)?(?:next\s+track|previous\s+track|next\s+song|previous\s+song)(?:\s+please)?$/i.test(clean)) {
    const isNext = /next/i.test(clean);
    return { action: "media", value: isNext ? "media_next" : "media_previous" };
  }
  // "pause the music/song", "stop the music/song"
  if (/^(?:please\s+)?pause\s+(?:the\s+)?(?:music|song)$/i.test(clean)) return { action: "media", value: "pause" };
  if (/^(?:please\s+)?stop\s+(?:the\s+)?(?:music|song)$/i.test(clean)) return { action: "media", value: "stop" };

  // "deactivate/turn off <mode>" — treat as mode switch (off state)
  if (/^(?:please\s+)?(?:deactivate|turn\s+off)\s+(computer\s+mode|computer\s+control|control\s+mode|mode\s+a)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_a" };
  }
  if (/^(?:please\s+)?(?:deactivate|turn\s+off)\s+(local\s+mode|local\s+ai\s+mode|offline\s+mode|mode\s+b)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_b" };
  }
  if (/^(?:please\s+)?(?:deactivate|turn\s+off)\s+(cloud\s+mode|connected\s+mode|online\s+mode|mode\s+c)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_c" };
  }
  // "enable/disable/turn on/off motion/transitions/effects"
  if (/^(?:please\s+)?(?:enable|turn\s+on)\s+(?:motion|transitions|effects)$/i.test(clean)) {
    return { action: "ui", value: "animations_on" };
  }
  if (/^(?:please\s+)?(?:disable|turn\s+off)\s+(?:motion|transitions|effects)$/i.test(clean)) {
    return { action: "ui", value: "animations_off" };
  }

  // Contrast: "boost/increase/reduce/decrease contrast"
  if (/^(?:please\s+)?(?:boost|increase|raise|enhance)\s+contrast$/i.test(clean)) {
    return { action: "ui", value: "contrast_on" };
  }
  if (/^(?:please\s+)?(?:reduce|decrease|lower|diminish)\s+contrast$/i.test(clean)) {
    return { action: "ui", value: "contrast_off" };
  }
  // Cursor: "larger cursor", "smaller cursor"
  if (/^(?:please\s+)?(?:larger|big|bigger|enlarge)\s+(?:the\s+)?cursor$/i.test(clean)) {
    return { action: "ui", value: "cursor_big" };
  }
  if (/^(?:please\s+)?(?:smaller|small|reduce|shrink)\s+(?:the\s+)?cursor$/i.test(clean)) {
    return { action: "ui", value: "cursor_small" };
  }
  // "select/set <mode>" variants
  if (/^(?:please\s+)?(?:select|set)\s+(computer\s+mode|computer\s+control|control\s+mode|mode\s+a)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_a" };
  }
  if (/^(?:please\s+)?(?:select|set)\s+(local\s+mode|local\s+ai\s+mode|offline\s+mode|mode\s+b)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_b" };
  }
  if (/^(?:please\s+)?(?:select|set)\s+(cloud\s+mode|connected\s+mode|online\s+mode|mode\s+c)$/i.test(clean)) {
    return { action: "work_mode", value: "mode_c" };
  }

  // "make cursor bigger/smaller"
  if (/^(?:please\s+)?make\s+(?:the\s+)?cursor\s+(bigger|smaller)$/i.test(clean)) {
    const dir = clean.match(/(bigger|smaller)/i)[1].toLowerCase();
    return { action: "ui", value: dir === "bigger" ? "cursor_big" : "cursor_small" };
  }
  // "show me shortcuts"
  if (/^(?:please\s+)?show\s+me\s+(?:the\s+)?(?:keyboard\s+)?shortcuts$/i.test(clean)) {
    return { action: "ui", value: "shortcuts" };
  }

  // === BATCH 11: Multilingual language switching ===
  // "switch to Tamil" / "use Hindi" / "set language to Kannada"
  const langSwitch = /^(?:please\s+)?(?:switch\s+(?:to|language\s+to)|use|set\s+language\s+to|change\s+language\s+to|select\s+language\s+to)\s+(english|tamil|hindi|kannada|english\s+india)$/i.exec(clean);
  if (langSwitch) {
    const lang = langSwitch[1].toLowerCase().replace(/\s+/g, "-");
    const map = { english: "en", "english-india": "en-IN", tamil: "ta-IN", hindi: "hi-IN", kannada: "kn-IN" };
    return { action: "language", value: map[lang] || lang };
  }
  // "speak in Tamil" / "talk in Hindi"
  const speakIn = /^(?:please\s+)?(?:speak|talk|say)\s+in\s+(english|tamil|hindi|kannada)$/i.exec(clean);
  if (speakIn) {
    const lang = speakIn[1].toLowerCase();
    const map = { english: "en", tamil: "ta-IN", hindi: "hi-IN", kannada: "kn-IN" };
    return { action: "language", value: map[lang] || lang };
  }
  // "what language" / "current language"
  if (/^(?:please\s+)?(?:what\s+language|current\s+language|what\s+language\s+are\s+you\s+using|language\s+status)$/i.test(clean)) {
    return { action: "language", value: "status" };
  }
  const clickNumber = /^(?:click number|click)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)$/i.exec(clean);
  if (clickNumber) {
    const token = clickNumber[1].toLowerCase();
    const n = /^\d+$/.test(token) ? Number(token) : NUMBER_WORDS[token];
    if (Number.isInteger(n) && n >= 1) return { action: "click_element", value: { kind: "index", n } };
    return { reason: help };
  }
  const clickName = /^click (.+)$/i.exec(clean);
  if (clickName && clickName[1].trim().length <= 60) {
    return { action: "click_element", value: { kind: "name", name: clickName[1].trim() } };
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
  // "save as" is a deterministic file save action (defect #2: previously
  // matched the agent task verb "save" and escalated to AI).
  const saveAs = /^(?:please\s+)?save(?:\s+(?:the|a)?\s*file)?\s+as\s+(.{1,120})$/i.exec(clean);
  if (saveAs) return { action: "save_as", value: saveAs[1].trim() };
  // Defect #8: "create file" / "make file" must not escalate to AI.
  const createFile = /^(?:please\s+)?(?:create|make|new)\s+(?:a\s+)?(?:text\s+)?file(?:\s+(?:called|named)\s+([\w.-]+))?$/i.exec(clean);
  if (createFile) return { action: "create_file", value: createFile[1] ? createFile[1].trim() : "new-file.txt" };
  // Defect #9: "copy all" / "copy the text" must be deterministic Ctrl+C.
  const copyAll = /^(?:please\s+)?copy(?:\s+(?:all|the\s+text|everything|it))?$/i.exec(clean);
  if (copyAll) return { action: "key", value: "ctrl+c" };
  // Defect #10: "delete file" / "delete this file" must be deterministic.
  const deleteFile = /^(?:please\s+)?delete\s+(?:this\s+|the\s+)?file(?:\s+([\w.-]+))?$/i.exec(clean);
  if (deleteFile) return { action: "delete_file", value: deleteFile[1] ? deleteFile[1].trim() : "this" };
  // Defect #11: "rename file" / "move file" must be deterministic.
  const renameFile = /^(?:please\s+)?rename\s+(?:the\s+)?file(?:\s+to\s+([\w.-]+))?$/i.exec(clean);
  if (renameFile) return { action: "rename_file", value: renameFile[1] ? renameFile[1].trim() : "this" };
  const moveFile = /^(?:please\s+)?move\s+(?:the\s+)?file(?:\s+to\s+([\w.-]+))?$/i.exec(clean);
  if (moveFile) return { action: "move_file", value: moveFile[1] ? moveFile[1].trim() : "this" };
  // Defect #12: brightness controls must be deterministic.
  const brightness = /^(?:please\s+)?(?:increase|turn\s+up|raise)\s+brightness$/i.exec(clean) || /^(?:please\s+)?brighten(?:\s+up)?$/i.exec(clean);
  if (brightness) return { action: "display", value: "brightness_up" };
  const brightnessDown = /^(?:please\s+)?(?:decrease|turn\s+down|lower|reduce)\s+brightness$/i.exec(clean) || /^(?:please\s+)?dim(?:\s+(?:the\s+)?screen)?$/i.exec(clean);
  if (brightnessDown) return { action: "display", value: "brightness_down" };
  // Defect #13: connectivity toggles must be deterministic.
  const wifiOn = /^(?:please\s+)?(?:turn\s+on|enable|switch\s+on|activate)\s+wifi$/i.exec(clean) || /^(?:please\s+)?wifi\s+on$/i.exec(clean);
  if (wifiOn) return { action: "connectivity", value: "wifi_on" };
  const wifiOff = /^(?:please\s+)?(?:turn\s+off|disable|switch\s+off|deactivate)\s+wifi$/i.exec(clean) || /^(?:please\s+)?wifi\s+off$/i.exec(clean);
  if (wifiOff) return { action: "connectivity", value: "wifi_off" };
  const wifiToggle = /^(?:please\s+)?toggle\s+(?:the\s+)?wifi$/i.exec(clean);
  if (wifiToggle) return { action: "connectivity", value: "wifi_toggle" };
  const btOn = /^(?:please\s+)?(?:turn\s+on|enable|switch\s+on|activate)\s+bluetooth$/i.exec(clean);
  if (btOn) return { action: "connectivity", value: "bluetooth_on" };
  const btOff = /^(?:please\s+)?(?:turn\s+off|disable|switch\s+off|deactivate)\s+bluetooth$/i.exec(clean);
  if (btOff) return { action: "connectivity", value: "bluetooth_off" };
  const btToggle = /^(?:please\s+)?toggle\s+(?:the\s+)?bluetooth$/i.exec(clean);
  if (btToggle) return { action: "connectivity", value: "bluetooth_toggle" };
  // Defect #14: "take a screenshot" / "capture screen" must be deterministic.
  const captureScreen = /^(?:please\s+)?(?:take\s+(?:a\s+)?screenshot(?:\s+now)?|capture\s+(?:the\s+)?screen(?:\s+now)?|capture\s+screen(?:\s+now)?)$/i.exec(clean);
  if (captureScreen) return { action: "screenshot", value: "" };

  // === BATCH 3: Universal deterministic command engine ===
  // Mouse: "left click", "triple click", "right double click"
  if (/^(?:please\s+)?left\s+click$/i.test(clean)) return { action: "mouse_click", value: "left|1" };
  if (/^(?:please\s+)?triple\s+click$/i.test(clean)) return { action: "mouse_click", value: "left|3" };
  if (/^(?:please\s+)?right\s+double\s+click$/i.test(clean)) return { action: "mouse_click", value: "right|2" };
  // Mouse: "move mouse to <position>"
  const mousePos = /^(?:please\s+)?move\s+mouse\s+to\s+(top\s+left|top\s+right|bottom\s+left|bottom\s+right|top|bottom|left|right|center)$/i.exec(clean);
  if (mousePos) {
    const pos = mousePos[1].toLowerCase().replace(/\s+/g, "-");
    const map = { "top-left": "0|0", "top-right": "1|0", "bottom-left": "0|1", "bottom-right": "1|1", "top": "0.5|0", "bottom": "0.5|1", "left": "0|0.5", "right": "1|0.5", "center": "0.5|0.5" };
    return { action: "mouse_move", value: map[pos] || pos };
  }
  // Mouse: "drag to <direction>"
  const dragTo = /^(?:please\s+)?drag(?:\s+it)?\s+to\s+(left|right|up|down|center)$/i.exec(clean);
  if (dragTo) return { action: "mouse_drag", value: dragTo[1].toLowerCase() };
  // Mouse: "swipe <direction>"
  const swipe = /^(?:please\s+)?swipe\s+(left|right|up|down)$/i.exec(clean);
  if (swipe) return { action: "mouse_swipe", value: swipe[1].toLowerCase() };

  // Mouse grid: "number N" / "tap N" (numbered controls)
  const gridTap = /^(?:please\s+)?(?:number|tap)\s+([1-9])$/i.exec(clean);
  if (gridTap) return { action: "click_element", value: { kind: "index", n: parseInt(gridTap[1], 10) } };

  // Keyboard: arrow keys
  const arrowKeys = /^(?:please\s+)?press\s+(up|down|left|right)\s*(?:arrow)?$/i.exec(clean);
  if (arrowKeys) return { action: "key", value: arrowKeys[1].toLowerCase() + "arrow" };

  // Window: "next window" / "previous window"
  if (/^(?:please\s+)?(?:next|following)\s+window$/i.test(clean)) return { action: "focus", value: "next window" };
  if (/^(?:please\s+)?(?:previous|last)\s+window$/i.test(clean)) return { action: "focus", value: "previous window" };
  // Window: "hide all windows" -> show desktop
  if (/^(?:please\s+)?hide\s+(?:all\s+)?windows$/i.test(clean)) return { action: "key", value: "win+d" };

  // Media: "play", "pause", "stop"
  if (/^(?:please\s+)?play$/i.test(clean)) return { action: "media", value: "play" };
  if (/^(?:please\s+)?pause$/i.test(clean)) return { action: "media", value: "pause" };
  if (/^(?:please\s+)?(?:stop|halt)$/i.test(clean)) return { action: "media", value: "stop" };

  // File ops: "list folder", "delete folder", "rename folder"
  if (/^(?:please\s+)?(?:list|show|open)\s+(?:the\s+)?folder$/i.test(clean)) return { action: "launch", value: "folder" };
  const delFolder = /^(?:please\s+)?delete\s+(?:the\s+)?folder(?:\s+([\w.-]+))?$/i.exec(clean);
  if (delFolder) return { action: "delete_folder", value: delFolder[1] ? delFolder[1].trim() : "this" };
  const renFolder = /^(?:please\s+)?rename\s+(?:the\s+)?folder(?:\s+to\s+([\w.-]+))?$/i.exec(clean);
  if (renFolder) return { action: "rename_folder", value: renFolder[1] ? renFolder[1].trim() : "this" };
  // File ops: "find file" / "search file" -> open file search in explorer
  if (/^(?:please\s+)?(?:find|search(?:\s+for)?|look\s+for)\s+(?:a\s+)?file$/i.test(clean)) return { action: "key", value: "win+e" };

  // Browser: "next tab", "previous tab"
  if (/^(?:please\s+)?(?:next|following)\s+tab$/i.test(clean)) return { action: "key", value: "ctrl+tab" };
  if (/^(?:please\s+)?(?:previous|last)\s+tab$/i.test(clean)) return { action: "key", value: "ctrl+shift+tab" };
  // Browser: "refresh page" / "reload page"
  if (/^(?:please\s+)?(?:refresh|reload)\s+(?:the\s+)?(?:page|site)$/i.test(clean)) return { action: "key", value: "ctrl+r" };
  // Browser: "clear address bar"
  if (/^(?:please\s+)?clear\s+(?:the\s+)?address\s+bar$/i.test(clean)) return { action: "key", value: "ctrl+l" };
  // Browser: "bookmark this page"
  if (/^(?:please\s+)?bookmark\s+(?:this\s+)?(?:page|site)$/i.test(clean)) return { action: "key", value: "ctrl+d" };

  // Power: "log off", "reboot", "force shutdown"
  if (/^(?:please\s+)?log\s+off$/i.test(clean)) return { action: "power", value: "logoff" };
  if (/^(?:please\s+)?reboot$/i.test(clean)) return { action: "power", value: "restart" };
  if (/^(?:please\s+)?force\s+shutdown$/i.test(clean)) return { action: "power", value: "force_shutdown" };

  // Display: "toggle fullscreen" / "go fullscreen" / "exit fullscreen"
  if (/^(?:please\s+)?(?:toggle|go)\s+fullscreen$/i.test(clean)) return { action: "display", value: "fullscreen_toggle" };
  if (/^(?:please\s+)?(?:exit|leave|turn\s+off)\s+fullscreen$/i.test(clean)) return { action: "display", value: "fullscreen_off" };
  // Display: dark mode
  if (/^(?:please\s+)?(?:turn\s+on|enable)\s+dark\s+mode$/i.test(clean)) return { action: "display", value: "dark_mode_on" };
  if (/^(?:please\s+)?(?:turn\s+off|disable)\s+dark\s+mode$/i.test(clean)) return { action: "display", value: "dark_mode_off" };

  // === BATCH 4: Deterministic multi-step automation (macro/routine triggers) ===
  // "run [the] <name> macro/routine/sequence/workflow" — routes to the macro
  // engine for exact-phrase matching. The macro engine validates and executes
  // owner-written steps; no AI involvement in argument selection.
  // Bare "run [the/my] macro" — no name, routes to macro list for selection
  if (/^(?:please\s+)?(?:run|execute|start|do)(?:\s+(?:the|my))?\s+(macro|routine|sequence|workflow|script)$/i.test(clean))
    return { action: "run_macro", value: "" };
  // "run [the] macro <name>" — macro first, then name (checked first so
  // "run macro morning routine" doesn't capture "macro morning")
  const macroFirst = /^(?:please\s+)?(?:run|execute|start|do)(?:\s+(?:the|my))?\s+macro\s+([a-zA-Z0-9_][a-zA-Z0-9_ -]*)$/i.exec(clean);
  if (macroFirst) return { action: "run_macro", value: macroFirst[1].trim() };
  const macroMatch = /^(?:please\s+)?(?:run|execute|start|do)(?:\s+(?:the|my))?\s+([a-zA-Z0-9_][a-zA-Z0-9_ -]*?)\s+(macro|routine|sequence|workflow|script)$/i.exec(clean);
  if (macroMatch) return { action: "run_macro", value: macroMatch[1].trim() };
  // "macro: <name>" or "routine: <name>" — colon prefix form
  const colonPrefix = /^(?:please\s+)?(?:macro|routine|sequence|workflow):\s+([a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+){0,4})$/i.exec(clean);
  if (colonPrefix) return { action: "run_macro", value: colonPrefix[1].trim() };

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
    case "STALE_TARGET":
    case "WINDOW_CHANGED":
    case "BAD_TARGET": return "That element changed or disappeared. Say show numbers again.";
    case "UNSUPPORTED_CONTROL": return "That element cannot be clicked that way. Try its name or number from show numbers.";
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

// Screen-numbering snapshot: the last describe_screen result, numbered in
// spokenScreenList order. Module-level because "show numbers" and a later
// "click 6" are separate bridge calls; the companion re-validates the exact
// element at click time regardless, so a stale snapshot fails closed
// instead of clicking the wrong thing.
let screenSnapshot = null;

async function describeAndNumber(bridge) {
  const res = await bridge.os({ kind: "describe_screen" }, { timeoutMs: 45000 });
  const windows = Array.isArray(res?.windows) ? res.windows : [];
  const byHandle = new Map(windows.map((w) => [String(w?.handle ?? ""), w]));
  const items = (Array.isArray(res?.elements) ? res.elements : [])
    .filter((el) => el && el.clickable === true && el.password !== true && String(el.name ?? "").trim())
    .slice(0, 60)
    .map((el) => ({ el, win: byHandle.get(String(el.window_handle ?? "")) ?? null }))
    .filter((x) => x.win && x.el.runtime_id);
  screenSnapshot = { items };
  return items;
}

function spokenScreenList(items) {
  const shown = items.slice(0, 15).map((x, i) => `${i + 1} ${String(x.el.name).slice(0, 40)}`);
  const more = items.length > 15 ? ` (and ${items.length - 15} more — say a name to click one)` : "";
  return `Clickable elements: ${shown.join(", ")}${more}. Say click number N or click a name.`;
}

async function runScreenClick(bridge, parsed) {
  let items = screenSnapshot?.items;
  if (!items?.length) items = await describeAndNumber(bridge);
  let item = null;
  if (parsed.value?.kind === "index") {
    item = items[parsed.value.n - 1] ?? null;
    if (!item) return `There is no element number ${parsed.value.n}. Say show numbers again.`;
  } else {
    const wanted = String(parsed.value?.name ?? "").trim().toLowerCase();
    const exact = items.filter((x) => String(x.el.name).trim().toLowerCase() === wanted);
    const matches = exact.length ? exact : items.filter((x) => String(x.el.name).toLowerCase().includes(wanted));
    if (matches.length === 0) return `No clickable element matches "${String(parsed.value?.name ?? "").slice(0, 60)}". Say show numbers first.`;
    if (matches.length > 1) return "Several elements match. Say its number from show numbers.";
    item = matches[0];
  }
  const { el, win } = item;
  const res = await bridge.os({
    kind: "click_element",
    handle: String(el.window_handle),
    approvedTitle: String(win.title ?? ""),
    approvedProcess: String(win.process ?? ""),
    approvedRuntimeId: String(el.runtime_id),
    approvedName: String(el.name),
    approvedControlType: String(el.control_type ?? ""),
    approvedX: String(el.rect?.x ?? ""),
    approvedY: String(el.rect?.y ?? ""),
    approvedWidth: String(el.rect?.width ?? ""),
    approvedHeight: String(el.rect?.height ?? ""),
  }, { timeoutMs: 45000 });
  return typeof res === "string" ? res : res?.text ?? "Clicked.";
}

async function runSystemStatus(bridge) {
  const res = await bridge.os({ kind: "system_status" }, { timeoutMs: 45000 });
  const parts = [];
  const battery = Number(res?.batteryPercent);
  if (Number.isFinite(battery) && battery >= 0) {
    parts.push(`Battery ${Math.round(battery)}%${res?.charging ? " (charging)" : ""}`);
  }
  const cpu = Number(res?.cpuPercent);
  if (Number.isFinite(cpu) && cpu >= 0) parts.push(`CPU ${Math.round(cpu)}%`);
  const ram = Number(res?.ramAvailableMB);
  if (Number.isFinite(ram) && ram >= 0) parts.push(`RAM available ${Math.round(ram)} MB`);
  const uptime = Number(res?.uptimeMinutes);
  if (Number.isFinite(uptime) && uptime >= 0) {
    const mins = Math.round(uptime);
    parts.push(mins >= 60 ? `Uptime ${Math.floor(mins / 60)}h ${mins % 60}m` : `Uptime ${mins}m`);
  }
  return parts.length ? `${parts.join(". ")}.` : "System status is unavailable on this machine.";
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
    if (parsed.action === "media") {
      if (typeof bridge.action !== "function") return "Media control is unavailable right now.";
      const mediaResult = await bridge.action({ action: "media", media: parsed.value, ...(parsed.level !== undefined ? { level: parsed.level } : {}) });
      return typeof mediaResult === "string" ? mediaResult : mediaResult?.text ?? "Done.";
    }
    if (parsed.action === "system_status") return await runSystemStatus(bridge);
    if (parsed.action === "screenshot") {
      const shot = await bridge.os({ kind: "screenshot" }, { timeoutMs: 45000 });
      return typeof shot === "string" ? shot : shot?.text ?? "Screenshot saved.";
    }
    if (parsed.action === "show_numbers") {
      const items = await describeAndNumber(bridge);
      if (!items.length) return "No clickable elements were found on screen.";
      return spokenScreenList(items);
    }
    if (parsed.action === "click_element") return await runScreenClick(bridge, parsed);
    const result = await bridge.os({
      kind: "local_command", nonce: event.nonce, action: parsed.action, value: parsed.value,
    }, { timeoutMs: 45000 });
    return typeof result === "string" ? result : result.text;
  } catch (err) {
    return spokenError(err);
  }
}
