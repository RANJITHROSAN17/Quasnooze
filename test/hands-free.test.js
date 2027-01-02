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
