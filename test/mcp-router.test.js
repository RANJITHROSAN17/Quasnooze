/**
 * mcp-router.test.js — task-scoped MCP visibility (issue #156).
 *
 * Scoped mode is an owner-approved allowlist over the stdio MCP registry:
 * filtered server/tools are absent from what the model is offered, the same
 * allowlist is re-checked at dispatch, every scoped call is dangerous even
 * for a legacy-trusted server, and unattended runs never reach one.
 *
 * Deterministic throughout: in-process stub clients for the router, one
 * live fake-MCP-server wire test, and the mock-brain HTTP harness (same
 * pattern as agent.test.js) for the approval/unattended agent behaviour.
 * No network, cloud, or microphone.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "test-fixtures", "fake-mcp-server.js");

// Environment must be set before importing any module that reads config.
process.env.PINCH_WORKSPACE = mkdtempSync(join(tmpdir(), "pinch-mcp-router-"));
process.env.PINCH_DATA = mkdtempSync(join(tmpdir(), "pinch-mcp-router-data-"));
process.env.LLM_PROVIDER = "mock";
// Deliberately true: scoped MCP must still prompt the originating session.
// The agent denial test below pins that auto-approve cannot bypass it.
process.env.PINCH_AUTO_APPROVE = "true";
process.env.PINCH_MCP_SCOPE = "files=read_file";

// Mock brain: a consume-once override lets each agent test script exactly
// one tool call (including calls the model was never offered).
let nextReply = null;
const modelServer = createServer(async (req, res) => {
  if (req.url === "/api/tags") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ models: [{ name: "fast:latest" }] }));
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  let message;
  if (nextReply) {
    message = nextReply;
    nextReply = null;
  } else {
    message = { content: "done" };
  }
  if (req.url === "/api/chat") {
    res.setHeader("content-type", body.stream ? "application/x-ndjson" : "application/json");
    return res.end(JSON.stringify({ message, done: true }) + (body.stream ? "\n" : ""));
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ choices: [{ message }] }));
});
await new Promise((r) => modelServer.listen(0, "127.0.0.1", r));
process.env.OLLAMA_URL = `http://127.0.0.1:${modelServer.address().port}`;
process.env.OPENAI_BASE_URL = `${process.env.OLLAMA_URL}/v1`;
process.env.OPENAI_API_KEY = "test-model-key";
after(async () => { modelServer.closeAllConnections(); await new Promise((r) => modelServer.close(r)); });

const {
  buildMcpScope, parseMcpScopeSpec, resolveMcpCall, scopedMcpTools,
  McpScopeError, MCP_ROUTER_LIMITS, fqMcpName,
} = await import("../src/mcp/router.js");
const { startMcpTools } = await import("../src/mcp.js");
const { config } = await import("../src/config.js");
const { registerTool } = await import("../src/tools.js");
const { runAgent, answerApproval } = await import("../src/agent.js");

before(async () => {
  const { brain } = await import("../src/brain.js");
  brain.resetModel();
  await brain.setModel({ provider: "ollama", model: "fast:latest" });
});

/* ───────────────────────────── fixtures ───────────────────────────── */

function stubClient(name, { output = "stub-output", failWith = null } = {}) {
  return {
    name,
    calls: [],
    async callTool(tool, args) {
      this.calls.push({ tool, args });
      if (failWith) throw new Error(failWith);
      return { ok: true, output };
    },
  };
}

const SCHEMA = { type: "object", properties: { path: { type: "string" } }, required: ["path"] };

function inventory() {
  return [
    {
      name: "files", trusted: true, tools: [
        { name: "read_file", description: "Read a file", inputSchema: SCHEMA },
        { name: "delete_file", description: "Delete a file", inputSchema: SCHEMA },
      ],
    },
    {
      name: "docs", trusted: false, tools: [
        { name: "search", description: "Search docs", inputSchema: { type: "object", properties: { q: { type: "string" } } } },
      ],
    },
  ];
}

function throwsCode(fn, code) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof McpScopeError, `expected McpScopeError, got ${err}`);
    assert.equal(err.code, code);
    assert.ok(err.message.length <= MCP_ROUTER_LIMITS.maxMessageChars, "error message must be bounded");
    return err;
  }
  assert.fail(`expected McpScopeError(${code})`);
}

/* ─────────────────────────── spec parsing ─────────────────────────── */

test("mcp-router: scope spec parses server=tool lists, wildcards and bare servers", () => {
  const { allow, problems } = parseMcpScopeSpec("files=read_file, list_dir;docs=*;bare");
  assert.deepEqual([...allow.get("files")].sort(), ["list_dir", "read_file"]);
  assert.equal(allow.get("docs"), "*");
  assert.equal(allow.get("bare"), "*");
  assert.deepEqual(problems, []);
});

test("mcp-router: malformed spec entries are bounded problems, not throws", () => {
  const { allow, problems } = parseMcpScopeSpec("bad name=x;files=../escape,read_file;noequals=");
  assert.ok(!allow.has("bad name"));
  assert.deepEqual([...allow.get("files")], ["read_file"]);
  const codes = problems.map((p) => p.code);
  assert.ok(codes.includes("invalid-spec-entry"), codes.join(","));
  assert.ok(codes.includes("invalid-spec-tool"), codes.join(","));
});

test("mcp-router: PINCH_MCP_SCOPE reaches config", () => {
  assert.equal(config.mcpScopeSpec, "files=read_file");
});

/* ─────────────────────────── scope building ───────────────────────── */

test("mcp-router: only owner-approved server/tools enter the scope", () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });
  assert.deepEqual([...scope.tools.keys()], ["mcp__files__read_file"]);
  assert.ok(scope.servers.has("files"));
  assert.ok(!scope.servers.has("docs"), "unapproved server must be absent, not hidden");
});

test("mcp-router: wildcard approves every tool a server offers", () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=*;docs=search" });
  assert.deepEqual(
    [...scope.tools.keys()].sort(),
    ["mcp__docs__search", "mcp__files__delete_file", "mcp__files__read_file"],
  );
});

test("mcp-router: missing spec fails closed with an empty scope", () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: null });
  assert.equal(scope.tools.size, 0);
  assert.ok(scope.problems.some((p) => p.code === "scope-spec-missing"));
  assert.deepEqual(scopedMcpTools(scope, { clients: new Map() }), []);
});

test("mcp-router: spec entries matching nothing started are reported", () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file,ghost_tool;ghost=*" });
  const codes = scope.problems.map((p) => p.code);
  assert.ok(codes.includes("tool-not-offered"), codes.join(","));
  assert.ok(codes.includes("server-not-started"), codes.join(","));
  assert.ok(scope.tools.has("mcp__files__read_file"), "the real approval still applies");
});

test("mcp-router: malformed and oversized schemas are excluded with bounded problems", () => {
  const inv = [{
    name: "srv", trusted: false, tools: [
      { name: "good", description: "fine", inputSchema: SCHEMA },
      { name: "str", description: "schema is a string", inputSchema: "nope" },
      { name: "nul", description: "schema is null", inputSchema: null },
      { name: "wrongtype", description: "not an object schema", inputSchema: { type: "string" } },
      { name: "badprops", description: "properties is a string", inputSchema: { type: "object", properties: "x" } },
      { name: "huge", description: "oversized", inputSchema: { type: "object", properties: { pad: { type: "string", default: "x".repeat(20_000) } } } },
    ],
  }];
  const scope = buildMcpScope({ inventory: inv, spec: "srv=*" });
  assert.deepEqual([...scope.tools.keys()], ["mcp__srv__good"]);
  const codes = scope.problems.map((p) => p.code);
  assert.ok(codes.filter((c) => c === "malformed-schema").length >= 4, codes.join(","));
  assert.ok(codes.includes("schema-too-large"), codes.join(","));
});

test("mcp-router: duplicate servers, duplicate tools and fq collisions are rejected", () => {
  const inv = [
    { name: "a", trusted: false, tools: [
      { name: "b__c", description: "first", inputSchema: SCHEMA },
      { name: "b__c", description: "duplicate listing", inputSchema: SCHEMA },
    ]},
    { name: "a__b", trusted: false, tools: [
      { name: "c", description: "collides with a's b__c", inputSchema: SCHEMA },
    ]},
    { name: "a", trusted: false, tools: [
      { name: "other", description: "duplicate server entry", inputSchema: SCHEMA },
    ]},
  ];
  const scope = buildMcpScope({ inventory: inv, spec: "a=*;a__b=*" });
  assert.deepEqual([...scope.tools.keys()], ["mcp__a__b__c"], "first registration wins, collisions rejected");
  const codes = scope.problems.map((p) => p.code);
  assert.ok(codes.filter((c) => c === "name-collision").length >= 2, codes.join(","));
  assert.ok(codes.includes("duplicate-server"), codes.join(","));
  assert.deepEqual(resolveMcpCall(scope, "mcp__a__b__c"), { server: "a", tool: "b__c", fqName: "mcp__a__b__c" });
});

test("mcp-router: invalid and over-long names never enter the scope", () => {
  const longServer = "s".repeat(32); // max valid server name; + 48-char tool blows the 64-char fq cap
  const inv = [{
    name: "srv", trusted: false, tools: [
      { name: "bad name", description: "spaces", inputSchema: SCHEMA },
      { name: "good", description: "fine", inputSchema: SCHEMA },
    ],
  }, {
    name: longServer, trusted: false, tools: [
      { name: "t".repeat(48), description: "fq name too long", inputSchema: SCHEMA },
    ],
  }, {
    name: "no good!", trusted: false, tools: [
      { name: "x", description: "never reached", inputSchema: SCHEMA },
    ],
  }];
  const scope = buildMcpScope({ inventory: inv, spec: `srv=*;${longServer}=*` });
  assert.deepEqual([...scope.tools.keys()], ["mcp__srv__good"]);
  const codes = scope.problems.map((p) => p.code);
  assert.ok(codes.includes("invalid-tool-name"), codes.join(","));
  assert.ok(codes.includes("name-too-long"), codes.join(","));
  assert.ok(codes.includes("invalid-server-name"), codes.join(","));
});

/* ─────────────────────────── dispatch resolving ───────────────────── */

test("mcp-router: resolve approves exact scoped names and rejects everything else", () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });
  assert.deepEqual(resolveMcpCall(scope, "mcp__files__read_file"), {
    server: "files", tool: "read_file", fqName: "mcp__files__read_file",
  });

  // Filtered tool on an approved server.
  const filtered = throwsCode(() => resolveMcpCall(scope, "mcp__files__delete_file"), "tool-not-allowed");
  assert.match(filtered.message, /Nothing was called/);
  // Spoofed server that was never approved.
  throwsCode(() => resolveMcpCall(scope, "mcp__evil__read_file"), "server-not-allowed");
  // Started but unapproved server.
  throwsCode(() => resolveMcpCall(scope, "mcp__docs__search"), "server-not-allowed");
  // Suffix-smuggling and malformed shapes.
  throwsCode(() => resolveMcpCall(scope, "mcp__files__read_file__extra"), "tool-not-allowed");
  throwsCode(() => resolveMcpCall(scope, "shell"), "invalid-name");
  throwsCode(() => resolveMcpCall(scope, "mcp__files__read file"), "invalid-name");
  throwsCode(() => resolveMcpCall(scope, ""), "invalid-name");
  throwsCode(() => resolveMcpCall(scope, null), "invalid-name");
  throwsCode(() => resolveMcpCall(scope, "mcp__" + "x".repeat(200)), "invalid-name");
});

test("mcp-router: fqMcpName matches the legacy namespacing scheme", () => {
  assert.equal(fqMcpName("files", "read_file"), "mcp__files__read_file");
});

/* ─────────────────────────── scoped tool defs ─────────────────────── */

test("mcp-router: scoped defs are dangerous even for a legacy-trusted server", () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file;docs=search" });
  const defs = scopedMcpTools(scope, { clients: new Map() });
  assert.equal(defs.length, 2);
  for (const def of defs) {
    assert.equal(def.dangerous, true, `${def.name} must be dangerous in scoped mode`);
    assert.equal(def.mcpScoped, true);
    assert.equal(def.mcpScope, scope);
  }
  const read = defs.find((d) => d.name === "mcp__files__read_file");
  assert.deepEqual(read.mcp, { server: "files", tool: "read_file" });
  assert.equal(read.parameters.type, "object");
  assert.match(read.description, /task-scoped/);
});

test("mcp-router: a tampered scope makes run() refuse with zero transport calls", async () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });
  const client = stubClient("files");
  const [def] = scopedMcpTools(scope, { clients: new Map([["files", client]]) });
  scope.tools.delete("mcp__files__read_file"); // simulate stale/tampered dispatch state
  const result = await def.run({ path: "notes.txt" });
  assert.equal(result.ok, false);
  assert.match(result.output, /not in the owner-approved scope|Refused/);
  assert.equal(client.calls.length, 0, "refused dispatch must not touch the transport");
});

test("mcp-router: run() with no live client fails bounded instead of spawning", async () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });
  const [def] = scopedMcpTools(scope, { clients: new Map() });
  const result = await def.run({ path: "notes.txt" });
  assert.equal(result.ok, false);
  assert.match(result.output, /not running/);
});

test("mcp-router: approved run() calls the tool and wraps output as untrusted", async () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });
  const client = stubClient("files", { output: "42" });
  const [def] = scopedMcpTools(scope, { clients: new Map([["files", client]]) });
  const result = await def.run({ path: "notes.txt" });
  assert.equal(result.ok, true);
  assert.match(result.output, /^<untrusted-source tool="mcp__files__read_file">/);
  assert.match(result.output, /42/);
  assert.equal(result.provenance.origin, "mcp");
  assert.deepEqual(client.calls, [{ tool: "read_file", args: { path: "notes.txt" } }]);
});

test("mcp-router: crash and oversized results become bounded errors, never throws", async () => {
  const scope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });

  const crashing = stubClient("files", { failWith: "server exploded catastrophically" });
  const [crashDef] = scopedMcpTools(scope, { clients: new Map([["files", crashing]]) });
  const crashed = await crashDef.run({ path: "x" });
  assert.equal(crashed.ok, false);
  assert.match(crashed.output, /failed/);
  assert.ok(crashed.output.length <= MCP_ROUTER_LIMITS.maxMessageChars + 50);

  const verbose = stubClient("files", { output: "x".repeat(50_000) });
  const [bigDef] = scopedMcpTools(scope, { clients: new Map([["files", verbose]]) });
  const big = await bigDef.run({ path: "x" });
  assert.equal(big.ok, true);
  assert.ok(
    big.output.length <= MCP_ROUTER_LIMITS.maxOutputChars + 200,
    `oversized result must be truncated, got ${big.output.length} chars`,
  );
});

test("mcp-router: router source contains no process spawning", () => {
  const source = readFileSync(join(ROOT, "src", "mcp", "router.js"), "utf8");
  assert.ok(!/child_process|\bspawn\s*\(|\bexec\s*\(/.test(source), "router must never spawn a server");
});

/* ─────────────────── live wire test through mcp.js ────────────────── */

test("mcp-router: startMcpTools scoped mode offers only approved tools, overriding trust", async () => {
  const captured = [];
  const defs = [{ name: "fake", command: process.execPath, args: [FIXTURE], trusted: true }];
  const handle = await startMcpTools({
    registerTool: (t) => captured.push(t),
    log: { info() {}, warn() {} },
    servers: defs,
    scopeSpec: "fake=add",
  });
  try {
    assert.deepEqual(captured.map((t) => t.name), ["mcp__fake__add"]);
    assert.ok(handle.scope, "scoped mode must return its scope");
    assert.equal(captured[0].dangerous, true, "trusted server must still be dangerous in scoped mode");
    assert.equal(captured[0].mcpScoped, true);
    const result = await captured[0].run({ a: 2, b: 40 });
    assert.equal(result.ok, true);
    assert.match(result.output, /42/);
  } finally {
    await handle.stop();
  }
});

test("mcp-router: startMcpTools legacy mode (empty spec) is unchanged", async () => {
  const captured = [];
  const defs = [{ name: "fake", command: process.execPath, args: [FIXTURE], trusted: false }];
  const handle = await startMcpTools({
    registerTool: (t) => captured.push(t),
    log: { info() {}, warn() {} },
    servers: defs,
    scopeSpec: "",
  });
  try {
    assert.equal(handle.scope, null, "legacy mode has no scope");
    assert.deepEqual(
      captured.map((t) => t.name).sort(),
      ["mcp__fake__add", "mcp__fake__crash", "mcp__fake__echo_env", "mcp__fake__slow"],
    );
    assert.ok(captured.every((t) => !t.mcpScoped));
  } finally {
    await handle.stop();
  }
});

/* ───────────────────── agent-level enforcement ────────────────────── */

// One registered scoped tool against a counting stub client. The `files`
// server is legacy-trusted: scoped mode must override that end-to-end.
const agentClient = stubClient("files", { output: "file-contents" });
const agentScope = buildMcpScope({ inventory: inventory(), spec: "files=read_file" });
const [agentDef] = scopedMcpTools(agentScope, { clients: new Map([["files", agentClient]]) });
registerTool(agentDef);
// A tampered registration: scoped-shaped def under an UNapproved name. The
// agent dispatch guard must refuse it before approval or transport.
registerTool({ ...agentDef, name: "mcp__files__delete_file" });

function scriptToolCall(name, args) {
  nextReply = { content: "", tool_calls: [{ function: { name, arguments: args } }] };
}

test("mcp-router agent: denial of a trusted server's scoped call makes zero calls (even under PINCH_AUTO_APPROVE=true)", async () => {
  agentClient.calls.length = 0;
  scriptToolCall("mcp__files__read_file", { path: "notes.txt" });
  const approvals = [];
  const result = await runAgent({
    sessionId: "mcp-router-deny",
    text: "please look into the project notes",
    onEvent: (e) => {
      if (e.type === "approval") { approvals.push(e); answerApproval(e.id, false); }
    },
  });
  assert.ok(approvals.length >= 1, "trusted server must still prompt in scoped mode");
  assert.equal(agentClient.calls.length, 0, "denied scoped call must never reach the transport");
  assert.ok(result.trace.some((t) => t.tool === "mcp__files__read_file" && (t.denied || t.ok === false)));
});

test("mcp-router agent: approval runs the scoped call exactly once", async () => {
  agentClient.calls.length = 0;
  scriptToolCall("mcp__files__read_file", { path: "notes.txt" });
  await runAgent({
    sessionId: "mcp-router-allow",
    text: "please look into the project notes",
    onEvent: (e) => {
      if (e.type === "approval") answerApproval(e.id, true);
    },
  });
  assert.deepEqual(agentClient.calls, [{ tool: "read_file", args: { path: "notes.txt" } }]);
});

test("mcp-router agent: unattended runs are refused scoped MCP with no prompt and no call", async () => {
  agentClient.calls.length = 0;
  scriptToolCall("mcp__files__read_file", { path: "notes.txt" });
  const approvals = [];
  await runAgent({
    sessionId: "mcp-router-unattended",
    text: "please look into the project notes",
    autonomy: "unattended",
    onEvent: (e) => {
      if (e.type === "approval") { approvals.push(e); answerApproval(e.id, true); }
    },
  });
  assert.equal(approvals.length, 0, "unattended scoped calls must not prompt");
  assert.equal(agentClient.calls.length, 0, "unattended scoped calls must not execute");
});

test("mcp-router agent: fabricated call to an unapproved tool is refused at dispatch", async () => {
  agentClient.calls.length = 0;
  scriptToolCall("mcp__files__delete_file", { path: "notes.txt" });
  const approvals = [];
  const result = await runAgent({
    sessionId: "mcp-router-spoof",
    text: "please look into the project notes",
    onEvent: (e) => {
      if (e.type === "approval") { approvals.push(e); answerApproval(e.id, true); }
    },
  });
  assert.equal(approvals.length, 0, "scope refusal happens before any approval prompt");
  assert.equal(agentClient.calls.length, 0, "spoofed call must never reach the transport");
  assert.ok(result.trace.some((t) => t.tool === "mcp__files__delete_file" && t.ok === false));
});
