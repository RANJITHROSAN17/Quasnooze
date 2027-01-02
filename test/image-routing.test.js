/**
 * Image routing integration checks: a local text model never silently drops an
 * image or leaks it through configured cloud fallback. The fake providers make
 * the entire agent loop deterministic and keep every test offline.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(fileURLToPath(new URL("..", import.meta.url)));
const dataDir = mkdtempSync(join(tmpdir(), "quasnooze-image-route-"));
const workspace = join(dataDir, "workspace");

process.env.PINCH_DATA = join(dataDir, "state");
process.env.PINCH_WORKSPACE = workspace;
process.env.PINCH_KEY = "";
process.env.LLM_PROVIDER = "ollama";
process.env.OLLAMA_MODEL = "text-only:latest";
process.env.VISION_MODEL = "vision:latest";
process.env.LLM_FALLBACK = "openai";
process.env.OPENAI_API_KEY = "image-test-key";

const localRequests = [];
const cloudRequests = [];
const showRequests = [];
let failVision = false;
let switchSelectionDuringToolLoop = false;
let brainRef = null;

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const modelServer = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/tags") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ models: [{ name: "text-only:latest" }, { name: "vision:latest" }] }));
    return;
  }
  if (req.method === "POST" && req.url === "/api/show") {
    const body = await readJson(req);
    showRequests.push(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ capabilities: body.model === "vision:latest" ? ["completion", "vision"] : ["completion", "tools"] }));
    return;
  }
  if (req.method === "POST" && req.url === "/api/chat") {
    const body = await readJson(req);
    localRequests.push(body);
    if (body.model === "vision:latest" && failVision) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "local vision model failed" }));
      return;
    }

    const hasToolResult = body.messages.some((message) => message.role === "tool");
    const userText = body.messages.filter((message) => message.role === "user").at(-1)?.content || "";
    if (body.model === "vision:latest" && switchSelectionDuringToolLoop && !hasToolResult && /snapshot-loop/.test(userText)) {
      switchSelectionDuringToolLoop = false;
      await brainRef.setModel({ provider: "openai", model: "selected-mid-turn" });
      const message = {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "calculator", arguments: { expression: "2+2" } } }],
      };
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(JSON.stringify({ message, done: true }) + "\n");
      return;
    }

    const message = {
      role: "assistant",
      content: hasToolResult ? "The image turn stayed on its local vision snapshot." : "The image shows a red circle.",
    };
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.end(JSON.stringify({ message, done: true }) + "\n");
    return;
  }
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    const body = await readJson(req);
    cloudRequests.push(body);
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "The selected endpoint received the image." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "The selected endpoint received the image." } }] }));
    }
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
const modelBase = `http://127.0.0.1:${modelServer.address().port}`;
process.env.OLLAMA_URL = modelBase;
process.env.OPENAI_BASE_URL = `${modelBase}/v1`;

const { runAgent } = await import("../src/agent.js");
const { brain } = await import("../src/brain.js");
brainRef = brain;

after(async () => {
  brain.resetModel();
  modelServer.closeAllConnections();
  await new Promise((resolve) => modelServer.close(resolve));
  rmSync(dataDir, { recursive: true, force: true });
});

const image = {
  name: "fixture.png",
  kind: "image",
  mime: "image/png",
  bytes: 8,
  text: "",
  images: [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64")],
};

test("local image turns use VISION_MODEL for one turn without changing /model", async () => {
  brain.resetModel();
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  const events = [];
  const activeBefore = brain.active;
  const result = await runAgent({
    sessionId: "image-local-route",
    text: "Describe this image",
    attachments: [image],
    onEvent: (event) => events.push(event),
  });

  assert.equal(result.error, null);
  assert.match(result.text, /red circle/i);
  assert.equal(localRequests.length, beforeLocal + 1);
  const sent = localRequests.at(-1);
  assert.equal(sent.model, "vision:latest");
  assert.deepEqual(sent.messages.at(-1).images, image.images);
  assert.equal(cloudRequests.length, beforeCloud, "LLM_FALLBACK=openai must not receive a local image turn");
  assert.deepEqual(brain.active, activeBefore, "the automatic vision selection is turn-scoped");
  assert.ok(events.some((event) => event.type === "status" && /this image turn only/.test(event.message)));
});

test("a failing local vision model does not trigger cloud fallback", async () => {
  brain.resetModel();
  failVision = true;
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  try {
    const result = await runAgent({ sessionId: "image-local-failure", text: "Describe this image", attachments: [image] });
    assert.equal(result.error, "brain-unreachable");
    assert.ok(localRequests.length >= beforeLocal + 1, "local vision model was tried (bounded retries allowed)");
    assert.equal(localRequests.at(-1).model, "vision:latest");
    assert.equal(cloudRequests.length, beforeCloud, "no image or prompt may reach the fallback endpoint");
    assert.deepEqual(brain.lastRoute.plan, ["ollama"]);
  } finally {
    failVision = false;
  }
});

test("a model switch during an image tool loop cannot redirect the pinned local vision turn", async () => {
  brain.resetModel();
  switchSelectionDuringToolLoop = true;
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  try {
    const result = await runAgent({
      sessionId: "image-snapshot-loop",
      text: "Inspect the image and compute this snapshot-loop",
      attachments: [image],
    });
    const turnRequests = localRequests.slice(beforeLocal);
    assert.equal(turnRequests.length, 2, "the agent completes its tool loop");
    assert.ok(turnRequests.every((request) => request.model === "vision:latest"));
    assert.equal(cloudRequests.length, beforeCloud);
    assert.equal(brain.active.provider, "openai", "the fixture switched the global model mid-turn");
    assert.match(result.text, /local vision snapshot/i);
  } finally {
    switchSelectionDuringToolLoop = false;
    brain.resetModel();
  }
});

test("cloud image routing requires an explicit active cloud selection", async () => {
  brain.resetModel();
  await brain.setModel({ provider: "openai", model: "cloud-vision-test" });
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  try {
    const events = [];
    const result = await runAgent({
      sessionId: "image-cloud-selected",
      text: "Describe this image",
      attachments: [image],
      onEvent: (event) => events.push(event),
    });
    assert.match(result.text, /selected endpoint received the image/i);
    assert.equal(localRequests.length, beforeLocal, "a selected cloud model does not auto-route to VISION_MODEL");
    assert.equal(cloudRequests.length, beforeCloud + 1);
    assert.equal(cloudRequests.at(-1).model, "cloud-vision-test");
    const userMessage = cloudRequests.at(-1).messages.findLast((message) => message.role === "user");
    assert.ok(Array.isArray(userMessage.content));
    assert.ok(userMessage.content.some((part) => part.type === "image_url" && part.image_url.url === `data:image/png;base64,${image.images[0]}`));
    assert.ok(events.some((event) => event.type === "status" && /image will be sent to that endpoint/.test(event.message)));
  } finally {
    brain.resetModel();
  }
});

test("a configured cloud preset receives the image, while a local OpenAI-compatible preset stays local", async () => {
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  const cloudResult = await runAgentChild({
    provider: "openai",
    visionModel: "vision:latest",
    sessionId: "image-cloud-preset",
    openaiModel: "cloud-preset-test",
  });
  assert.match(cloudResult.text, /selected endpoint received the image/i);
  assert.equal(localRequests.length, beforeLocal, "a selected cloud preset does not automatically prefer local VISION_MODEL");
  assert.equal(cloudRequests.length, beforeCloud + 1);
  assert.equal(cloudRequests.at(-1).model, "cloud-preset-test");
  const cloudUserMessage = cloudRequests.at(-1).messages.findLast((message) => message.role === "user");
  assert.ok(cloudUserMessage.content.some((part) => part.type === "image_url" && part.image_url.url === `data:image/png;base64,${image.images[0]}`));

  const localResult = await runAgentChild({
    provider: "lmstudio",
    visionModel: "vision:latest",
    sessionId: "image-local-openai-compatible-preset",
  });
  assert.match(localResult.text, /red circle/i);
  assert.equal(localRequests.length, beforeLocal + 1, "the configured local vision model receives this local preset's image");
  assert.equal(localRequests.at(-1).model, "vision:latest");
  assert.equal(cloudRequests.length, beforeCloud + 1, "a local OpenAI-compatible preset is not treated as a cloud selection");
});

function runAgentChild({
  visionModel = "",
  sessionId = "image-no-vision-model",
  provider = "ollama",
  fallback = "openai",
  openaiModel = "",
  ollamaModel = "text-only:latest",
  ollamaUrl = modelBase,
} = {}) {
  const childData = mkdtempSync(join(tmpdir(), "quasnooze-image-child-"));
  const entry = pathToFileURL(join(ROOT, "src", "agent.js")).href;
  const input = JSON.stringify({
    sessionId,
    text: "Describe this image",
    attachments: [image],
  });
  const script = `const {runAgent}=await import(${JSON.stringify(entry)});const result=await runAgent(${input});console.log(JSON.stringify(result));`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    cwd: ROOT,
    env: {
      ...process.env,
      PINCH_DATA: join(childData, "state"),
      PINCH_WORKSPACE: join(childData, "workspace"),
      PINCH_KEY: "",
      LLM_PROVIDER: provider,
      OLLAMA_MODEL: ollamaModel,
      OLLAMA_URL: ollamaUrl,
      VISION_MODEL: visionModel,
      LLM_FALLBACK: fallback,
      OPENAI_API_KEY: "image-test-key",
      OPENAI_BASE_URL: `${modelBase}/v1`,
      OPENAI_MODEL: openaiModel,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    child.once("error", (error) => { clearTimeout(timer); rmSync(childData, { recursive: true, force: true }); reject(error); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      rmSync(childData, { recursive: true, force: true });
      if (code !== 0) return reject(new Error(`image-routing child exited ${code}: ${stderr}`));
      try { resolve(JSON.parse(stdout.trim().split("\n").at(-1))); }
      catch (error) { reject(new Error(`could not parse child result: ${error.message}; stderr: ${stderr}`)); }
    });
  });
}

test("an active Ollama model that reports vision capability receives images without a VISION_MODEL override", async () => {
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  const beforeShow = showRequests.length;
  const result = await runAgentChild({
    visionModel: "",
    ollamaModel: "vision:latest",
    sessionId: "image-active-vision-model",
  });
  assert.match(result.text, /red circle/i);
  assert.equal(localRequests.length, beforeLocal + 1);
  assert.equal(localRequests.at(-1).model, "vision:latest");
  assert.ok(showRequests.slice(beforeShow).some((request) => request.model === "vision:latest"));
  assert.equal(cloudRequests.length, beforeCloud, "the active local vision model is used without cloud fallback");
});

test("without a verified local vision model, explain the gap and send no image to either provider", async () => {
  brain.resetModel();
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  const beforeShow = showRequests.length;
  const result = await runAgentChild();
  assert.match(result.text, /VISION_MODEL/);
  assert.match(result.text, /reattach the image/i);
  assert.match(result.text, /image was not sent to any model or cloud service/i);
  assert.equal(localRequests.length, beforeLocal, "only model metadata may be checked; no image inference request is made");
  assert.ok(showRequests.slice(beforeShow).some((request) => request.model === "text-only:latest"), "the active model's vision capability is checked explicitly");
  assert.equal(cloudRequests.length, beforeCloud, "configured cloud fallback is not used");
});

test("a configured model that reports no vision capability is refused before image inference", async () => {
  brain.resetModel();
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  const result = await runAgentChild({ visionModel: "text-only:latest", sessionId: "image-invalid-vision-model" });
  assert.match(result.text, /does not report vision capability/i);
  assert.match(result.text, /image was not sent to any model or cloud service/i);
  assert.equal(localRequests.length, beforeLocal);
  assert.equal(cloudRequests.length, beforeCloud);
});

test("a configured local vision route refuses a non-loopback Ollama endpoint before network access", async () => {
  brain.resetModel();
  const beforeLocal = localRequests.length;
  const beforeCloud = cloudRequests.length;
  const result = await runAgentChild({
    visionModel: "vision:latest",
    sessionId: "image-non-loopback-vision",
    ollamaUrl: "http://203.0.113.10:11434",
  });
  assert.match(result.text, /requires a loopback OLLAMA_URL/i);
  assert.match(result.text, /image was not sent to any model or cloud service/i);
  assert.equal(localRequests.length, beforeLocal);
  assert.equal(cloudRequests.length, beforeCloud);
});
