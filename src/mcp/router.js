/**
 * router.js — task-scoped tool visibility over the MCP registry (issue #156).
 *
 * Legacy mode offers every tool of every started stdio MCP server, and a
 * server the owner marked trusted (PINCH_MCP_TRUSTED) skips the approval gate.
 * Scoped mode is the stricter view a task gets instead:
 *
 *   • Only owner-approved server/tool names (PINCH_MCP_SCOPE, parsed here)
 *     are offered to the model. Everything else is absent — not hidden, absent.
 *   • The same allowlist is re-checked at dispatch (resolveMcpCall), so a
 *     fabricated call to a filtered or spoofed server/tool is refused before
 *     any transport call, even if the caller bypasses the agent loop and
 *     invokes a tool's run() directly.
 *   • Every scoped call is `dangerous: true`, regardless of the legacy
 *     trusted-server opt-out. Approval must come from the originating
 *     session; agent.js refuses scoped MCP outright on unattended runs.
 *
 * This module never spawns a process, never installs anything, and holds no
 * credentials. It operates on inventories of already-started servers (plain
 * data) plus a live-client lookup used only at call time. A scope is built
 * once, then treated as immutable; per-item anomalies (bad names, malformed
 * schemas, collisions, spec entries that match nothing) are recorded as
 * bounded problems and the offending item is excluded — fail closed, never
 * throw partway through a boot.
 */
import { createProvenance, neutralizeUntrustedTags } from "../provenance.js";

export const MCP_ROUTER_LIMITS = Object.freeze({
  maxServers: 32,
  maxToolsPerServer: 128,
  maxTotalTools: 512,
  maxServerNameLength: 32,
  maxToolNameLength: 48,
  // registerTool() caps tool names at 64 chars; the fully-qualified
  // `mcp__<server>__<tool>` name must fit, or it cannot be registered at all.
  maxFqNameLength: 64,
  maxSchemaBytes: 16 * 1024,
  maxDescriptionChars: 1000,
  // Matches McpClient.callTool's own output slice.
  maxOutputChars: 12_000,
  maxProblems: 128,
  maxMessageChars: 300,
});

const SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const TOOL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const FQ_NAME_RE = /^[A-Za-z0-9_-]+$/;

/** A dispatch refusal. `code` is stable; `message` is bounded and model-safe. */
export class McpScopeError extends Error {
  constructor(code, message) {
    super(String(message).slice(0, MCP_ROUTER_LIMITS.maxMessageChars));
    this.name = "McpScopeError";
    this.code = code;
  }
}

export function isValidMcpServerName(name) {
  return (
    typeof name === "string" &&
    name.length >= 1 &&
    name.length <= MCP_ROUTER_LIMITS.maxServerNameLength &&
    SERVER_NAME_RE.test(name)
  );
}

export function isValidMcpToolName(name) {
  return (
    typeof name === "string" &&
    name.length >= 1 &&
    name.length <= MCP_ROUTER_LIMITS.maxToolNameLength &&
    TOOL_NAME_RE.test(name)
  );
}

export function fqMcpName(server, tool) {
  return `mcp__${server}__${tool}`;
}

function bounded(value, max = MCP_ROUTER_LIMITS.maxMessageChars) {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function problemCollector(problems) {
  let truncated = false;
  return (code, message, extra = {}) => {
    if (problems.length >= MCP_ROUTER_LIMITS.maxProblems) {
      if (!truncated) {
        truncated = true;
        problems.push({ code: "problems-truncated", message: "further scope problems were not recorded" });
      }
      return;
    }
    problems.push({ code, message: bounded(message), ...extra });
  };
}

/**
 * Parse the owner-approved scope spec:
 *
 *   PINCH_MCP_SCOPE="files=read_file,list_directory;docs=*"
 *
 * `;` separates servers, the first `=` splits server from its tool list,
 * `,` separates tools, and `*` (or a bare server name) means every tool the
 * server offers. This spec comes from the owner's environment only — never
 * from a model, a task payload, or a server. Invalid entries are recorded
 * as problems and skipped, never thrown.
 */
export function parseMcpScopeSpec(spec) {
  const problems = [];
  const addProblem = problemCollector(problems);
  const allow = new Map();

  const merge = (server, tools) => {
    const existing = allow.get(server);
    if (existing === "*" || tools === "*") {
      allow.set(server, "*");
    } else if (existing) {
      for (const tool of tools) existing.add(tool);
    } else {
      allow.set(server, new Set(tools));
    }
  };

  for (const chunk of String(spec || "").split(";")) {
    const entry = chunk.trim();
    if (!entry) continue;
    const eq = entry.indexOf("=");
    const server = (eq === -1 ? entry : entry.slice(0, eq)).trim();
    const toolsPart = eq === -1 ? "*" : entry.slice(eq + 1).trim();
    if (!isValidMcpServerName(server)) {
      addProblem("invalid-spec-entry", `scope spec entry "${bounded(entry, 80)}" does not name a valid server`, { entry: bounded(entry, 80) });
      continue;
    }
    if (!toolsPart) {
      addProblem("invalid-spec-entry", `scope spec entry for server "${server}" lists no tools`, { server });
      continue;
    }
    if (toolsPart === "*") {
      merge(server, "*");
      continue;
    }
    const tools = [];
    for (const raw of toolsPart.split(",")) {
      const tool = raw.trim();
      if (!tool) continue;
      if (tool === "*") {
        tools.push("*");
        continue;
      }
      if (!isValidMcpToolName(tool)) {
        addProblem("invalid-spec-tool", `scope spec tool "${bounded(tool, 80)}" for server "${server}" is not a valid tool name`, { server, tool: bounded(tool, 80) });
        continue;
      }
      tools.push(tool);
    }
    if (tools.includes("*")) merge(server, "*");
    else if (tools.length) merge(server, tools);
    else addProblem("invalid-spec-entry", `scope spec entry for server "${server}" lists no valid tools`, { server });
  }

  return { allow, problems };
}

/**
 * Validate and clone one server-supplied input schema. Anything that is not
 * a bounded, JSON-round-trippable object schema is malformed for our tool
 * shape and the tool is excluded from the scope (recorded as a problem).
 */
function validateSchema(schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { ok: false, code: "malformed-schema" };
  }
  let json;
  try {
    json = JSON.stringify(schema);
  } catch {
    return { ok: false, code: "malformed-schema" };
  }
  if (typeof json !== "string") return { ok: false, code: "malformed-schema" };
  if (json.length > MCP_ROUTER_LIMITS.maxSchemaBytes) return { ok: false, code: "schema-too-large" };
  let cloned;
  try {
    cloned = JSON.parse(json);
  } catch {
    return { ok: false, code: "malformed-schema" };
  }
  if (!cloned || typeof cloned !== "object" || Array.isArray(cloned)) {
    return { ok: false, code: "malformed-schema" };
  }
  if (cloned.type !== undefined && cloned.type !== "object") {
    return { ok: false, code: "malformed-schema" };
  }
  if (cloned.properties !== undefined &&
    (!cloned.properties || typeof cloned.properties !== "object" || Array.isArray(cloned.properties))) {
    return { ok: false, code: "malformed-schema" };
  }
  if (cloned.type === undefined) cloned.type = "object";
  if (cloned.properties === undefined) cloned.properties = {};
  return { ok: true, schema: cloned };
}

/**
 * Build the immutable scope for one task from the started-server inventory.
 *
 * `inventory`: [{ name, trusted, tools: [{ name, description, inputSchema }] }]
 * `spec`: raw spec string, a parseMcpScopeSpec() result, or null. Null means
 * no owner approval exists, so the scope is empty — fail closed.
 *
 * Servers/tools the owner did not approve are simply absent from the scope.
 * Anomalies are recorded in `problems` (bounded) and the item excluded;
 * duplicate fully-qualified names keep the first registration and reject
 * the rest, so no two entries can ever collide at dispatch.
 */
export function buildMcpScope({ inventory = [], spec = null } = {}) {
  const problems = [];
  const addProblem = problemCollector(problems);

  let allow;
  if (spec && typeof spec === "object" && spec.allow instanceof Map) {
    allow = spec.allow;
    for (const problem of spec.problems || []) {
      problems.push(problem);
      if (problems.length >= MCP_ROUTER_LIMITS.maxProblems) break;
    }
  } else if (typeof spec === "string" && spec.trim()) {
    const parsed = parseMcpScopeSpec(spec);
    allow = parsed.allow;
    for (const problem of parsed.problems) {
      problems.push(problem);
      if (problems.length >= MCP_ROUTER_LIMITS.maxProblems) break;
    }
  } else {
    allow = new Map();
    addProblem("scope-spec-missing", "no owner-approved MCP scope spec was provided; the scope is empty");
  }

  const servers = new Map(); // name -> { name, trusted, tools: Map<tool, fqName> }
  const tools = new Map(); // fqName -> { server, tool, trusted, schema, description }
  const startedNames = new Set();
  const offeredByServer = new Map(); // valid server name -> Set of tool names seen

  const entries = Array.isArray(inventory) ? inventory : [];
  let serverCount = 0;

  for (const def of entries) {
    if (!def || typeof def !== "object") {
      addProblem("invalid-server-entry", "inventory entry is not an object");
      continue;
    }
    const { name } = def;
    if (!isValidMcpServerName(name)) {
      addProblem("invalid-server-name", `server name "${bounded(name, 80)}" is not a valid scoped server name`, { server: bounded(name, 80) });
      continue;
    }
    if (startedNames.has(name)) {
      addProblem("duplicate-server", `server "${name}" appears twice in the inventory; later entries were ignored`, { server: name });
      continue;
    }
    startedNames.add(name);
    if (serverCount >= MCP_ROUTER_LIMITS.maxServers) {
      addProblem("server-limit", `server "${name}" exceeds the scoped server limit and was ignored`, { server: name });
      continue;
    }
    serverCount += 1;

    const offered = new Set();
    offeredByServer.set(name, offered);
    const rawTools = Array.isArray(def.tools) ? def.tools : [];
    for (const toolDef of rawTools) {
      if (toolDef && typeof toolDef === "object" && isValidMcpToolName(toolDef.name)) {
        offered.add(toolDef.name);
      }
    }

    const approved = allow.get(name);
    if (approved === undefined) continue; // started, but not owner-approved: absent

    const serverEntry = { name, trusted: Boolean(def.trusted), tools: new Map() };
    servers.set(name, serverEntry);
    let perServer = 0;

    for (const toolDef of rawTools) {
      const toolName = toolDef?.name;
      if (!isValidMcpToolName(toolName)) {
        addProblem("invalid-tool-name", `server "${name}" offered tool "${bounded(toolName, 80)}" with an invalid name; it was excluded`, { server: name, tool: bounded(toolName, 80) });
        continue;
      }
      if (approved !== "*" && !approved.has(toolName)) continue; // filtered: absent, silently
      const fqName = fqMcpName(name, toolName);
      if (fqName.length > MCP_ROUTER_LIMITS.maxFqNameLength) {
        addProblem("name-too-long", `tool "${fqName}" exceeds the maximum tool name length; it was excluded`, { server: name, tool: toolName });
        continue;
      }
      if (tools.has(fqName)) {
        addProblem("name-collision", `tool "${fqName}" collides with an earlier registration; the later entry was rejected`, { server: name, tool: toolName });
        continue;
      }
      if (perServer >= MCP_ROUTER_LIMITS.maxToolsPerServer || tools.size >= MCP_ROUTER_LIMITS.maxTotalTools) {
        addProblem("tool-limit", `tool "${toolName}" on server "${name}" exceeds the scoped tool limit; it was excluded`, { server: name, tool: toolName });
        continue;
      }
      const checked = validateSchema(toolDef?.inputSchema);
      if (!checked.ok) {
        addProblem(checked.code, `tool "${toolName}" on server "${name}" has a ${checked.code === "schema-too-large" ? "oversized" : "malformed"} input schema; it was excluded`, { server: name, tool: toolName });
        continue;
      }
      perServer += 1;
      serverEntry.tools.set(toolName, fqName);
      tools.set(fqName, {
        server: name,
        tool: toolName,
        trusted: Boolean(def.trusted),
        schema: checked.schema,
        description: bounded(toolDef?.description || toolName, MCP_ROUTER_LIMITS.maxDescriptionChars),
      });
    }
  }

  // Spec entries that matched nothing started (or nothing offered) are
  // visible problems — the owner approved names that do not exist yet.
  for (const [server, approved] of allow) {
    if (!startedNames.has(server)) {
      addProblem("server-not-started", `scope approves server "${server}" but it is not running`, { server });
      continue;
    }
    if (approved === "*") continue;
    const offered = offeredByServer.get(server) || new Set();
    for (const tool of approved) {
      if (!offered.has(tool)) {
        addProblem("tool-not-offered", `scope approves tool "${tool}" on server "${server}" but the server does not offer it`, { server, tool });
      }
    }
  }

  return Object.freeze({ servers, tools, problems: Object.freeze(problems) });
}

/**
 * The dispatch check. Exact-match lookup on the fully-qualified name — no
 * parsing ambiguity, no prefix tricks. Anything not in the scope throws a
 * bounded McpScopeError and nothing is called. This never spawns a process:
 * an unknown server stays unknown.
 */
export function resolveMcpCall(scope, fqName) {
  const name = typeof fqName === "string" ? fqName : "";
  if (
    !name ||
    name.length > MCP_ROUTER_LIMITS.maxFqNameLength ||
    !name.startsWith("mcp__") ||
    !FQ_NAME_RE.test(name)
  ) {
    throw new McpScopeError(
      "invalid-name",
      `Refused MCP call "${bounded(name, 80)}": not a valid scoped MCP tool name. Nothing was called.`,
    );
  }
  const entry = scope?.tools?.get(name);
  if (entry) return { server: entry.server, tool: entry.tool, fqName: name };

  let serverKnown = false;
  if (scope?.servers) {
    for (const server of scope.servers.keys()) {
      if (name.startsWith(`mcp__${server}__`)) {
        serverKnown = true;
        break;
      }
    }
  }
  throw new McpScopeError(
    serverKnown ? "tool-not-allowed" : "server-not-allowed",
    serverKnown
      ? `Refused MCP call "${bounded(name, 80)}": that tool is not in the owner-approved scope for its server. Nothing was called.`
      : `Refused MCP call "${bounded(name, 80)}": that server is not in the owner-approved scope. Nothing was called.`,
  );
}

function clientFor(clients, server) {
  if (!clients) return null;
  if (typeof clients.get === "function") return clients.get(server) || null;
  return clients[server] || null;
}

/**
 * Turn a scope into Quasnooze tool definitions. Every definition is
 * `dangerous: true` — scoped mode overrides the legacy trusted-server
 * opt-out — and carries `mcpScoped`/`mcpScope` so agent.js can re-check
 * dispatch and refuse unattended calls. Each run() re-resolves against the
 * scope before touching the transport, bounds whatever comes back, and
 * converts transport failures (crashes, timeouts) into bounded
 * `{ ok: false }` results instead of throwing into the agent loop.
 */
export function scopedMcpTools(scope, { clients } = {}) {
  if (!scope?.tools) return [];
  const out = [];

  for (const fqName of [...scope.tools.keys()].sort()) {
    const entry = scope.tools.get(fqName);
    const { server, tool } = entry;
    out.push({
      name: fqName,
      description: `[${server} MCP server, task-scoped] ${entry.description || tool}`,
      parameters: entry.schema,
      dangerous: true,
      mcpScoped: true,
      mcpScope: scope,
      mcp: { server, tool },
      async run(args) {
        try {
          resolveMcpCall(scope, fqName);
        } catch (err) {
          return { ok: false, output: bounded(err?.message || err) };
        }
        const client = clientFor(clients, server);
        if (!client || typeof client.callTool !== "function") {
          return {
            ok: false,
            output: bounded(`MCP server "${server}" is not running; the scoped call to "${tool}" was not made.`),
          };
        }
        let result;
        try {
          result = await client.callTool(tool, args || {});
        } catch (err) {
          return {
            ok: false,
            output: bounded(`MCP server "${server}" tool "${tool}" failed: ${String(err?.message || err).slice(0, 300)}`),
          };
        }
        const rawOutput = bounded(String(result?.output ?? ""), MCP_ROUTER_LIMITS.maxOutputChars);
        const safe = neutralizeUntrustedTags(rawOutput);
        const sourceId = fqName;
        const provenance = createProvenance({
          origin: "mcp",
          trust: "untrusted",
          sourceId,
          text: rawOutput,
        });
        return {
          ok: Boolean(result?.ok),
          output: `<untrusted-source tool="${sourceId}">\n${safe}\n</untrusted-source>`,
          provenance,
        };
      },
    });
  }

  return out;
}
