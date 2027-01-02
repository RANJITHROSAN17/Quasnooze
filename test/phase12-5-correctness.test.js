import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { spawn } from "node:child_process";

import { createDocumentLibrary } from "../src/document-library.js";
import { createFileOrganizer } from "../src/file-organizer.js";
import { createWorkflowEngine, computeNextRun } from "../src/workflows.js";
import { buildFlagshipTools, registerFlagshipTools, selectFlagshipToolNames, FLAGSHIP_TOOL_NAMES } from "../src/flagship-tools.js";
import { toolSchemas, TOOL_MAP } from "../src/tools.js";
import { approxTokens, fit } from "../src/budget.js";
import { summarizeTurnReferents } from "../src/agent/referents.js";
import { parseWhen, parseClock } from "../src/timeparse.js";
import { parseIndianAmount, formatInr, indianFinancialYearRange } from "../src/indian-context.js";

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      s.close(() => res(addr.port));
    });
    s.on("error", rej);
  });
}

async function waitHealth(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Server did not become healthy at ${url}`);
}

async function sendChat(baseUrl, { sessionId, text }) {
  const r = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId, text }),
  });
  assert.equal(r.status, 200, `POST /api/chat failed with ${r.status}`);
  const body = await r.text();
  let finalEvent = null;
  for (const line of body.split("\n")) {
    if (!line.startsWith("data:")) continue;
    try {
      const parsed = JSON.parse(line.slice(5).trim());
      if (parsed && typeof parsed.text === "string" && parsed.sessionId) finalEvent = parsed;
    } catch { /* ignore non-final events */ }
  }
  assert.ok(finalEvent, `Expected final SSE event in:\n${body.slice(0, 600)}`);
  return finalEvent;
}

function makeTempWorkflowStore(filePath) {
  return {
    loadState: () => {
      if (!existsSync(filePath)) return null;
      return JSON.parse(readFileSync(filePath, "utf8"));
    },
    saveState: (s) => {
      writeFileSync(filePath, JSON.stringify(s, null, 2), "utf8");
    },
  };
}

test("Phase 12.5 Step 1 & 2: workflow_create parses nested draft, clarifies missing folder/time, rejects unsupported, deduplicates & survives restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "qz-p125-wf-"));
  try {
    const reportsDir = join(root, "reports");
    const docsDir = join(root, "docs");
    const wfFile = join(root, "workflows.json");
    mkdirSync(reportsDir, { recursive: true });
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "status-note.md"), "Weekly update without the word project.\nBudget: ₹1,20,000\n");

    let docState = null;
    const docLibrary = createDocumentLibrary({
      loadState: () => docState,
      saveState: (s) => { docState = structuredClone(s); },
    });
    docLibrary.addFolder({ path: docsDir, label: "Docs" });
    await docLibrary.reindex({ force: true });

    const isApprovedFolder = (p) => {
      const target = resolve(String(p || ""));
      const okRoot = resolve(reportsDir);
      return target === okRoot || target.startsWith(okRoot + sep);
    };

    const store = makeTempWorkflowStore(wfFile);
    const engine = createWorkflowEngine({
      ...store,
      services: {
        docSearch: (opts) => docLibrary.search(opts),
        docCompare: (opts) => docLibrary.compare(opts),
        isApprovedFolder,
      },
    });
    const tools = new Map(buildFlagshipTools({
      docLibrary,
      workflowStudio: engine,
      defaultTimezone: "Asia/Kolkata",
      isApprovedFolder,
    }).map((t) => [t.name, t]));
    const createTool = tools.get("workflow_create");

    // 1. Missing approved reportFolder -> MUST clarify and persist nothing
    const req = "Every Friday at 5 PM prepare a summary of documents updated this week and save it";
    const missingFolder = await createTool.run({ request: req, enable: true });
    assert.equal(missingFolder.ok, false);
    assert.equal(missingFolder.data.needsClarification, true);
    assert.equal(missingFolder.data.missingParam, "reportFolder");
    assert.equal(engine.getOverview().workflows.length, 0);

    // 2. Unapproved reportFolder -> MUST refuse and persist nothing
    const badFolder = await createTool.run({ request: req, reportFolder: join(root, "unapproved"), enable: true });
    assert.equal(badFolder.ok, false);
    assert.equal(badFolder.data.needsApproval, true);
    assert.equal(engine.getOverview().workflows.length, 0);

    // 3. Ambiguous bare time -> MUST return clarification question and persist nothing
    const amb = await createTool.run({ request: "Every weekday at 7 show my tasks" });
    assert.equal(amb.ok, false);
    assert.equal(amb.data.needsClarification, true);
    assert.match(amb.output, /am or pm/i);
    assert.equal(engine.getOverview().workflows.length, 0);

    // 4. Unsupported request -> MUST refuse without creating generic fallback workflow
    const unsupported = await createTool.run({ request: "Telepathically brew coffee on Mars" });
    assert.equal(unsupported.ok, false);
    assert.equal(unsupported.data.needsClarification, true);
    assert.equal(engine.getOverview().workflows.length, 0);

    // 5. Invalid explicit timezone -> MUST refuse honestly
    const badTz = await createTool.run({ request: req, reportFolder: reportsDir, timezone: "Mars/Olympus" });
    assert.equal(badTz.ok, false);
    assert.match(badTz.output, /Invalid timezone/);

    // 6. Valid creation with approved reportFolder + explicit timezone + enable=true requested
    const created = await createTool.run({
      request: req,
      reportFolder: reportsDir,
      timezone: "Asia/Kolkata",
      enable: true,
    });
    assert.equal(created.ok, true);
    assert.equal(created.data.duplicate, false);
    assert.equal(created.data.hasConsequential, true);
    assert.equal(created.data.enabled, false, "consequential scheduled workflow MUST stay disabled until explicit approval");
    assert.equal(created.data.trigger.kind, "weekly");
    assert.equal(created.data.trigger.day, 5, "Friday = 5");
    assert.equal(created.data.trigger.minuteOfDay, 1020, "17:00 = 1020");
    assert.equal(created.data.trigger.timezone, "Asia/Kolkata");
    assert.deepEqual(created.data.steps.map((s) => s.action), ["docs.search", "summary.build", "report.save"]);
    assert.equal(created.data.steps[0].args.days, 7, "this week = 7 days");
    const queryParam = created.data.parameters.find((p) => p.name === "query");
    assert.equal(queryParam.defaultValue, "", "generic 'documents updated this week' must not silently filter for 'project'");
    const folderParam = created.data.parameters.find((p) => p.name === "reportFolder");
    assert.equal(folderParam.defaultValue, reportsDir);
    assert.equal(folderParam.required, true);

    // 7. Duplicate creation on retry -> returns existing workflow without creating second record
    const dup = await createTool.run({
      request: req,
      reportFolder: reportsDir,
      timezone: "Asia/Kolkata",
      enable: true,
    });
    assert.equal(dup.ok, true);
    assert.equal(dup.data.duplicate, true);
    assert.equal(dup.data.workflowId, created.data.workflowId);
    assert.equal(engine.getOverview().workflows.length, 1);

    // 8. Simulate full server restart with a brand-new engine instance reading workflows.json
    const restarted = createWorkflowEngine({
      ...store,
      services: { docSearch: (opts) => docLibrary.search(opts), isApprovedFolder },
    });
    const reloaded = restarted.getOverview().workflows.find((w) => w.id === created.data.workflowId);
    assert.ok(reloaded, "workflow must survive simulated restart");
    assert.equal(reloaded.trigger.kind, "weekly");
    assert.equal(reloaded.trigger.day, 5);
    assert.equal(reloaded.trigger.minuteOfDay, 1020);
    assert.equal(reloaded.trigger.timezone, "Asia/Kolkata");
    assert.equal(reloaded.enabled, false);
    assert.deepEqual(reloaded.steps.map((s) => s.action), ["docs.search", "summary.build", "report.save"]);
    assert.equal(reloaded.parameters.find((p) => p.name === "reportFolder").defaultValue, reportsDir);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.5 Step 3: actual scheduled workflow execution with injectable clock (TZ, due/before/after, dedup, approval gate, missed run, revoked folder, recovery)", async () => {
  const root = mkdtempSync(join(tmpdir(), "qz-p125-sched-"));
  try {
    const reportsDir = join(root, "reports");
    const docsDir = join(root, "docs");
    const wfFile = join(root, "workflows.json");
    mkdirSync(reportsDir, { recursive: true });
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "notes.md"), "Important Friday status update\n");

    let docState = null;
    const docLibrary = createDocumentLibrary({
      loadState: () => docState,
      saveState: (s) => { docState = structuredClone(s); },
    });
    docLibrary.addFolder({ path: docsDir, label: "Docs" });
    await docLibrary.reindex({ force: true });

    let allowReports = true;
    const store = makeTempWorkflowStore(wfFile);
    const makeEngine = () => createWorkflowEngine({
      ...store,
      services: {
        loadTasks: () => [{ id: "t1", title: "Send Friday digest", done: false }],
        docSearch: (opts) => docLibrary.search(opts),
        isApprovedFolder: (p) => allowReports && resolve(String(p || "")).startsWith(resolve(reportsDir)),
      },
    });

    // Reference: Thursday 2026-10-29 10:00 IST (04:30 UTC)
    const thuMorning = Date.parse("2026-10-29T04:30:00.000Z");
    const fri1659Ist = new Date("2026-10-30T11:29:00.000Z"); // 16:59 IST
    const fri1700Ist = new Date("2026-10-30T11:30:00.000Z"); // 17:00 IST (EXACT due instant!)
    const fri1705Ist = new Date("2026-10-30T11:35:00.000Z"); // 17:05 IST (repeat tick)
    const nextFri1700Ist = new Date("2026-11-06T11:30:00.000Z"); // Following Friday 17:00 IST

    // Verify timezone calculation: 17:00 Asia/Kolkata = 11:30 UTC
    const nextIso = computeNextRun({ kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata" }, { enabled: true, fromMs: thuMorning });
    assert.equal(nextIso, fri1700Ist.toISOString(), "17:00 Asia/Kolkata must schedule at 11:30 UTC");

    let engine = makeEngine();

    // A) Disabled workflow never executes when due
    const wfDisabled = engine.createWorkflow({
      name: "Disabled Friday",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      steps: [{ id: "s1", action: "tasks.list", args: {} }],
      enabled: false,
    }, { nowMs: thuMorning });
    assert.equal((await engine.runDueWorkflows({ now: fri1700Ist })).length, 0);

    // B) Enabled Friday workflow saving a report
    const wfReport = engine.createWorkflow({
      name: "Friday Report",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      parameters: [{ name: "reportFolder", type: "folder", required: true, defaultValue: reportsDir }],
      steps: [
        { id: "s1", action: "docs.search", args: { query: "", days: 7 }, required: false },
        { id: "s2", action: "summary.build", args: { title: "Friday Digest" }, required: true },
        { id: "s3", action: "report.save", args: { folder: "{{reportFolder}}", fileName: "friday-digest.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: thuMorning });
    assert.equal(wfReport.nextRunAt, fri1700Ist.toISOString());

    // Before due time -> nothing runs
    const fri1File = join(reportsDir, "friday-digest-2026-10-30-1700.md");
    const fri2File = join(reportsDir, "friday-digest-2026-11-06-1700.md");
    assert.equal((await engine.runDueWorkflows({ now: fri1659Ist })).length, 0);
    assert.equal(existsSync(fri1File), false);

    // At due time -> runs, verifies occurrence-specific report on disk, advances nextRunAt to next Friday
    const atDue = await engine.runDueWorkflows({ now: fri1700Ist });
    assert.equal(atDue.length, 1);
    assert.equal(atDue[0].workflowId, wfReport.id);
    assert.equal(atDue[0].status, "VERIFIED");
    assert.equal(atDue[0].verified, true);
    assert.equal(existsSync(fri1File), true);
    const fri1Bytes = readFileSync(fri1File);
    assert.match(fri1Bytes.toString("utf8"), /notes\.md/);

    // Repeat tick 5 min later -> MUST NOT execute a second time
    const repeat = await engine.runDueWorkflows({ now: fri1705Ist });
    assert.equal(repeat.length, 0, "nextRunAt already advanced past this Friday");
    // Even if nextRunAt were forced back manually, durable occurrence key blocks duplicate!
    const rawState = store.loadState();
    rawState.workflows.find((w) => w.id === wfReport.id).nextRunAt = fri1700Ist.toISOString();
    store.saveState(rawState);
    const dupRes = await engine.runDueWorkflows({ now: fri1705Ist });
    assert.equal(dupRes[0].status, "duplicate");
    assert.equal(dupRes[0].skipped, true);

    // Simulate restart before next Friday & run THE SAME report-producing workflow (wfReport)
    const stateBeforeFri2 = store.loadState();
    stateBeforeFri2.workflows.find((w) => w.id === wfReport.id).nextRunAt = nextFri1700Ist.toISOString();
    store.saveState(stateBeforeFri2);
    engine = makeEngine();
    const fri2Out = await engine.runDueWorkflows({ now: nextFri1700Ist });
    const fri2Rec = fri2Out.find((o) => o.workflowId === wfReport.id);
    assert.equal(fri2Rec.status, "VERIFIED");
    assert.equal(fri2Rec.verified, true);
    assert.equal(existsSync(fri2File), true);
    assert.deepEqual(readFileSync(fri1File), fri1Bytes, "Friday 1 report must stay byte-identical after Friday 2");

    // C) Pending approval gate pauses and never duplicates
    const wfApproval = engine.createWorkflow({
      name: "Gated Routine",
      trigger: { kind: "daily", minuteOfDay: 540, timezone: "UTC", label: "daily at 09:00 UTC" },
      steps: [
        { id: "s1", action: "tasks.list", args: {} },
        { id: "s2", action: "approval.gate", args: { message: "Approve before running" } },
        { id: "s3", action: "summary.build", args: { title: "Approved" } },
      ],
      enabled: true,
    }, { nowMs: Date.parse("2026-10-30T08:00:00.000Z") });
    const gated = await engine.runDueWorkflows({ now: new Date("2026-10-30T09:00:00.000Z") });
    assert.equal(gated.find((o) => o.workflowId === wfApproval.id).status, "AWAITING_APPROVAL");
    assert.equal(gated.find((o) => o.workflowId === wfApproval.id).verified, false);

    // D) Missed schedule (> grace window) -> skip_and_record, never auto-replayed
    const wfMissed = engine.createWorkflow({
      name: "Missed Routine",
      trigger: { kind: "daily", minuteOfDay: 600, timezone: "UTC", label: "daily at 10:00 UTC" },
      steps: [{ id: "s1", action: "tasks.list", args: {} }],
      enabled: true,
    }, { nowMs: Date.parse("2026-10-30T08:00:00.000Z") });
    const missed = await engine.runDueWorkflows({ now: new Date("2026-10-30T13:00:00.000Z") }); // 3h late
    const missedEntry = missed.find((o) => o.workflowId === wfMissed.id);
    assert.equal(missedEntry.status, "missed");
    assert.equal(missedEntry.skipped, true);
    const savedMissed = engine.getOverview().workflows.find((w) => w.id === wfMissed.id);
    assert.equal(savedMissed.lastMissedRun.policy, "skip_and_record");

    // E) Revoked folder permission -> fails honestly (does not report VERIFIED)
    allowReports = false;
    const wfRevoked = engine.createWorkflow({
      name: "Revoked Folder Routine",
      trigger: { kind: "daily", minuteOfDay: 660, timezone: "UTC", label: "daily at 11:00 UTC" },
      parameters: [{ name: "reportFolder", type: "folder", required: true, defaultValue: reportsDir }],
      steps: [
        { id: "s1", action: "summary.build", args: { title: "Revoked" } },
        { id: "s2", action: "report.save", args: { folder: "{{reportFolder}}", fileName: "revoked.md" } },
      ],
      enabled: true,
    }, { nowMs: Date.parse("2026-10-30T08:00:00.000Z") });
    const revOut = await engine.runDueWorkflows({ now: new Date("2026-10-30T11:00:00.000Z") });
    assert.equal(revOut.find((o) => o.workflowId === wfRevoked.id).verified, false);
    assert.equal(existsSync(join(reportsDir, "revoked.md")), false);
    assert.equal(existsSync(join(reportsDir, "revoked-2026-10-30-1100.md")), false);

    // F) Previous interrupted execution -> reconciled to RECOVERY_REQUIRED, refused automatic replay
    const wfRec = engine.createWorkflow({
      name: "Interrupted Routine",
      trigger: { kind: "daily", minuteOfDay: 720, timezone: "UTC", label: "daily at 12:00 UTC" },
      steps: [{ id: "s1", action: "tasks.list", args: {} }],
      enabled: true,
    }, { nowMs: Date.parse("2026-10-30T08:00:00.000Z") });
    const st = store.loadState();
    const target = st.workflows.find((w) => w.id === wfRec.id);
    target.nextRunAt = "2026-10-30T12:00:00.000Z";
    st.executions.push({
      executionId: "exec-stuck",
      workflowId: wfRec.id,
      workflowName: wfRec.name,
      workflowVersion: 1,
      status: "RUNNING",
      startedAt: "2026-10-30T11:59:00.000Z",
      triggerKey: `sched:${wfRec.id}:v1:2026-10-30T11:59:00.000Z`,
      checkpoint: { inFlightStep: { action: "report.save" } },
      stepResults: [],
    });
    st.triggerRecords[`sched:${wfRec.id}:v1:2026-10-30T11:59:00.000Z`] = {
      triggerKey: `sched:${wfRec.id}:v1:2026-10-30T11:59:00.000Z`,
      executionId: "exec-stuck",
      workflowId: wfRec.id,
      workflowVersion: 1,
      status: "in_flight",
      startedAt: "2026-10-30T11:59:00.000Z",
    };
    target.status = "RECOVERY_REQUIRED";
    target.lastExecution = { executionId: "exec-stuck", status: "RECOVERY_REQUIRED", at: "2026-10-30T11:59:00.000Z", verified: false };
    store.saveState(st);
    const recRes = await makeEngine().runDueWorkflows({ now: new Date("2026-10-30T12:00:00.000Z") });
    assert.equal(recRes.find((o) => o.workflowId === wfRec.id).status, "recovery_required");
    assert.equal(recRes.find((o) => o.workflowId === wfRec.id).skipped, true);

    // Silence unused variable lint
    assert.ok(wfDisabled.id);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.5 Step 4: audited contract fixes across docs_compare, docs_ask, docs_search (Indian amount & FY), organize_plan & workflow docs.compare", async () => {
  const root = mkdtempSync(join(tmpdir(), "qz-p125-audit-"));
  try {
    const docsDir = join(root, "docs");
    mkdirSync(docsDir, { recursive: true });
    const v1 = join(docsDir, "proposal-v1.md");
    const v2 = join(docsDir, "proposal-v2.md");
    const fyDoc = join(docsDir, "gst-fy.md");
    writeFileSync(v1, "Proposal v1\nTotal: ₹1,00,000\n");
    writeFileSync(v2, "Proposal v2\nTotal: ₹1,20,000\n");
    const lastFy = indianFinancialYearRange(new Date(), { offsetYears: -1 });
    writeFileSync(fyDoc, `GST Summary ${lastFy.label}\nAmount: ₹1,25,000\n`);

    let docState = null;
    let orgState = null;
    let wfState = null;
    const docLibrary = createDocumentLibrary({ loadState: () => docState, saveState: (s) => { docState = structuredClone(s); } });
    docLibrary.addFolder({ path: docsDir, label: "Docs" });
    await docLibrary.reindex({ force: true });

    const fileOrganizer = createFileOrganizer({ loadState: () => orgState, saveState: (s) => { orgState = structuredClone(s); } });
    const [folder] = fileOrganizer.approveFolders([{ path: docsDir, label: "Docs" }]);

    const workflowStudio = createWorkflowEngine({
      loadState: () => wfState,
      saveState: (s) => { wfState = structuredClone(s); },
      services: { docCompare: (opts) => docLibrary.compare(opts) },
    });

    const tools = new Map(buildFlagshipTools({ docLibrary, fileOrganizer, workflowStudio }).map((t) => [t.name, t]));

    // 1. docs_compare uses nested diff.left.fileName / diff.right.fileName (not raw paths/undefined)
    const cmp = await tools.get("docs_compare").run({ leftPath: v1, rightPath: v2 });
    assert.equal(cmp.ok, true);
    assert.match(cmp.output, /Compared proposal-v1\.md vs proposal-v2\.md: 2 line\(s\) removed, 2 line\(s\) added/);

    // 2. docs_search matches word-form Indian amount "one lakh twenty thousand" -> ₹1,20,000
    const amtSearch = await tools.get("docs_search").run({ query: "one lakh twenty thousand" });
    assert.equal(amtSearch.ok, true);
    assert.ok(amtSearch.data.count >= 1, "must match document containing ₹1,20,000");
    assert.equal(amtSearch.data.parsedAmount, 120_000);
    assert.equal(amtSearch.data.matchedVia, "indian_amount");

    // 3. docs_search interprets "previous financial year" -> FY label
    const fySearch = await tools.get("docs_search").run({ query: "previous financial year" });
    assert.equal(fySearch.ok, true);
    assert.equal(fySearch.data.financialYear.label, lastFy.label);
    assert.ok(fySearch.data.count >= 1);

    // 4. docs_ask formats real citation titles, surfaces warnings & preserves grounded=false
    const askHit = await tools.get("docs_ask").run({ question: "proposal total" });
    assert.equal(askHit.ok, true);
    assert.equal(askHit.data.grounded, true);
    assert.match(askHit.output, /proposal-v\d\.md/);
    const askMiss = await tools.get("docs_ask").run({ question: "unicorn astronomy quantum soup" });
    assert.equal(askMiss.ok, true);
    assert.equal(askMiss.data.grounded, false);

    // 5. organize_plan explicitly surfaces needsClarification on delete refusal (no fake "Preview plan undefined")
    const orgClarify = await tools.get("organize_plan").run({
      folderId: folder.id,
      request: "delete all old files permanently",
    });
    assert.equal(orgClarify.ok, false);
    assert.equal(orgClarify.data.needsClarification, true);
    assert.doesNotMatch(orgClarify.output, /undefined/);

    // 6. Workflow docs.compare step reports real +N / -M counts (not +0 / -0)
    const wfCmp = workflowStudio.createWorkflow({
      name: "Compare v1 v2",
      steps: [{ id: "s1", action: "docs.compare", args: { leftPath: v1, rightPath: v2 } }],
    });
    const wfExec = await workflowStudio.executeWorkflow({ workflowId: wfCmp.id });
    assert.equal(wfExec.status, "VERIFIED");
    assert.match(wfExec.stepResults[0].summary, /\+2 \/ -2 lines/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.5 Step 5 & 6: real POST /api/chat -> runAgent() -> simulated provider -> tools -> persisted state (multi-turn, ambiguity, isolation, concurrency)", async () => {
  const root = mkdtempSync(join(tmpdir(), "qz-p125-chat-"));
  const dataDir = join(root, "data");
  const wsDir = join(root, "ws");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  const capturedRequests = [];
  const fakeOllama = createServer(async (req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ models: [{ name: "sim-model:latest" }] }));
    }
    if (req.url === "/api/chat" && req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      capturedRequests.push(body);
      const msgs = body.messages || [];
      const last = msgs[msgs.length - 1];
      const userMsg = [...msgs].reverse().find((m) => m.role === "user")?.content || "";
      const refMsg = msgs.find((m) => m.role === "system" || m.role === "user" && String(m.content).includes("referent"))?.content || "";
      const allText = msgs.map((m) => `${m.role}:${m.content || ""}`).join("\n");

      const send = (message) => {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.write(`${JSON.stringify({ model: "sim-model:latest", message, done: true, eval_count: 12 })}\n`);
        res.end();
      };

      // Simulated deterministic provider responding strictly after inspecting real tool messages & referents
      if (last.role === "tool") {
        return send({ role: "assistant", content: `Tool result: ${last.content}` });
      }
      if (/create a task to prepare my presentation/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "add_task", arguments: { title: "prepare my presentation" } } }] });
      }
      if (/change it to friday/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "update_task", arguments: { match: "prepare my presentation", due: "Friday" } } }] });
      }
      if (/make that 4 pm/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "update_task", arguments: { match: "prepare my presentation", due: "4 PM" } } }] });
      }
      if (/actually cancel it/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "cancel_task", arguments: { title: "prepare my presentation" } } }] });
      }
      if (/what did you cancel/i.test(userMsg)) {
        const cancelled = /cancelled task:\s*([^"\n]+)/i.exec(allText)?.[1] || "unknown";
        return send({ role: "assistant", content: `I cancelled: ${cancelled.trim()}` });
      }
      if (/add duplicate deck task/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "add_task", arguments: { title: "review deck notes" } } }] });
      }
      if (/add second deck task/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "add_task", arguments: { title: "update deck slides" } } }] });
      }
      if (/cancel deck/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "cancel_task", arguments: { title: "deck" } } }] });
      }
      if (/nonexistent task/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "cancel_task", arguments: { title: "does-not-exist-xyz" } } }] });
      }
      if (/what is 2 plus 2/i.test(userMsg)) {
        return send({ role: "assistant", content: "4" });
      }
      if (/alpha session note/i.test(userMsg)) {
        return send({ role: "assistant", content: "", tool_calls: [{ function: { name: "add_task", arguments: { title: "alpha-only task" } } }] });
      }
      if (/check beta referents/i.test(userMsg)) {
        const leaked = /alpha-only task/i.test(allText) || /alpha-only task/i.test(refMsg);
        return send({ role: "assistant", content: leaked ? "LEAKED" : "ISOLATED" });
      }
      return send({ role: "assistant", content: `Simulated reply to: ${userMsg}` });
    }
    res.writeHead(404);
    res.end();
  });

  const ollamaPort = await freePort();
  const appPort = await freePort();
  await new Promise((r) => fakeOllama.listen(ollamaPort, "127.0.0.1", r));

  const child = spawn(process.execPath, ["src/index.js"], {
    env: {
      ...process.env,
      PINCH_DATA: dataDir,
      QUASNOOZE_DATA: dataDir,
      PINCH_WORKSPACE: wsDir,
      PINCH_PORT: String(appPort),
      QUASNOOZE_PORT: String(appPort),
      LLM_PROVIDER: "ollama",
      OLLAMA_URL: `http://127.0.0.1:${ollamaPort}`,
      OLLAMA_MODEL: "sim-model:latest",
      QUASNOOZE_NO_AUTOSTART: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    const baseUrl = `http://127.0.0.1:${appPort}`;
    await waitHealth(baseUrl);

    const readTasks = () => existsSync(join(dataDir, "tasks.json"))
      ? JSON.parse(readFileSync(join(dataDir, "tasks.json"), "utf8"))
      : [];

    // 1. Multi-turn task lifecycle over real HTTP POST /api/chat
    const s1 = "p125-main";
    const r1 = await sendChat(baseUrl, { sessionId: s1, text: "Create a task to prepare my presentation." });
    assert.match(r1.text, /prepare my presentation/i);
    assert.equal(readTasks().length, 1);

    // Unrelated question in between MUST not wipe task referent (referents are
    // intentionally in-memory with 10-min TTL in src/store.js; assert directly
    // against what runAgent() actually sent to the provider boundary).
    const rUnrel = await sendChat(baseUrl, { sessionId: s1, text: "What is 2 plus 2?" });
    assert.ok(rUnrel.text.includes("4"));
    const lastReqJson = JSON.stringify(capturedRequests[capturedRequests.length - 1]?.messages || []);
    assert.match(lastReqJson, /prepare my presentation/i, "runAgent() must retain task referent across unrelated question");

    const r2 = await sendChat(baseUrl, { sessionId: s1, text: "Change it to Friday." });
    assert.match(r2.text, /Updated task/i);
    assert.equal(new Date(readTasks()[0].dueAt).getDay(), 5);

    // Failed action MUST not silently overwrite or delete the valid task
    const rFail = await sendChat(baseUrl, { sessionId: s1, text: "Cancel nonexistent task." });
    assert.match(rFail.text, /No open task matching/i);
    assert.equal(readTasks().length, 1);

    const r3 = await sendChat(baseUrl, { sessionId: s1, text: "Make that 4 PM." });
    assert.match(r3.text, /Updated task/i);
    const updatedAt = new Date(readTasks()[0].dueAt);
    assert.equal(updatedAt.getDay(), 5, "clock-only follow-up keeps Friday");
    assert.equal(updatedAt.getHours(), 16, "4 PM = 16:00");

    const r4 = await sendChat(baseUrl, { sessionId: s1, text: "Actually cancel it." });
    assert.match(r4.text, /Cancelled task/i);
    const afterCancel = readTasks();
    assert.equal(afterCancel.filter((t) => !t.done && !t.cancelled).length, 0, "no open tasks should remain");
    assert.equal(afterCancel.length, 1, "cancelled task must be retained in history");
    assert.equal(afterCancel[0].cancelled, true);
    assert.equal(afterCancel[0].done, false);

    const r5 = await sendChat(baseUrl, { sessionId: s1, text: "What did you cancel?" });
    assert.match(r5.text, /prepare my presentation/i);

    // 2. Two similarly named tasks -> cancel must refuse to guess
    await sendChat(baseUrl, { sessionId: s1, text: "Add duplicate deck task." });
    await sendChat(baseUrl, { sessionId: s1, text: "Add second deck task." });
    assert.equal(readTasks().filter((t) => !t.done && !t.cancelled).length, 2);
    const rAmb = await sendChat(baseUrl, { sessionId: s1, text: "Cancel deck." });
    assert.match(rAmb.text, /Multiple open tasks match/i);
    assert.equal(readTasks().filter((t) => !t.done && !t.cancelled).length, 2, "must not cancel either ambiguous task");

    // 3. Cross-session isolation + simultaneous conversations
    const [alphaRes, betaRes] = await Promise.all([
      sendChat(baseUrl, { sessionId: "session-alpha", text: "Alpha session note." }),
      sendChat(baseUrl, { sessionId: "session-beta", text: "Check beta referents." }),
    ]);
    assert.match(alphaRes.text, /alpha-only task/i);
    assert.equal(betaRes.text.trim(), "ISOLATED");
    assert.ok(capturedRequests.length >= 10, "simulated provider must have received real agent requests");
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => child.once("exit", r));
    await new Promise((r) => fakeOllama.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.5 Step 7: referent-preserving tool scoping & exact 8192-token context budget measurements", () => {
  const docRef = { targets: { document: { tool: "docs_ask", target: "/a.md" } } };
  const orgRef = { targets: { organize: { tool: "organize_plan", target: "plan-1" } } };
  const wfRef = { targets: { workflow: { tool: "workflow_create", target: "wf-1" } } };

  const cases = [
    { prompt: "Compare those two.", ref: docRef, expectAny: ["docs_compare"] },
    { prompt: "Save that.", ref: docRef, expectAny: ["workflow_create"] },
    { prompt: "Undo it.", ref: orgRef, expectAny: ["organize_undo"] },
    { prompt: "Do that every Friday.", ref: null, expectAny: ["workflow_create"] },
    { prompt: "Use the same folder.", ref: orgRef, expectAny: ["organize_plan"] },
    { prompt: "Show the previous version.", ref: docRef, expectAny: ["docs_compare", "docs_search"] },
    { prompt: "Exclude PDFs this time.", ref: orgRef, expectAny: ["organize_plan"] },
    { prompt: "Cancel that routine.", ref: wfRef, expectAny: ["workflow_list", "workflow_create"] },
  ];
  for (const c of cases) {
    const selected = selectFlagshipToolNames(c.prompt, c.ref);
    for (const toolName of c.expectAny) {
      assert.ok(selected.has(toolName), `Prompt "${c.prompt}" must keep ${toolName} available`);
    }
  }

  // Referent extraction covers docs_ask, organize_undo, workflow_run
  const ref = summarizeTurnReferents({
    executed: [
      { name: "docs_ask", args: { question: "GST total" }, result: { ok: true, sources: [{ path: "/gst.md", title: "gst.md" }] }, effectiveOk: true },
      { name: "organize_undo", args: { batchId: "b_42" }, result: { ok: true }, effectiveOk: true },
      { name: "workflow_run", args: { workflowId: "wf_99" }, result: { ok: true }, effectiveOk: true },
    ],
  });
  assert.equal(ref.targets.document.target, "/gst.md");
  assert.equal(ref.targets.organize.target, "b_42");
  assert.equal(ref.targets.workflow.target, "wf_99");

  // Exact 8192-token budget verification (prompt budget = 8192 - 2048 = 6144)
  // Register all 10 flagship tools so the 8k budget measurement reflects real production server state (44-45 schemas).
  registerFlagshipTools({
    docLibrary: createDocumentLibrary({ loadState: () => null, saveState: () => {} }),
    fileOrganizer: createFileOrganizer({ loadState: () => null, saveState: () => {} }),
    workflowStudio: createWorkflowEngine({ loadState: () => null, saveState: () => {} }),
  });
  const ordinaryTools = toolSchemas({ includeTool: (n) => !FLAGSHIP_TOOL_NAMES.has(n) });
  const scopedDocTools = toolSchemas({
    includeTool: (n) => !FLAGSHIP_TOOL_NAMES.has(n) || selectFlagshipToolNames("compare those two", docRef).has(n),
  });
  assert.equal(ordinaryTools.length, 45);
  assert.equal(scopedDocTools.length, 48);
  const sysPromptTokens = approxTokens("x".repeat(4200));
  const ordinaryToolTokens = approxTokens(JSON.stringify(ordinaryTools));
  const scopedDocToolTokens = approxTokens(JSON.stringify(scopedDocTools));
  assert.ok(sysPromptTokens + ordinaryToolTokens < 6144, `ordinary turn (${sysPromptTokens + ordinaryToolTokens}) must fit < 6144`);
  assert.ok(sysPromptTokens + scopedDocToolTokens < 6144, `doc-scoped turn (${sysPromptTokens + scopedDocToolTokens}) must fit < 6144`);
  const headroomTokens = 6144 - sysPromptTokens - scopedDocToolTokens;
  assert.ok(headroomTokens >= 400, `expected >= 400 tokens headroom after system + tools, got ${headroomTokens}`);
  const fitAttachment = { role: "user", content: "DOC ".repeat(300) }; // ~334 tokens fits inside measured headroom
  const fitted = fit(
    [{ role: "system", content: "x".repeat(4200) }, { role: "user", content: "old history ".repeat(200) }, fitAttachment],
    { tools: scopedDocTools, numCtx: 8192, numPredict: 2048 },
  );
  assert.equal(fitted.overflow, false);
  assert.ok(fitted.messages.some((m) => m.content === fitAttachment.content), "newest attachment fitting headroom must survive without truncation");
  assert.ok(TOOL_MAP.has("workflow_create"));
});

test("Phase 12.5 Step 8: date/time edge cases & Indian English helpers end to end", () => {
  const NOW = new Date(2026, 9, 28, 10, 0, 0, 0); // Wed 2026-10-28 10:00 local

  assert.equal(parseWhen("tomorrow evening at six", NOW).at.getHours(), 18);
  assert.equal(parseWhen("day after tomorrow", NOW).at.getDate(), 30);
  const fri4 = parseWhen("Friday at 4 PM", NOW);
  assert.equal(fri4.at.getDay(), 5);
  assert.equal(fri4.at.getHours(), 16);
  const nextFri = parseWhen("next Friday", NOW);
  assert.equal(nextFri.at.getDay(), 5);
  assert.ok(nextFri.at.getDate() !== 30 || nextFri.at.getMonth() !== 9, "next Friday from Wed must advance past 2-day Friday");

  assert.deepEqual(parseClock("midnight"), { h: 0, m: 0 });
  assert.deepEqual(parseClock("noon"), { h: 12, m: 0 });
  assert.equal(parseWhen("half past six", NOW).at.getHours(), 6);
  assert.equal(parseWhen("half past six", NOW).at.getMinutes(), 30);
  assert.equal(parseWhen("half past six evening", NOW).at.getHours(), 18);
  assert.equal(parseWhen("half past six evening", NOW).at.getMinutes(), 30);
  assert.equal(parseWhen("quarter to seven", NOW).at.getHours(), 6);
  assert.equal(parseWhen("quarter to seven", NOW).at.getMinutes(), 45);

  // Month-end & year-end rollover
  const monthEnd = new Date(2026, 0, 31, 10, 0, 0, 0); // Jan 31
  assert.equal(parseWhen("tomorrow", monthEnd).at.getMonth(), 1);
  assert.equal(parseWhen("tomorrow", monthEnd).at.getDate(), 1);
  const yearEnd = new Date(2026, 11, 31, 10, 0, 0, 0); // Dec 31
  assert.equal(parseWhen("tomorrow", yearEnd).at.getFullYear(), 2027);

  // Valid leap day (2028-02-29) vs INVALID leap day (2026-02-29) & invalid calendar date (2026-04-31)
  assert.equal(parseWhen("2028-02-29 14:30", NOW).at.getDate(), 29);
  assert.equal(parseWhen("2026-02-29 14:30", NOW), null, "2026 is not a leap year");
  assert.equal(parseWhen("2026-04-31 10:00", NOW), null, "April has 30 days");

  // Past deadlines & invalid explicit clock times inside relative phrases MUST return null
  assert.equal(parseWhen("2025-01-01 14:30", NOW), null, "past ISO datetime must not fall through to clock matcher");
  assert.equal(parseWhen("tomorrow at 25:00", NOW), null, "invalid clock must not silently fall back to 09:00");
  assert.equal(parseWhen("tomorrow at 13pm", NOW), null, "invalid meridiem clock must not silently fall back to 09:00");

  // Indian English amounts
  assert.equal(parseIndianAmount("one lakh"), 100_000);
  assert.equal(parseIndianAmount("one lakh twenty thousand"), 120_000);
  assert.equal(parseIndianAmount("two crore fifty lakh"), 25_000_000);
  assert.equal(parseIndianAmount("₹1,25,000"), 125_000);
  assert.equal(formatInr(125_000), "₹1,25,000");
  const prevFy = indianFinancialYearRange(new Date(2026, 9, 28), { offsetYears: -1 });
  assert.deepEqual(prevFy, { startIso: "2025-04-01", endIso: "2026-03-31", label: "FY 2025-26" });
});
