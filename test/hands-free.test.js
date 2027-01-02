import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { parseComputerCommand as parse, handleComputerCommand as handle, agentTaskUtterance } from "../src/hands-free.js";
import { answer } from "../src/local-answers.js";
import { mkdtemp, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Exercise actual bridge code without loading personal settings or starting Windows.
async function loadBridge(t) {
  const dir = await mkdtemp(join(tmpdir(), "quasnooze-bridge-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "package.json"), '{"type":"module"}');
  for (const name of ["windows-companion.js", "hands-free.js", "local-answers.js", "clock-line.js", "desktop-contract.js"])
    await copyFile(new URL("../src/" + name, import.meta.url), join(dir, name));
  await writeFile(join(dir, "config.js"), 'export const ROOT="",config={ownerName:"Test",authKey:"",port:7777,summonKey:{modifiers:3,key:"P",label:"Ctrl+Alt+P"},llm:{presetLabel:"Ollama",provider:"ollama",presetLocal:true,ollamaModel:"test-model",openaiModel:"test-model"}};');
  await writeFile(join(dir, "desktop.js"), 'export const desktop={};');
  await writeFile(join(dir, "outbound.js"), 'export function registerSender(){}');
  return import(pathToFileURL(join(dir, "windows-companion.js")).href);
}

test("single, bounded native commands", () => {
  for (const [text, action, value] of [
    ["Open Paint.", "launch", "Paint"], ["switch to Microsoft Edge", "focus", "Microsoft Edge"],
    ["please scroll Down", "scroll", "down"], ["type Hello!", "type", "Hello!"],
    ["search the web for C# examples", "search", "C# examples"],
    ["start Notepad", "launch", "Notepad"],
    ["open Google", "open_url", "https://www.google.com/"],
    ["open Google and search for cats", "search", "cats"],
    ["search for cats on Google", "search", "cats"],
    ["type rock and roll music", "type", "rock and roll music"],
  ]) assert.deepEqual(parse(text), { action, value });
});
test("compounds and task verbs escalate to the agent lane verbatim", () => {
  assert.deepEqual(parse("type hello and save it"), { action: "agent", value: "type hello and save it" });
  assert.deepEqual(parse("write a poem about cats"), { action: "agent", value: "write a poem about cats" });
});
test("open/switch app and type is one native no-AI composite", () => {
  assert.deepEqual(parse("open Notepad and type hello there"), { action: "launch_type", value: "Notepad\nhello there" });
  assert.deepEqual(parse("launch Paint and then dictate Dear diary"), { action: "launch_type", value: "Paint\nDear diary" });
  assert.deepEqual(parse("switch to Notepad and type hello"), { action: "focus_type", value: "Notepad\nhello" });
  assert.deepEqual(parse("focus File Explorer and type report"), { action: "focus_type", value: "File Explorer\nreport" });
});
test("window verbs and running-apps listing parse deterministically", () => {
  assert.deepEqual(parse("close Notepad"), { action: "close_app", value: "Notepad" });
  assert.deepEqual(parse("minimize Chrome"), { action: "minimise_app", value: "Chrome" });
  assert.deepEqual(parse("restore Paint"), { action: "restore_app", value: "Paint" });
  assert.deepEqual(parse("close this window"), { action: "close_this_window", value: "this" });
  assert.deepEqual(parse("minimise this window"), { action: "minimise_this_window", value: "this" });
  assert.deepEqual(parse("show running apps"), { action: "list_windows", value: "" });
  assert.deepEqual(parse("what is open"), { action: "list_windows", value: "" });
});
test("defect #6: maximize this window is deterministic, not AI", () => {
  assert.deepEqual(parse("maximize this window"), { action: "maximize_window", value: "this" });
  assert.deepEqual(parse("maximize the window"), { action: "maximize_window", value: "this" });
  assert.deepEqual(parse("maximise this window"), { action: "maximize_window", value: "this" });
  assert.deepEqual(parse("maximize Notepad"), { action: "maximize_window", value: "Notepad" });
});
test("defect #7: start work mode is a mode toggle, not an app name", () => {
  assert.deepEqual(parse("start work mode"), { action: "work_mode", value: "on" });
  assert.deepEqual(parse("enable work mode"), { action: "work_mode", value: "on" });
  assert.deepEqual(parse("stop work mode"), { action: "work_mode", value: "off" });
  assert.deepEqual(parse("disable work mode"), { action: "work_mode", value: "off" });
});
test("defect #1: create a folder is deterministic, not AI", () => {
  assert.deepEqual(parse("create a folder"), { action: "create_folder", value: "New Folder" });
  assert.deepEqual(parse("make a folder"), { action: "create_folder", value: "New Folder" });
  assert.deepEqual(parse("create a folder called Reports"), { action: "create_folder", value: "Reports" });
  assert.deepEqual(parse("make a folder named Designs"), { action: "create_folder", value: "Designs" });
});
test("defect #2: save as is deterministic, not AI", () => {
  assert.deepEqual(parse("save as report.txt"), { action: "save_as", value: "report.txt" });
  assert.deepEqual(parse("save the file as notes.md"), { action: "save_as", value: "notes.md" });
  assert.deepEqual(parse("save as demo"), { action: "save_as", value: "demo" });
});
test("defect #3: open Chrome/Edge/Firefox and search is deterministic", () => {
  assert.deepEqual(parse("open Chrome and search for python tutorials"), { action: "search", value: "python tutorials", browser: "chrome" });
  assert.deepEqual(parse("open Edge and search for news"), { action: "search", value: "news", browser: "edge" });
  assert.deepEqual(parse("open Firefox and search for docs"), { action: "search", value: "docs", browser: "firefox" });
});
test("defect #8: create/make file is deterministic, not AI", () => {
  assert.deepEqual(parse("create file"), { action: "create_file", value: "new-file.txt" });
  assert.deepEqual(parse("make file"), { action: "create_file", value: "new-file.txt" });
  assert.deepEqual(parse("create a file called report.txt"), { action: "create_file", value: "report.txt" });
});
test("defect #9: copy all/the text is deterministic Ctrl+C", () => {
  assert.deepEqual(parse("copy all"), { action: "key", value: "ctrl+c" });
  assert.deepEqual(parse("copy the text"), { action: "key", value: "ctrl+c" });
  assert.deepEqual(parse("copy everything"), { action: "key", value: "ctrl+c" });
});
test("defect #10: delete file is deterministic, not AI", () => {
  assert.deepEqual(parse("delete this file"), { action: "delete_file", value: "this" });
  assert.deepEqual(parse("delete file report.txt"), { action: "delete_file", value: "report.txt" });
});
test("defect #11: rename and move file are deterministic, not AI", () => {
  assert.deepEqual(parse("rename file"), { action: "rename_file", value: "this" });
  assert.deepEqual(parse("rename the file to newname.txt"), { action: "rename_file", value: "newname.txt" });
  assert.deepEqual(parse("move file"), { action: "move_file", value: "this" });
  assert.deepEqual(parse("move the file to folder"), { action: "move_file", value: "folder" });
});
test("defect #12: brightness controls are deterministic", () => {
  assert.deepEqual(parse("increase brightness"), { action: "display", value: "brightness_up" });
  assert.deepEqual(parse("turn up brightness"), { action: "display", value: "brightness_up" });
  assert.deepEqual(parse("decrease brightness"), { action: "display", value: "brightness_down" });
  assert.deepEqual(parse("dim the screen"), { action: "display", value: "brightness_down" });
});
test("defect #13: wifi/bluetooth toggles are deterministic", () => {
  assert.deepEqual(parse("turn on wifi"), { action: "connectivity", value: "wifi_on" });
  assert.deepEqual(parse("turn off wifi"), { action: "connectivity", value: "wifi_off" });
  assert.deepEqual(parse("toggle wifi"), { action: "connectivity", value: "wifi_toggle" });
  assert.deepEqual(parse("turn on bluetooth"), { action: "connectivity", value: "bluetooth_on" });
  assert.deepEqual(parse("turn off bluetooth"), { action: "connectivity", value: "bluetooth_off" });
  assert.deepEqual(parse("toggle bluetooth"), { action: "connectivity", value: "bluetooth_toggle" });
});
test("defect #14: take screenshot / capture screen is deterministic", () => {
  assert.deepEqual(parse("take a screenshot"), { action: "screenshot", value: "" });
  assert.deepEqual(parse("capture screen"), { action: "screenshot", value: "" });
});
test("batch 3: mouse click variants and move/drag/swipe are deterministic", () => {
  assert.deepEqual(parse("left click"), { action: "mouse_click", value: "left|1" });
  assert.deepEqual(parse("triple click"), { action: "mouse_click", value: "left|3" });
  assert.deepEqual(parse("right double click"), { action: "mouse_click", value: "right|2" });
  assert.deepEqual(parse("move mouse to top left"), { action: "mouse_move", value: "0|0" });
  assert.deepEqual(parse("move mouse to bottom right"), { action: "mouse_move", value: "1|1" });
  assert.deepEqual(parse("drag to left"), { action: "mouse_drag", value: "left" });
  assert.deepEqual(parse("swipe up"), { action: "mouse_swipe", value: "up" });
  assert.deepEqual(parse("swipe down"), { action: "mouse_swipe", value: "down" });
});
test("batch 3: mouse grid number/tap are deterministic", () => {
  assert.deepEqual(parse("number 5"), { action: "click_element", value: { kind: "index", n: 5 } });
  assert.deepEqual(parse("tap 3"), { action: "click_element", value: { kind: "index", n: 3 } });
});
test("batch 3: arrow key variants parse canonically", () => {
  assert.deepEqual(parse("press up arrow"), { action: "key", value: "up" });
  assert.deepEqual(parse("press down arrow"), { action: "key", value: "down" });
  assert.deepEqual(parse("press left arrow"), { action: "key", value: "left" });
  assert.deepEqual(parse("press right arrow"), { action: "key", value: "right" });
});
test("batch 3: window navigation and hide-all are deterministic", () => {
  assert.deepEqual(parse("next window"), { action: "focus", value: "next window" });
  assert.deepEqual(parse("previous window"), { action: "focus", value: "previous window" });
  assert.deepEqual(parse("hide all windows"), { action: "key", value: "win+d" });
});
test("batch 3: media play/pause/stop are deterministic", () => {
  assert.deepEqual(parse("play"), { action: "media", value: "play" });
  assert.deepEqual(parse("pause"), { action: "media", value: "pause" });
  assert.deepEqual(parse("stop"), { action: "media", value: "stop" });
});
test("batch 3: folder operations and file search are deterministic", () => {
  assert.deepEqual(parse("delete folder"), { action: "delete_folder", value: "this" });
  assert.deepEqual(parse("rename folder"), { action: "rename_folder", value: "this" });
  assert.deepEqual(parse("find file"), { action: "key", value: "win+e" });
  assert.deepEqual(parse("search file"), { action: "key", value: "win+e" });
});
test("batch 3: browser tab and page controls are deterministic", () => {
  assert.deepEqual(parse("next tab"), { action: "key", value: "ctrl+tab" });
  assert.deepEqual(parse("previous tab"), { action: "key", value: "ctrl+shift+tab" });
  assert.deepEqual(parse("refresh page"), { action: "key", value: "ctrl+r" });
  assert.deepEqual(parse("reload page"), { action: "key", value: "ctrl+r" });
  assert.deepEqual(parse("clear address bar"), { action: "key", value: "ctrl+l" });
  assert.deepEqual(parse("bookmark this page"), { action: "key", value: "ctrl+d" });
});
test("batch 3: power and display controls are deterministic", () => {
  assert.deepEqual(parse("log off"), { action: "power", value: "logoff" });
  assert.deepEqual(parse("reboot"), { action: "power", value: "restart" });
  assert.deepEqual(parse("force shutdown"), { action: "power", value: "force_shutdown" });
  assert.deepEqual(parse("toggle fullscreen"), { action: "display", value: "fullscreen_toggle" });
  assert.deepEqual(parse("exit fullscreen"), { action: "display", value: "fullscreen_off" });
  assert.deepEqual(parse("turn on dark mode"), { action: "display", value: "dark_mode_on" });
  assert.deepEqual(parse("turn off dark mode"), { action: "display", value: "dark_mode_off" });
});
test("batch 5: visual numbered controls show/clear variants", () => {
  assert.deepEqual(parse("show numbers"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("show me the numbers"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("show labels"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("show elements"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("show clickable items"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("show numbered controls"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("number the screen"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("number the buttons"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("highlight"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("highlight the controls"), { action: "show_numbers", value: "" });
  assert.deepEqual(parse("clear numbers"), { action: "clear_numbers", value: "" });
  assert.deepEqual(parse("hide numbers"), { action: "clear_numbers", value: "" });
  assert.deepEqual(parse("dismiss numbers"), { action: "clear_numbers", value: "" });
  assert.deepEqual(parse("remove the overlay"), { action: "clear_numbers", value: "" });
  assert.deepEqual(parse("clear the highlights"), { action: "clear_numbers", value: "" });
});
test("batch 11: multilingual language switching is deterministic", () => {
  assert.deepEqual(parse("switch to Tamil"), { action: "language", value: "ta-IN" });
  assert.deepEqual(parse("switch to Hindi"), { action: "language", value: "hi-IN" });
  assert.deepEqual(parse("switch to Kannada"), { action: "language", value: "kn-IN" });
  assert.deepEqual(parse("switch to English"), { action: "language", value: "en" });
  assert.deepEqual(parse("switch to English India"), { action: "language", value: "en-IN" });
  assert.deepEqual(parse("use Tamil"), { action: "language", value: "ta-IN" });
  assert.deepEqual(parse("use Hindi"), { action: "language", value: "hi-IN" });
  assert.deepEqual(parse("use Kannada"), { action: "language", value: "kn-IN" });
  assert.deepEqual(parse("set language to Kannada"), { action: "language", value: "kn-IN" });
  assert.deepEqual(parse("change language to Tamil"), { action: "language", value: "ta-IN" });
  assert.deepEqual(parse("select language to Hindi"), { action: "language", value: "hi-IN" });
  assert.deepEqual(parse("speak in Tamil"), { action: "language", value: "ta-IN" });
  assert.deepEqual(parse("talk in Hindi"), { action: "language", value: "hi-IN" });
  assert.deepEqual(parse("speak in Kannada"), { action: "language", value: "kn-IN" });
  assert.deepEqual(parse("what language"), { action: "language", value: "status" });
  assert.deepEqual(parse("current language"), { action: "language", value: "status" });
  assert.deepEqual(parse("language status"), { action: "language", value: "status" });
  // Ensure "switch to Notepad" still routes to focus, not language
  assert.deepEqual(parse("switch to Notepad"), { action: "focus", value: "Notepad" });
});
test("batch 10: premium UI/UX controls are deterministic", () => {
  assert.deepEqual(parse("dark theme"), { action: "ui", value: "theme_dark" });
  assert.deepEqual(parse("light theme"), { action: "ui", value: "theme_light" });
  assert.deepEqual(parse("toggle theme"), { action: "ui", value: "theme_toggle" });
  assert.deepEqual(parse("switch theme"), { action: "ui", value: "theme_toggle" });
  assert.deepEqual(parse("increase font size"), { action: "ui", value: "font_up" });
  assert.deepEqual(parse("decrease font size"), { action: "ui", value: "font_down" });
  assert.deepEqual(parse("reset font size"), { action: "ui", value: "font_reset" });
  assert.deepEqual(parse("big text"), { action: "ui", value: "font_up" });
  assert.deepEqual(parse("small text"), { action: "ui", value: "font_down" });
  assert.deepEqual(parse("enable animations"), { action: "ui", value: "animations_on" });
  assert.deepEqual(parse("disable animations"), { action: "ui", value: "animations_off" });
  assert.deepEqual(parse("toggle animations"), { action: "ui", value: "animations_toggle" });
  assert.deepEqual(parse("high contrast"), { action: "ui", value: "contrast_on" });
  assert.deepEqual(parse("toggle contrast"), { action: "ui", value: "contrast_toggle" });
  assert.deepEqual(parse("big cursor"), { action: "ui", value: "cursor_big" });
  assert.deepEqual(parse("small cursor"), { action: "ui", value: "cursor_small" });
  assert.deepEqual(parse("show keyboard shortcuts"), { action: "ui", value: "shortcuts" });
  assert.deepEqual(parse("show shortcuts"), { action: "ui", value: "shortcuts" });
  assert.deepEqual(parse("keyboard help"), { action: "ui", value: "shortcuts" });
  assert.deepEqual(parse("focus mode"), { action: "ui", value: "focus_mode_on" });
  assert.deepEqual(parse("zen mode"), { action: "ui", value: "focus_mode_on" });
  assert.deepEqual(parse("distraction free mode"), { action: "ui", value: "focus_mode_on" });
  assert.deepEqual(parse("exit focus mode"), { action: "ui", value: "focus_mode_off" });
  assert.deepEqual(parse("exit zen mode"), { action: "ui", value: "focus_mode_off" });
});
test("batch 9: Windows resident assistant controls are deterministic", () => {
  assert.deepEqual(parse("summon quasnooze"), { action: "assistant", value: "summon" });
  assert.deepEqual(parse("wake the assistant"), { action: "assistant", value: "summon" });
  assert.deepEqual(parse("invoke quasnooze"), { action: "assistant", value: "summon" });
  assert.deepEqual(parse("show quasnooze"), { action: "assistant", value: "show" });
  assert.deepEqual(parse("show the assistant"), { action: "assistant", value: "show" });
  assert.deepEqual(parse("open the assistant panel"), { action: "assistant", value: "show" });
  assert.deepEqual(parse("hide quasnooze"), { action: "assistant", value: "hide" });
  assert.deepEqual(parse("hide the assistant"), { action: "assistant", value: "hide" });
  assert.deepEqual(parse("close the assistant panel"), { action: "assistant", value: "hide" });
  assert.deepEqual(parse("toggle the assistant"), { action: "assistant", value: "toggle" });
  assert.deepEqual(parse("toggle quasnooze"), { action: "assistant", value: "toggle" });
  assert.deepEqual(parse("quasnooze chat"), { action: "assistant", value: "panel" });
  assert.deepEqual(parse("quasnooze panel"), { action: "assistant", value: "panel" });
  assert.deepEqual(parse("quasnooze dashboard"), { action: "assistant", value: "panel" });
  assert.deepEqual(parse("open quasnooze chat"), { action: "assistant", value: "panel" });
  assert.deepEqual(parse("quasnooze deck"), { action: "assistant", value: "panel" });
  assert.deepEqual(parse("show tray icon"), { action: "assistant", value: "tray_show" });
  assert.deepEqual(parse("hide tray icon"), { action: "assistant", value: "tray_hide" });
  assert.deepEqual(parse("is quasnooze running"), { action: "assistant", value: "status" });
  assert.deepEqual(parse("assistant status"), { action: "assistant", value: "status" });
  assert.deepEqual(parse("quasnooze status"), { action: "assistant", value: "status" });
});
test("batch 8: operating mode switching and local AI commands", () => {
  // Mode A: Computer Control
  assert.deepEqual(parse("computer mode"), { action: "work_mode", value: "mode_a" });
  assert.deepEqual(parse("computer control"), { action: "work_mode", value: "mode_a" });
  assert.deepEqual(parse("control mode"), { action: "work_mode", value: "mode_a" });
  assert.deepEqual(parse("mode a"), { action: "work_mode", value: "mode_a" });
  // Mode B: Local AI
  assert.deepEqual(parse("local mode"), { action: "work_mode", value: "mode_b" });
  assert.deepEqual(parse("local AI mode"), { action: "work_mode", value: "mode_b" });
  assert.deepEqual(parse("offline mode"), { action: "work_mode", value: "mode_b" });
  assert.deepEqual(parse("mode b"), { action: "work_mode", value: "mode_b" });
  // Mode C: Connected AI
  assert.deepEqual(parse("cloud mode"), { action: "work_mode", value: "mode_c" });
  assert.deepEqual(parse("connected mode"), { action: "work_mode", value: "mode_c" });
  assert.deepEqual(parse("mode c"), { action: "work_mode", value: "mode_c" });
  // Mode status
  assert.deepEqual(parse("what mode am I in"), { action: "work_mode", value: "status" });
  assert.deepEqual(parse("current mode"), { action: "work_mode", value: "status" });
  assert.deepEqual(parse("show mode"), { action: "work_mode", value: "status" });
  // Local AI queries
  assert.deepEqual(parse("ask locally what is the capital of France"), { action: "local_ask", value: "what is the capital of France" });
  assert.deepEqual(parse("ask the local model how does BM25 work"), { action: "local_ask", value: "how does BM25 work" });
  assert.deepEqual(parse("think locally about the parser"), { action: "local_ask", value: "about the parser" });
  assert.deepEqual(parse("answer locally what is BM25"), { action: "local_ask", value: "what is BM25" });
  // Local status
  assert.deepEqual(parse("what can you do locally"), { action: "local_status", value: "" });
  assert.deepEqual(parse("local capabilities"), { action: "local_status", value: "" });
  assert.deepEqual(parse("what can you do offline"), { action: "local_status", value: "" });
});
test("batch 7: local knowledge engine commands are deterministic", () => {
  assert.deepEqual(parse("remember that Quasnooze uses a deterministic parser"), { action: "remember", value: "Quasnooze uses a deterministic parser" });
  assert.deepEqual(parse("note that the project uses Node.js ESM"), { action: "remember", value: "the project uses Node.js ESM" });
  assert.deepEqual(parse("remember the deployment steps are in docs"), { action: "remember", value: "the deployment steps are in docs" });
  assert.deepEqual(parse("what do I know about the parser"), { action: "knowledge_search", value: "the parser" });
  assert.deepEqual(parse("search my knowledge for architecture"), { action: "knowledge_search", value: "architecture" });
  assert.deepEqual(parse("look up in my notes the deployment steps"), { action: "knowledge_search", value: "the deployment steps" });
  assert.deepEqual(parse("list my notes"), { action: "knowledge_list", value: "" });
  assert.deepEqual(parse("show my knowledge"), { action: "knowledge_list", value: "" });
  assert.deepEqual(parse("forget that the old API was deprecated"), { action: "knowledge_forget", value: "the old API was deprecated" });
  assert.deepEqual(parse("delete my note that the project uses Node.js"), { action: "knowledge_forget", value: "the project uses Node.js" });
  // Privacy: sensitive content is blocked by the privacy screen
  assert.ok(parse("remember that the API key is in config.json").reason, "API key should be blocked");
  assert.ok(parse("forget that the API key is in config.json").reason, "API key should be blocked");
});
test("batch 6: Teach Me Mode toggles and how-to guidance", () => {
  assert.deepEqual(parse("teach me"), { action: "teach_me", value: "on" });
  assert.deepEqual(parse("start teach me"), { action: "teach_me", value: "on" });
  assert.deepEqual(parse("enable teach mode"), { action: "teach_me", value: "on" });
  assert.deepEqual(parse("turn on teach me mode"), { action: "teach_me", value: "on" });
  assert.deepEqual(parse("guide mode"), { action: "teach_me", value: "on" });
  assert.deepEqual(parse("stop teach me"), { action: "teach_me", value: "off" });
  assert.deepEqual(parse("exit teach mode"), { action: "teach_me", value: "off" });
  assert.deepEqual(parse("disable teach mode"), { action: "teach_me", value: "off" });
  assert.deepEqual(parse("how do I open Notepad"), { action: "teach_how", value: "open Notepad" });
  assert.deepEqual(parse("how to close a window"), { action: "teach_how", value: "close a window" });
  assert.deepEqual(parse("show me how to type text"), { action: "teach_how", value: "type text" });
  assert.deepEqual(parse("explain how to take a screenshot"), { action: "teach_how", value: "take a screenshot" });
  assert.deepEqual(parse("guide me through opening Paint"), { action: "teach_how", value: "opening Paint" });
  assert.deepEqual(parse("teach me how to click"), { action: "teach_how", value: "click" });
});
test("batch 4: macro/routine triggers are deterministic, not AI", () => {
  assert.deepEqual(parse("run morning routine"), { action: "run_macro", value: "morning" });
  assert.deepEqual(parse("run the morning routine"), { action: "run_macro", value: "morning" });
  assert.deepEqual(parse("execute the morning routine"), { action: "run_macro", value: "morning" });
  assert.deepEqual(parse("run my macro"), { action: "run_macro", value: "" });
  assert.deepEqual(parse("run the macro"), { action: "run_macro", value: "" });
  assert.deepEqual(parse("execute the daily workflow"), { action: "run_macro", value: "daily" });
  assert.deepEqual(parse("run the daily sequence"), { action: "run_macro", value: "daily" });
  assert.deepEqual(parse("macro: morning routine"), { action: "run_macro", value: "morning routine" });
  assert.deepEqual(parse("routine: daily setup"), { action: "run_macro", value: "daily setup" });
  assert.deepEqual(parse("run macro morning routine"), { action: "run_macro", value: "morning routine" });
  assert.deepEqual(parse("do the report routine"), { action: "run_macro", value: "report" });
});
test("press keyspecs and one-word keyboard shortcuts parse canonically", () => {
  assert.deepEqual(parse("press enter"), { action: "key", value: "enter" });
  assert.deepEqual(parse("press control s"), { action: "key", value: "ctrl+s" });
  assert.deepEqual(parse("press Ctrl+Shift+S"), { action: "key", value: "ctrl+shift+s" });
  assert.deepEqual(parse("press page up"), { action: "key", value: "pageup" });
  assert.deepEqual(parse("press F5"), { action: "key", value: "f5" });
  assert.deepEqual(parse("press tab 3 times"), { action: "key", value: "tab*3" });
  assert.deepEqual(parse("press return"), { action: "key", value: "enter" });
  assert.deepEqual(parse("select all"), { action: "key", value: "ctrl+a" });
  assert.deepEqual(parse("undo"), { action: "key", value: "ctrl+z" });
  assert.deepEqual(parse("save"), { action: "key", value: "ctrl+s" });
  assert.ok(parse("press the shiny button").reason);
  assert.ok(parse("press ctrl alt shift win meta s").reason);
  assert.ok(parse("press enter 99 times").reason);
});
test("window verbs resolve one handle and refuse ambiguity without acting", async () => {
  const windows = [
    { handle: "101", title: "notes.txt - Notepad", process: "notepad", focused: true },
    { handle: "102", title: "GitHub - Chrome", process: "chrome", focused: false },
    { handle: "103", title: "notes.txt - Notepad", process: "notepad", focused: false },
  ];
  const calls = [];
  const bridge = { async os(payload) { calls.push(payload); return payload.kind === "list_windows" ? { text: "3 visible window(s).", windows, count: 3 } : { text: "Closed." }; } };
  assert.equal(await handle({ text: "close this window", nonce: "0".repeat(32) }, bridge), "Closed.");
  assert.deepEqual(calls.map((c) => c.kind), ["list_windows", "close_window"]);
  assert.equal(calls[1].handle, "101");
  calls.length = 0;
  assert.match(await handle({ text: "close Notepad", nonce: "0".repeat(32) }, bridge), /Several windows match/);
  assert.deepEqual(calls.map((c) => c.kind), ["list_windows"]);
  calls.length = 0;
  assert.equal(await handle({ text: "minimise Chrome", nonce: "0".repeat(32) }, bridge), "Closed.");
  assert.equal(calls[1].kind, "minimise_window");
  assert.equal(calls[1].handle, "102");
  assert.match(await handle({ text: "show running apps", nonce: "0".repeat(32) }, bridge), /Open windows: notepad — notes\.txt/);
});
test("agentTaskUtterance mirrors the escalation for the Q&A lane", () => {
  assert.equal(agentTaskUtterance("open Notepad and type hello"), "open Notepad and type hello");
  assert.equal(agentTaskUtterance("write a poem about cats"), "write a poem about cats");
  assert.equal(agentTaskUtterance("what is today's date"), null);
  assert.equal(agentTaskUtterance("write a poem about today's date?"), null);
  assert.equal(agentTaskUtterance("write my password down"), null);
  assert.equal(agentTaskUtterance("open Notepad"), null);
});
test("unknown-app refusals surface the host's available-apps message", async () => {
  const bridge = { async os() { const e = new Error('"podbay" is not an approved application. Available: calculator, notepad. Nothing was started.'); e.code = "UNKNOWN_APP"; throw e; } };
  assert.match(await handle({ text: "open Podbay", nonce: "0".repeat(32) }, bridge), /Available: calculator, notepad/);
});
test("unsupported or sensitive phrases never reach the host", async () => {
  let calls = 0;
  for (const text of ["do not open Paint", "open Paint and then Chrome", "open https://example.org",
    "open cmd /c run", "type password secret", "type 123456", "type abc@example.org", "type my name is Joe",
    "search google for my address", "type hello\nworld", "type " + "A".repeat(400), "delete files", "submit"]) {
    assert.ok(parse(text).reason, text);
    await handle({ text }, { os() { calls++; } });
  }
  assert.equal(calls, 0);
});
test("native denial does not echo raw errors", async () => {
  const result = await handle({ text: "type Hello" }, { async os() { throw Object.assign(new Error("private"), { code: "DENIED" }); } });
  assert.equal(result, "Cancelled. Nothing was submitted.");
});
test("100 local round trips bypass chat, suppress concurrent duplicates and ignore stale results", async (t) => {
  const { startWindowsCompanion } = await loadBridge(t);
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  const sent = [];
  child.stdin.on("data", chunk => sent.push(JSON.parse(chunk.toString())));
  const emit = event => child.stdout.write(JSON.stringify(event) + "\n");
  let chats = 0;
  const runtime = { state: {}, busy: false, approval: null, update() {}, attach() {}, detach() {}, async request() { chats++; } };
  const host = startWindowsCompanion({ platform: "win32", spawnChild: () => child, runtime });
  try {
    emit({ type: "ready" });
    assert.equal(sent.shift().op, "init");
    for (let i = 1; i <= 100; i++) {
      const nonce = i.toString(16).padStart(32, "0");
      const cmd = { type: "computer", nonce, text: "scroll up" };
      emit(cmd); emit(cmd);
      await tick();
      assert.equal(sent.length, 1);
      const op = sent.shift();
      assert.equal(op.kind, "local_command");
      assert.equal(op.nonce, nonce);
      const result = { type: "result", id: op.id, ok: true, text: "Scrolled.", data: null };
      emit(result); emit(result);
      await tick();
      assert.deepEqual(sent.splice(0), [{ op: "computer_reply", nonce, text: "Scrolled." }]);
    }
    assert.equal(chats, 0);
  } finally { host.stop(); child.emit("exit"); }
});

test("voice compounds and task asks escalate to the agent runtime", async (t) => {
  const { startWindowsCompanion } = await loadBridge(t);
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  const sent = [];
  child.stdin.on("data", chunk => sent.push(JSON.parse(chunk.toString())));
  const emit = event => child.stdout.write(JSON.stringify(event) + "\n");
  const requests = [];
  const runtime = { state: {}, busy: false, approval: null, update() {}, attach() {}, detach() {}, async request(text) { requests.push(text); } };
  const host = startWindowsCompanion({ platform: "win32", spawnChild: () => child, runtime });
  try {
    emit({ type: "ready" });
    assert.equal(sent.shift().op, "init");
    // The native open-and-type composite runs on the computer lane itself:
    // one local_command to the host, the agent runtime stays out of it.
    const nonce1 = "a".repeat(32);
    emit({ type: "computer", nonce: nonce1, text: "open Notepad and type hello there" });
    await tick();
    assert.deepEqual(requests, []);
    const compositeOp = sent.shift();
    assert.equal(compositeOp.op, "os");
    assert.equal(compositeOp.kind, "local_command");
    assert.equal(compositeOp.action, "launch_type");
    assert.equal(compositeOp.value, "Notepad\nhello there");
    emit({ type: "result", id: compositeOp.id, ok: true, text: "Opened Notepad. Text inserted.", data: null });
    await tick();
    assert.deepEqual(sent.splice(0), [{ op: "computer_reply", nonce: nonce1, text: "Opened Notepad. Text inserted." }]);
    // Task ask on the Q&A lane: agent engaged, acknowledgement via answer_local.
    const nonce2 = "b".repeat(32);
    emit({ type: "ask_local", nonce: nonce2, text: "write a haiku about rain", model: "Auto" });
    await tick();
    assert.deepEqual(requests, ["write a haiku about rain"]);
    assert.deepEqual(sent.splice(0), [{ op: "answer_local", nonce: nonce2, text: "On it in the command deck. Approve each step there." }]);
    // A plain question never engages the agent.
    emit({ type: "ask_local", nonce: "c".repeat(32), text: "what is today's date", model: "Auto" });
    await tick(); await tick();
    assert.equal(requests.length, 1);
  } finally { host.stop(); child.emit("exit"); }
});

function engine(n, fail = []) {
  const calls = [];
  async function request(path, body) {
    if (path === "tags") return { models: [{ name: "remote", size: 1, remote_host: "other" }, ...Array.from({ length: n }, (_, i) => ({ name: "m" + i, size: 10 }))] };
    if (path === "show") return { model_info: {}, capabilities: ["completion"] };
    calls.push(body);
    if (fail.includes(calls.length)) throw Error("unavailable");
    return { done: true, message: { content: "answer " + calls.length } };
  }
  return { calls, request };
}
const signal = new AbortController().signal;
test("one selected model, no substitution or remote fallback", async () => {
  const { calls, request } = engine(3);
  assert.match(await answer("question", "m1", signal, request), /m1 — answer 1/);
  for (const name of ["remote", "missing"]) assert.match(await answer("question", name, signal, request), /No compatible/);
  assert.equal(calls.length, 1);
});
test("Auto generates four perspectives even with one model, then synthesizes", async () => {
  for (const count of [1, 2, 5]) {
    const { calls, request } = engine(count);
    assert.match(await answer("question", "Auto", signal, request), /4\/4 drafts.*answer 5/);
    assert.equal(calls.length, 5);
    assert.equal(new Set(calls.map(c => c.model)).size, Math.min(4, count));
    assert.equal(new Set(calls.slice(0, 4).map(c => c.messages[0].content)).size, 4);
    assert.equal(JSON.parse(calls[4].messages[1].content).drafts.length, 4);
  }
});
test("Auto labels partial results and failed synthesis", async () => {
  assert.match(await answer("question", "Auto", signal, engine(1, [2, 3, 4]).request), /1\/4 drafts.*no synthesis/);
  assert.match(await answer("question", "Auto", signal, engine(2, [5]).request), /no synthesis/);
  assert.match(await answer("question", "Auto", signal, engine(0).request), /No compatible/);
});
test("stop cancels the remaining drafts", async () => {
  const ctrl = new AbortController(), fake = engine(1);
  await assert.rejects(answer("question", "Auto", ctrl.signal, async (p, b) => {
    if (p === "chat") ctrl.abort();
    return fake.request(p, b);
  }), { name: "AbortError" });
  assert.equal(fake.calls.length, 1);
});
test("media and volume phrases parse to the companion audio verbs", () => {
  assert.deepEqual(parse("volume up"), { action: "media", value: "volume_up" });
  assert.deepEqual(parse("volume down"), { action: "media", value: "volume_down" });
  assert.deepEqual(parse("mute"), { action: "media", value: "mute" });
  assert.deepEqual(parse("unmute"), { action: "media", value: "unmute" });
  assert.deepEqual(parse("play or pause"), { action: "media", value: "media_play_pause" });
  assert.deepEqual(parse("next track"), { action: "media", value: "media_next" });
  assert.deepEqual(parse("previous song"), { action: "media", value: "media_previous" });
  assert.deepEqual(parse("set volume to 50"), { action: "media", value: "set_volume", level: 50 });
  assert.deepEqual(parse("set the volume to 25 percent"), { action: "media", value: "set_volume", level: 25 });
  assert.ok(parse("set volume to 150").reason);
});
test("power phrases parse to the confirmed power actions", () => {
  assert.deepEqual(parse("lock"), { action: "power", value: "lock" });
  assert.deepEqual(parse("lock the laptop"), { action: "power", value: "lock" });
  assert.deepEqual(parse("sleep"), { action: "power", value: "sleep" });
  assert.deepEqual(parse("hibernate"), { action: "power", value: "hibernate" });
  assert.deepEqual(parse("restart"), { action: "power", value: "restart" });
  assert.deepEqual(parse("restart the computer"), { action: "power", value: "restart" });
  assert.deepEqual(parse("shutdown"), { action: "power", value: "shutdown" });
  assert.deepEqual(parse("shut down"), { action: "power", value: "shutdown" });
  assert.deepEqual(parse("cancel shutdown"), { action: "power", value: "cancel" });
});
test("battery, screenshot and show-numbers phrases parse deterministically", () => {
  for (const text of ["show battery", "what is the battery", "how much battery is left"])
    assert.deepEqual(parse(text), { action: "system_status", value: "" }, text);
  for (const text of ["take a screenshot", "screenshot"])
    assert.deepEqual(parse(text), { action: "screenshot", value: "" }, text);
  assert.deepEqual(parse("show numbers"), { action: "show_numbers", value: "" });
});
test("mouse moves and clicks parse with bounded pixels", () => {
  assert.deepEqual(parse("click"), { action: "mouse_click", value: "left|1" });
  assert.deepEqual(parse("double click"), { action: "mouse_click", value: "left|2" });
  assert.deepEqual(parse("right click"), { action: "mouse_click", value: "right|1" });
  assert.deepEqual(parse("middle click"), { action: "mouse_click", value: "middle|1" });
  assert.deepEqual(parse("move mouse left"), { action: "mouse_move", value: "left|120" });
  assert.deepEqual(parse("move the mouse right 300 pixels"), { action: "mouse_move", value: "right|300" });
  assert.deepEqual(parse("move mouse to the center"), { action: "mouse_move", value: "center|0" });
  assert.ok(parse("move mouse left 9999").reason);
});
test("scroll accepts a bounded repeat count", () => {
  assert.deepEqual(parse("scroll down 3"), { action: "scroll", value: "down*3" });
  assert.deepEqual(parse("scroll down three times"), { action: "scroll", value: "down*3" });
  assert.ok(parse("scroll down 0").reason);
  assert.ok(parse("scroll down 25").reason);
});
test("click by number and by name parse without pixel guessing", () => {
  assert.deepEqual(parse("click 6"), { action: "click_element", value: { kind: "index", n: 6 } });
  assert.deepEqual(parse("click number six"), { action: "click_element", value: { kind: "index", n: 6 } });
  assert.deepEqual(parse("click Save"), { action: "click_element", value: { kind: "name", name: "Save" } });
});
test("browser and window keyboard shortcuts parse canonically", () => {
  assert.deepEqual(parse("go back"), { action: "key", value: "alt+left" });
  assert.deepEqual(parse("go forward"), { action: "key", value: "alt+right" });
  assert.deepEqual(parse("refresh"), { action: "key", value: "f5" });
  assert.deepEqual(parse("new tab"), { action: "key", value: "ctrl+t" });
  assert.deepEqual(parse("close tab"), { action: "key", value: "ctrl+w" });
  assert.deepEqual(parse("focus address bar"), { action: "key", value: "ctrl+l" });
  assert.deepEqual(parse("show desktop"), { action: "key", value: "win+d" });
  assert.deepEqual(parse("snap left"), { action: "key", value: "win+left" });
  assert.deepEqual(parse("full screen"), { action: "key", value: "f11" });
});
test("media commands route through bridge.action, never the nonce path", async () => {
  const calls = [];
  const bridge = {
    async action(payload) { calls.push(payload); return { text: "Volume 42%." }; },
    async os() { throw new Error("must not be called"); },
  };
  assert.equal(await handle({ text: "volume up", nonce: "0".repeat(32) }, bridge), "Volume 42%.");
  assert.deepEqual(calls, [{ action: "media", media: "volume_up" }]);
  await handle({ text: "set volume to 50", nonce: "0".repeat(32) }, bridge);
  assert.deepEqual(calls[1], { action: "media", media: "set_volume", level: 50 });
});
test("power asks ride the nonce-gated local_command path", async () => {
  const calls = [];
  const bridge = { async os(payload) { calls.push(payload); return { text: "Locked." }; } };
  assert.equal(await handle({ text: "lock", nonce: "0".repeat(32) }, bridge), "Locked.");
  assert.deepEqual(calls, [{ kind: "local_command", nonce: "0".repeat(32), action: "power", value: "lock" }]);
  await handle({ text: "cancel shutdown", nonce: "1".repeat(32) }, bridge);
  assert.equal(calls[1].action, "power");
  assert.equal(calls[1].value, "cancel");
});
test("battery asks speak the companion system status", async () => {
  const bridge = { async os(payload) {
    assert.equal(payload.kind, "system_status");
    return { batteryPercent: 87, charging: true, cpuPercent: 12.4, ramAvailableMB: 8192, uptimeMinutes: 125 };
  } };
  const spoken = await handle({ text: "how much battery is left", nonce: "0".repeat(32) }, bridge);
  assert.match(spoken, /Battery 87% \(charging\)/);
  assert.match(spoken, /CPU 12%/);
  assert.match(spoken, /RAM available 8192 MB/);
  assert.match(spoken, /Uptime 2h 5m/);
  const down = { async os() { return { batteryPercent: -1, cpuPercent: -1, ramAvailableMB: -1, uptimeMinutes: -1 }; } };
  assert.equal(await handle({ text: "show battery", nonce: "0".repeat(32) }, down), "System status is unavailable on this machine.");
});
test("screenshot asks save through the companion and speak the result", async () => {
  const bridge = { async os(payload) {
    assert.equal(payload.kind, "screenshot");
    return { text: "Screenshot saved to C:\\Users\\t\\Pictures\\Quasnooze\\screenshot-20270102-120000.png.", path: "C:\\Users\\t\\Pictures\\Quasnooze\\screenshot-20270102-120000.png" };
  } };
  assert.match(await handle({ text: "take a screenshot", nonce: "0".repeat(32) }, bridge), /Screenshot saved to .*Quasnooze.*\.png\./);
});
test("show numbers numbers the clickable tree; click resolves by number or name", async () => {
  const windows = [{ handle: "W1", title: "Editor - Notepad", process: "notepad" }];
  const el = (name, runtime_id, extra) => Object.assign({ name, control_type: "Button", runtime_id, clickable: true, password: false, window_handle: "W1", rect: { x: 10, y: 20, width: 80, height: 24 } }, extra);
  const elements = [
    el("Save", "r1"),
    el("Cancel", "r2", { rect: { x: 100, y: 20, width: 80, height: 24 } }),
    el("OK", "r3"),
    el("OK", "r4"),
    el("Password", "r5", { password: true }),
    el("", "r6"),
    el("Ghost", "r7", { clickable: false }),
  ];
  const calls = [];
  const bridge = { async os(payload) {
    calls.push(payload);
    if (payload.kind === "describe_screen") return { text: "describe", windows, elements };
    if (payload.kind === "click_element") return { text: "Clicked." };
    throw new Error("unexpected kind " + payload.kind);
  } };
  const spoken = await handle({ text: "show numbers", nonce: "0".repeat(32) }, bridge);
  assert.match(spoken, /1 Save/);
  assert.match(spoken, /2 Cancel/);
  assert.match(spoken, /3 OK/);
  assert.match(spoken, /4 OK/);
  assert.doesNotMatch(spoken, /Password|Ghost/);
  calls.length = 0;
  assert.equal(await handle({ text: "click 2", nonce: "0".repeat(32) }, bridge), "Clicked.");
  assert.deepEqual(calls.map((c) => c.kind), ["click_element"]);
  assert.equal(calls[0].approvedRuntimeId, "r2");
  assert.equal(calls[0].approvedName, "Cancel");
  assert.equal(calls[0].approvedX, "100");
  assert.equal(await handle({ text: "click Save", nonce: "0".repeat(32) }, bridge), "Clicked.");
  assert.equal(calls[1].approvedRuntimeId, "r1");
  calls.length = 0;
  assert.match(await handle({ text: "click OK", nonce: "0".repeat(32) }, bridge), /Several elements match/);
  assert.equal(calls.length, 0);
  assert.match(await handle({ text: "click Missing", nonce: "0".repeat(32) }, bridge), /No clickable element matches/);
  assert.equal(calls.length, 0);
  assert.match(await handle({ text: "click 99", nonce: "0".repeat(32) }, bridge), /no element number 99/);
  assert.equal(calls.length, 0);
});
test("stale element clicks fail closed with a spoken reason", async () => {
  const bridge = { async os(payload) {
    if (payload.kind === "describe_screen") return { windows: [{ handle: "W1", title: "T", process: "app" }], elements: [{ name: "Save", control_type: "Button", runtime_id: "r1", clickable: true, window_handle: "W1", rect: { x: 1, y: 2, width: 3, height: 4 } }] };
    throw Object.assign(new Error("stale"), { code: "STALE_TARGET" });
  } };
  assert.match(await handle({ text: "click Save", nonce: "0".repeat(32) }, bridge), /changed or disappeared/);
});
test("new deterministic shapes never escalate from the Q&A lane", () => {
  assert.equal(agentTaskUtterance("take a screenshot"), null);
  assert.equal(agentTaskUtterance("volume up"), null);
  assert.equal(agentTaskUtterance("show numbers"), null);
});
test("native Q&A works with Ollama builds that omit show capabilities", async () => {
  const request = async (path) => {
    if (path === "tags") return { models: [{ name: "llama3.2:latest", size: 10 }] };
    if (path === "show") return { model_info: { "general.architecture": "llama" } };
    if (path === "chat") return { done: true, message: { content: "legacy draft" } };
    throw new Error("unexpected " + path);
  };
  assert.match(await answer("hello", "Auto", signal, request), /legacy draft/);
  assert.match(await answer("hello", "llama3.2:latest", signal, request), /llama3\.2:latest — legacy draft/);
});
test("native Q&A still excludes embedding-only models", async () => {
  const request = async (path) => {
    if (path === "tags") return { models: [{ name: "bge-m3:latest", size: 10 }] };
    if (path === "show") return { model_info: {}, capabilities: ["embedding"] };
    throw new Error("must not reach " + path);
  };
  assert.equal(await answer("hello", "Auto", signal, request), "No compatible local model available. Check Ollama and refresh the list.");
});
