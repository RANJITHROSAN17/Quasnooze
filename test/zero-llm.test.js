import test from "node:test";
import assert from "node:assert/strict";
import { parseComputerCommand as parse } from "../src/hands-free.js";

/**
 * Zero-LLM verification suite.
 * Every command in this file must parse deterministically WITHOUT any
 * language model involvement. If any utterance routes to "agent", the
 * test fails — proving Mode A requires no AI.
 */

// Every utterance must produce a non-agent, non-reason result.
function assertDeterministic(text, expected) {
  const result = parse(text);
  assert.notEqual(result.action, "agent", `"${text}" should not route to AI`);
  assert.ok(!result.reason, `"${text}" should not return a reason (unmatched)`);
  if (expected) assert.deepEqual(result, expected, `"${text}" mismatch`);
}

// === Apps & Windows ===
test("zero-llm: apps and windows", () => {
  for (const t of [
    "open Notepad", "launch Paint", "start Calculator", "close Chrome",
    "switch to Notepad", "focus File Explorer", "minimise Paint",
    "restore Notepad", "minimize Chrome", "maximize this window",
    "maximize Notepad", "close this window", "show running apps",
    "what is open", "next window", "previous window", "hide all windows",
    "show desktop",
  ]) assertDeterministic(t);
});

// === Mouse ===
test("zero-llm: mouse and pointer", () => {
  for (const t of [
    "click", "double click", "left click", "right click", "triple click",
    "right double click", "move mouse to center", "move mouse to top left",
    "move mouse to bottom right", "drag to left", "drag to right",
    "swipe left", "swipe right", "swipe up", "swipe down",
  ]) assertDeterministic(t);
});

// === Mouse Grid ===
test("zero-llm: mouse grid and visual controls", () => {
  for (const t of [
    "click 1", "click 2", "click 3", "click 4", "click 5",
    "click 6", "click 7", "click 8", "click 9",
    "number 1", "number 5", "number 9", "tap 3", "tap 7",
    "show numbers", "show me the numbers", "show labels",
    "show elements", "show clickable items", "show numbered controls",
    "number the screen", "number the buttons", "highlight",
    "highlight the controls", "clear numbers", "hide numbers",
    "dismiss numbers", "remove the overlay", "clear the highlights",
  ]) assertDeterministic(t);
});

// === Keyboard ===
test("zero-llm: keyboard and shortcuts", () => {
  for (const t of [
    "press enter", "press tab", "press escape", "press space",
    "press backspace", "press delete", "press home", "press end",
    "press page up", "press page down", "press up arrow",
    "press down arrow", "press left arrow", "press right arrow",
    "press f5", "press f11", "press ctrl+s", "press control shift s",
    "press ctrl+shift+s", "press win+d", "copy", "cut", "paste",
    "select all", "undo", "redo", "save", "go back", "go forward",
    "new tab", "close tab", "show desktop",
  ]) assertDeterministic(t);
});

// === Type & Scroll ===
test("zero-llm: type and scroll", () => {
  for (const t of [
    "type hello", "type rock and roll music",
    "open Notepad and type hello there", "switch to Notepad and type hello",
    "scroll up", "scroll down", "scroll up twice", "scroll down three times",
  ]) assertDeterministic(t);
});

// === Media ===
test("zero-llm: media controls", () => {
  for (const t of [
    "volume up", "volume down", "mute", "unmute",
    "play", "pause", "stop", "next track", "previous track",
    "set volume to 50",
  ]) assertDeterministic(t);
});

// === Browser ===
test("zero-llm: browser controls", () => {
  for (const t of [
    "search the web for C# examples", "open Google", "open Google and search for cats",
    "search for cats on Google", "open Chrome and search for python tutorials",
    "open Edge and search for news", "open Firefox and search for docs",
    "close tab", "new tab", "next tab", "previous tab",
    "refresh page", "reload page", "go back", "go forward",
    "focus address bar", "clear address bar", "bookmark this page",
    "close browser",
  ]) assertDeterministic(t);
});

// === Files ===
test("zero-llm: file operations", () => {
  for (const t of [
    "create a folder", "make a folder", "create a folder called Reports",
    "make a folder named Designs", "new folder",
    "delete this file", "delete file report.txt",
    "rename file", "rename the file to newname.txt",
    "move file", "move the file to folder",
    "delete folder", "rename folder", "find file", "search file",
    "create file", "make file", "create a file called report.txt",
    "save as report.txt", "save the file as notes.md", "save as demo",
  ]) assertDeterministic(t);
});

// === Display & Connectivity ===
test("zero-llm: display and connectivity", () => {
  for (const t of [
    "increase brightness", "turn up brightness", "decrease brightness",
    "dim the screen", "turn on wifi", "turn off wifi", "toggle wifi",
    "turn on bluetooth", "turn off bluetooth", "toggle bluetooth",
    "toggle fullscreen", "go fullscreen", "exit fullscreen",
    "turn on dark mode", "turn off dark mode",
  ]) assertDeterministic(t);
});

// === Power ===
test("zero-llm: power controls", () => {
  for (const t of [
    "lock screen", "sleep", "shutdown", "restart",
    "reboot", "log off", "force shutdown",
  ]) assertDeterministic(t);
});

// === Screenshots ===
test("zero-llm: screenshots", () => {
  for (const t of ["take a screenshot", "screenshot", "capture screen"]) assertDeterministic(t);
});

// === Multi-step Automation ===
test("zero-llm: multi-step macros", () => {
  for (const t of [
    "run morning routine", "run the morning routine",
    "execute the morning routine", "run my macro", "run the macro",
    "execute the daily workflow", "run the daily sequence",
    "macro: morning routine", "routine: daily setup",
    "run macro morning routine", "do the report routine",
  ]) assertDeterministic(t);
});

// === Operating Modes ===
test("zero-llm: operating mode switching", () => {
  for (const t of [
    "computer mode", "computer control", "control mode", "mode a",
    "local mode", "local AI mode", "offline mode", "local thinking", "mode b",
    "cloud mode", "connected mode", "online mode", "mode c",
    "what mode am I in", "current mode", "show mode",
  ]) assertDeterministic(t);
});

// === Knowledge Engine ===
test("zero-llm: knowledge engine", () => {
  for (const t of [
    "remember that Quasnooze uses a deterministic parser",
    "note that the project uses Node.js ESM",
    "remember the deployment steps are in docs",
    "what do I know about the parser",
    "search my knowledge for architecture",
    "look up in my notes the deployment steps",
    "list my notes", "show my knowledge",
    "forget that the old API was deprecated",
    "delete my note that the project uses Node.js",
  ]) assertDeterministic(t);
});

// === Teach Me Mode ===
test("zero-llm: teach me mode", () => {
  for (const t of [
    "teach me", "start teach me", "enable teach mode", "turn on teach me mode",
    "guide mode", "stop teach me", "exit teach mode", "disable teach mode",
    "how do I open Notepad", "how to close a window",
    "show me how to type text", "explain how to take a screenshot",
    "guide me through opening Paint", "teach me how to click",
  ]) assertDeterministic(t);
});

// === Resident Assistant ===
test("zero-llm: resident assistant", () => {
  for (const t of [
    "summon quasnooze", "wake the assistant", "invoke quasnooze",
    "show quasnooze", "show the assistant", "open the assistant panel",
    "hide quasnooze", "hide the assistant", "close the assistant panel",
    "toggle the assistant", "toggle quasnooze",
    "quasnooze chat", "quasnooze panel", "quasnooze dashboard",
    "open quasnooze chat", "quasnooze deck",
    "show tray icon", "hide tray icon",
    "is quasnooze running", "assistant status", "quasnooze status",
  ]) assertDeterministic(t);
});

// === Premium UI/UX ===
test("zero-llm: premium UI/UX", () => {
  for (const t of [
    "dark theme", "light theme", "toggle theme", "switch theme",
    "increase font size", "decrease font size", "reset font size",
    "big text", "small text",
    "enable animations", "disable animations", "toggle animations",
    "high contrast", "toggle contrast",
    "big cursor", "small cursor",
    "show keyboard shortcuts", "show shortcuts", "keyboard help",
    "focus mode", "zen mode", "distraction free mode",
    "exit focus mode", "exit zen mode",
  ]) assertDeterministic(t);
});

// === Multilingual ===
test("zero-llm: multilingual language switching", () => {
  for (const t of [
    "switch to Tamil", "switch to Hindi", "switch to Kannada", "switch to English",
    "switch to English India", "use Tamil", "use Hindi", "use Kannada",
    "set language to Kannada", "change language to Tamil", "select language to Hindi",
    "speak in Tamil", "talk in Hindi", "speak in Kannada",
    "what language", "current language", "language status",
  ]) assertDeterministic(t);
});

// === Privacy: sensitive content must be blocked ===
test("zero-llm: privacy screen blocks sensitive content", () => {
  const blocked = [
    "remember that the API key is in config.json",
    "forget that the API key is in config.json",
  ];
  for (const t of blocked) {
    const r = parse(t);
    assert.ok(r.reason, `"${t}" should be blocked by privacy screen`);
    assert.notEqual(r.action, "agent", `"${t}" should not route to AI`);
  }
});

// === Count verification: all categories together ===
test("zero-llm: total deterministic commands verified", () => {
  // This test runs a large corpus to verify the zero-LLM guarantee at scale.
  const corpus = [
    // Apps & Windows
    "open Notepad", "close Chrome", "minimise Paint", "maximize this window",
    "show running apps", "next window", "hide all windows",
    // Mouse
    "click", "double click", "drag to left", "swipe up",
    // Grid
    "click 5", "number 3", "show numbers", "clear numbers",
    // Keyboard
    "press enter", "press ctrl+s", "copy", "paste", "undo",
    // Media
    "volume up", "mute", "play", "stop",
    // Browser
    "search the web for cats", "new tab", "refresh page",
    // Files
    "create a folder", "delete file report.txt", "rename file",
    // Display
    "increase brightness", "turn on wifi", "toggle bluetooth",
    // Power
    "lock screen", "shutdown", "reboot",
    // Screenshots
    "take a screenshot",
    // Macros
    "run morning routine",
    // Modes
    "computer mode", "local mode", "cloud mode",
    // Knowledge
    "remember that the parser is deterministic", "list my notes",
    // Teach
    "teach me", "how do I open Notepad",
    // Assistant
    "summon quasnooze", "show the assistant",
    // UI
    "dark theme", "increase font size", "high contrast",
    // Language
    "switch to Tamil", "switch to Kannada",
  ];
  let deterministic = 0;
  for (const t of corpus) {
    const r = parse(t);
    if (r.action !== "agent" && !r.reason) deterministic++;
  }
  assert.ok(deterministic >= 50, `Expected >=50 deterministic commands, got ${deterministic}`);
  assert.equal(deterministic, corpus.length, `All ${corpus.length} commands should be deterministic`);
});
