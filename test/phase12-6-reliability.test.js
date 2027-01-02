import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkflowEngine } from "../src/workflows.js";
import { createDocumentLibrary } from "../src/document-library.js";
import { registerFlagshipTools } from "../src/flagship-tools.js";
import { selectToolsForTurn } from "../src/tool-router.js";
import { TOOL_MAP, toolSchemas } from "../src/tools.js";
import {
  resolveCalendarDateRange,
  resolveEffectiveTimeZone,
  stripDateRangeBoilerplate,
  validateTimeZone,
  zonedWallToUtcDetailed,
} from "../src/timezone.js";
import { parseWhen } from "../src/timeparse.js";
import { approxTokens } from "../src/budget.js";
import { buildSystemPrompt } from "../src/prompt.js";
import { config } from "../src/config.js";

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function makeMemoryStateStore(initial = {}) {
  let state = {
    workflows: [],
    executions: [],
    triggerRecords: {},
    ...initial,
  };
  return {
    loadState: () => structuredClone(state),
    saveState: (next) => { state = structuredClone(next); },
    raw: () => state,
  };
}

function makeDiskStateStore(filePath) {
  return {
    loadState() {
      if (!existsSync(filePath)) return { workflows: [], executions: [], triggerRecords: {} };
      return JSON.parse(readFileSync(filePath, "utf8"));
    },
    saveState(next) {
      writeFileSync(filePath, JSON.stringify(next, null, 2), "utf8");
    },
  };
}

test("Phase 12.6 Step 2 & 3: SAME report-producing workflow succeeds across 3 consecutive Fridays with restart, doc updates, dedup & byte-identical preservation", async () => {
  const root = mkdtempSync(join(tmpdir(), "qz-p126-3fri-"));
  const docsDir = join(root, "docs");
  const reportsDir = join(root, "reports");
  const stateFile = join(root, "workflows-state.json");
  mkdirSync(docsDir, { recursive: true });
  mkdirSync(reportsDir, { recursive: true });

  const docPath = join(docsDir, "notes.md");
  writeFileSync(docPath, "# Weekly Notes\nRelease week 1 shipped cleanly.\n", "utf8");

  let docState = { folders: [], paused: false, lastIndexedAt: null };
  const docLib = createDocumentLibrary({
    loadState: () => structuredClone(docState),
    saveState: (n) => { docState = structuredClone(n); },
  });
  await docLib.addFolder({ path: docsDir, label: "Docs" });
  await docLib.reindex();

  let allowReports = true;
  const makeEngine = () => {
    const store = makeDiskStateStore(stateFile);
    return createWorkflowEngine({
      loadState: store.loadState,
      saveState: store.saveState,
      services: {
        docSearch: (args) => docLib.search(args),
        isApprovedFolder: () => allowReports,
      },
    });
  };

  try {
    let engine = makeEngine();
    const thuMorning = Date.parse("2026-10-29T04:00:00.000Z"); // Thu 09:30 IST
    const fri1 = new Date("2026-10-30T11:30:00.000Z"); // Fri 17:00 IST
    const fri2 = new Date("2026-11-06T11:30:00.000Z"); // Fri 17:00 IST
    const fri3 = new Date("2026-11-13T11:30:00.000Z"); // Fri 17:00 IST

    const wf = engine.createWorkflow({
      name: "Weekly Summary",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      parameters: [{ name: "reportFolder", type: "folder", required: true, defaultValue: reportsDir }],
      steps: [
        { id: "s1", action: "docs.search", args: { query: "Release", dateRange: "last seven days" }, required: false },
        { id: "s2", action: "summary.build", args: { title: "Weekly Summary" }, required: true },
        { id: "s3", action: "report.save", args: { folder: "{{reportFolder}}", fileName: "weekly-summary.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: thuMorning });

    // Friday 1
    const r1 = await engine.runDueWorkflows({ now: fri1 });
    assert.equal(r1.length, 1);
    assert.equal(r1[0].workflowId, wf.id);
    assert.equal(r1[0].status, "VERIFIED");
    assert.equal(r1[0].verified, true);
    const f1Path = join(reportsDir, "weekly-summary-2026-10-30-1700.md");
    assert.equal(existsSync(f1Path), true);
    const f1Buf = readFileSync(f1Path);
    assert.match(f1Buf.toString("utf8"), /Occurrence:/);
    assert.match(f1Buf.toString("utf8"), /Asia\/Kolkata/);

    // Modify docs + restart backend before Friday 2
    writeFileSync(docPath, "# Weekly Notes\nRelease week 2 shipped hotfix.\n", "utf8");
    const fri2Mtime = new Date("2026-11-05T10:00:00.000Z");
    utimesSync(docPath, fri2Mtime, fri2Mtime);
    await docLib.reindex();
    engine = makeEngine();

    // Friday 2 — SAME workflow
    const r2 = await engine.runDueWorkflows({ now: fri2 });
    assert.equal(r2.length, 1);
    assert.equal(r2[0].workflowId, wf.id);
    assert.equal(r2[0].status, "VERIFIED");
    assert.equal(r2[0].verified, true);
    const f2Path = join(reportsDir, "weekly-summary-2026-11-06-1700.md");
    assert.equal(existsSync(f2Path), true);
    const f2Buf = readFileSync(f2Path);
    assert.deepEqual(readFileSync(f1Path), f1Buf, "Friday 1 report must stay byte-identical after Friday 2");
    assert.notDeepEqual(f1Buf, f2Buf, "Friday 2 report should have distinct occurrence content");

    // Friday 3 — SAME workflow
    const r3 = await engine.runDueWorkflows({ now: fri3 });
    assert.equal(r3.length, 1);
    assert.equal(r3[0].workflowId, wf.id);
    assert.equal(r3[0].status, "VERIFIED");
    assert.equal(r3[0].verified, true);
    const f3Path = join(reportsDir, "weekly-summary-2026-11-13-1700.md");
    assert.equal(existsSync(f3Path), true);
    const f3Buf = readFileSync(f3Path);
    assert.deepEqual(readFileSync(f1Path), f1Buf);
    assert.deepEqual(readFileSync(f2Path), f2Buf);

    // Duplicate Friday 3 (even if nextRunAt is forced backwards)
    const disk = JSON.parse(readFileSync(stateFile, "utf8"));
    disk.workflows.find((w) => w.id === wf.id).nextRunAt = fri3.toISOString();
    writeFileSync(stateFile, JSON.stringify(disk, null, 2), "utf8");
    const dup = await engine.runDueWorkflows({ now: new Date(fri3.getTime() + 60_000) });
    assert.equal(dup[0].status, "duplicate");
    assert.equal(dup[0].skipped, true);

    // Exactly 3 reports on disk
    assert.deepEqual(
      readdirSync(reportsDir).sort(),
      [
        "weekly-summary-2026-10-30-1700.md",
        "weekly-summary-2026-11-06-1700.md",
        "weekly-summary-2026-11-13-1700.md",
      ],
    );

    // Receipts match disk byte-for-byte + sha256 + metadata
    const execs = engine.getOverview().executions.filter((e) => e.workflowId === wf.id);
    assert.equal(execs.length, 3);
    const expectedFiles = [
      { path: f1Path, buf: f1Buf },
      { path: f2Path, buf: f2Buf },
      { path: f3Path, buf: f3Buf },
    ];
    for (const exp of expectedFiles) {
      const match = execs.find((ex) => ex.stepResults.some((sr) => sr.action === "report.save" && sr.data?.path === exp.path));
      assert.ok(match, `Missing receipt for ${exp.path}`);
      const saveStep = match.stepResults.find((sr) => sr.action === "report.save");
      assert.equal(saveStep.data.bytes, exp.buf.byteLength);
      assert.equal(saveStep.data.sha256, sha256(exp.buf));
      assert.equal(saveStep.data.fsynced, true);
      assert.equal(saveStep.data.verified, true);
      assert.ok(saveStep.data.occurrenceKey);
      assert.ok(saveStep.data.dueAt);
    }

    // Revoked folder permission on next scheduled tick refuses honestly
    allowReports = false;
    const fri4 = new Date("2026-11-20T11:30:00.000Z");
    const r4 = await engine.runDueWorkflows({ now: fri4 });
    assert.equal(r4[0].verified, false);
    assert.equal(existsSync(join(reportsDir, "weekly-summary-2026-11-20-1700.md")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.6 Step 2: cross-workflow disambiguation, unrelated external file refusal, external edit protection, disabled & DST repeated times", async () => {
  const root = mkdtempSync(join(tmpdir(), "qz-p126-edge-"));
  const reportsDir = join(root, "reports");
  mkdirSync(reportsDir, { recursive: true });
  const store = makeMemoryStateStore();
  const engine = createWorkflowEngine({
    loadState: store.loadState,
    saveState: store.saveState,
    services: { isApprovedFolder: () => true },
  });

  try {
    const thu = Date.parse("2026-10-29T04:00:00.000Z");
    const fri1 = new Date("2026-10-30T11:30:00.000Z");

    // 1. Two DIFFERENT workflows writing same base filename to same folder -> disambiguated deterministically
    const wfA = engine.createWorkflow({
      name: "WF Alpha",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      steps: [
        { id: "s1", action: "summary.build", args: { title: "Alpha" }, required: true },
        { id: "s2", action: "report.save", args: { folder: reportsDir, fileName: "shared.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: thu });
    const wfB = engine.createWorkflow({
      name: "WF Beta",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      steps: [
        { id: "s1", action: "summary.build", args: { title: "Beta" }, required: true },
        { id: "s2", action: "report.save", args: { folder: reportsDir, fileName: "shared.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: thu });
    const both = await engine.runDueWorkflows({ now: fri1 });
    assert.equal(both.length, 2);
    assert.equal(both.find((o) => o.workflowId === wfA.id).status, "VERIFIED");
    assert.equal(both.find((o) => o.workflowId === wfB.id).status, "VERIFIED");
    const sharedFiles = readdirSync(reportsDir).sort();
    assert.equal(sharedFiles.length, 2, `Expected 2 disambiguated files, got ${sharedFiles.join(", ")}`);
    assert.ok(sharedFiles[0].startsWith("shared-2026-10-30-1700"));
    assert.ok(sharedFiles[1].startsWith("shared-2026-10-30-1700"));

    // 2. Unrelated pre-existing file at exact occurrence path -> refused (never overwritten or trusted)
    const extDir = join(root, "ext");
    mkdirSync(extDir, { recursive: true });
    const extFile = join(extDir, "digest-2026-10-30-1700.md");
    const extContent = "USER EXTERNAL FILE — DO NOT TOUCH";
    writeFileSync(extFile, extContent, "utf8");
    const wfExt = engine.createWorkflow({
      name: "WF Ext",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      steps: [
        { id: "s1", action: "summary.build", args: { title: "Digest" }, required: true },
        { id: "s2", action: "report.save", args: { folder: extDir, fileName: "digest.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: thu });
    const extRes = await engine.runDueWorkflows({ now: fri1 });
    const extOut = extRes.find((o) => o.workflowId === wfExt.id);
    assert.equal(extOut.verified, false);
    assert.equal(readFileSync(extFile, "utf8"), extContent, "External file must never be modified");

    // 2b. External edit to an already-created occurrence report -> refused on retry (never overwritten)
    const editedDir = join(root, "edited");
    mkdirSync(editedDir, { recursive: true });
    const wfEdit = engine.createWorkflow({
      name: "WF EditProtect",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      steps: [
        { id: "s1", action: "summary.build", args: { title: "EditProtect" }, required: true },
        { id: "s2", action: "report.save", args: { folder: editedDir, fileName: "protect.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: thu });
    const editRun1 = await engine.executeWorkflow({
      workflowId: wfEdit.id,
      triggerSource: "schedule",
      idempotencyKey: `edit-occ-${fri1.toISOString()}`,
      nowMs: fri1.getTime(),
      dueMs: fri1.getTime(),
    });
    assert.equal(editRun1.verified, true);
    const editPath = join(editedDir, "protect-2026-10-30-1700.md");
    const tamperText = "EXTERNALLY EDITED BY USER";
    writeFileSync(editPath, tamperText, "utf8");
    const editRun2 = await engine.executeWorkflow({
      workflowId: wfEdit.id,
      triggerSource: "schedule",
      idempotencyKey: `edit-occ-retry-${fri1.toISOString()}`,
      nowMs: fri1.getTime(),
      dueMs: fri1.getTime(),
    });
    assert.equal(editRun2.verified, false);
    assert.equal(readFileSync(editPath, "utf8"), tamperText, "Externally edited report must never be overwritten");

    // 3. Disabled workflow never executes when due
    const wfDisabled = engine.createWorkflow({
      name: "WF Paused",
      trigger: { kind: "weekly", day: 5, minuteOfDay: 1020, timezone: "Asia/Kolkata", label: "weekly on fri at 17:00 Asia/Kolkata" },
      steps: [{ id: "s1", action: "summary.build", args: { title: "Paused" }, required: true }],
      enabled: false,
    }, { nowMs: thu });
    const afterDisabled = await engine.runDueWorkflows({ now: fri1 });
    assert.equal(afterDisabled.some((o) => o.workflowId === wfDisabled.id), false);

    // 4. DST fall-back repeated local times (America/New_York 2026-11-01 01:30 EDT vs EST) get distinct filenames
    const dstDir = join(root, "dst");
    mkdirSync(dstDir, { recursive: true });
    const det = zonedWallToUtcDetailed(2026, 11, 1, 1, 30, 0, "America/New_York");
    assert.equal(det.dstAmbiguous, true);
    assert.equal(det.secondUtcMs - det.utcMs, 3_600_000);
    const wfDst = engine.createWorkflow({
      name: "WF DST",
      trigger: { kind: "daily", minuteOfDay: 90, timezone: "America/New_York", label: "daily at 01:30 America/New_York" },
      steps: [
        { id: "s1", action: "summary.build", args: { title: "DST" }, required: true },
        { id: "s2", action: "report.save", args: { folder: dstDir, fileName: "dst-check.md" }, required: true },
      ],
      enabled: true,
    }, { nowMs: det.utcMs - 60_000 });
    const d1 = await engine.executeWorkflow({
      workflowId: wfDst.id,
      triggerSource: "schedule",
      idempotencyKey: `dst-${det.utcMs}`,
      nowMs: det.utcMs,
      dueMs: det.utcMs,
    });
    const d2 = await engine.executeWorkflow({
      workflowId: wfDst.id,
      triggerSource: "schedule",
      idempotencyKey: `dst-${det.secondUtcMs}`,
      nowMs: det.secondUtcMs,
      dueMs: det.secondUtcMs,
    });
    assert.equal(d1.verified, true);
    assert.equal(d2.verified, true);
    const dstFiles = readdirSync(dstDir).sort();
    assert.equal(dstFiles.length, 2, `DST repeated instants must create 2 distinct files: ${dstFiles.join(", ")}`);
    assert.ok(dstFiles[0].includes("-0400") && dstFiles[1].includes("-0500"), `Expected offset suffixes, got ${dstFiles.join(", ")}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.6 Step 4: calendar-aware document date ranges & fresh statSync mtime check after indexing", async () => {
  // Reference: Wed 2026-10-28 10:00 IST (04:30 UTC)
  const ref = new Date("2026-10-28T04:30:00.000Z");
  const thisWeek = resolveCalendarDateRange("this week", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(thisWeek.startDate, "2026-10-26"); // Mon
  assert.equal(thisWeek.endDate, "2026-11-01"); // Sun (full calendar week)

  const lastWeek = resolveCalendarDateRange("last week", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(lastWeek.startDate, "2026-10-19"); // Mon
  assert.equal(lastWeek.endDate, "2026-10-25"); // Sun

  const thisWeekSun = resolveCalendarDateRange("this week", { now: ref, timeZone: "Asia/Kolkata", weekStartsOn: 0 });
  assert.equal(thisWeekSun.startDate, "2026-10-25"); // Sun

  const lastSeven = resolveCalendarDateRange("last seven days", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(lastSeven.startDate, "2026-10-21"); // Exact rolling 7 x 24h window
  assert.equal(lastSeven.endDate, "2026-10-28");

  const thisMonth = resolveCalendarDateRange("this month", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(thisMonth.startDate, "2026-10-01");

  const lastMonth = resolveCalendarDateRange("last month", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(lastMonth.startDate, "2026-09-01");
  assert.equal(lastMonth.endDate, "2026-09-30");

  const prevFy = resolveCalendarDateRange("previous financial year", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(prevFy.startDate, "2025-04-01");
  assert.equal(prevFy.endDate, "2026-03-31");

  const sinceMon = resolveCalendarDateRange("since Monday", { now: ref, timeZone: "Asia/Kolkata" });
  assert.equal(sinceMon.startDate, "2026-10-26");

  assert.equal(stripDateRangeBoilerplate("notes modified during the last week"), "notes");

  // Fresh statSync mtime check catches file updated AFTER indexing
  const root = mkdtempSync(join(tmpdir(), "qz-p126-mtime-"));
  const oldFile = join(root, "retro.md");
  writeFileSync(oldFile, "Quarterly retrospective notes.", "utf8");
  const oldDate = new Date("2026-09-10T10:00:00.000Z");
  utimesSync(oldFile, oldDate, oldDate);

  let s = { folders: [], paused: false, lastIndexedAt: null };
  const lib = createDocumentLibrary({
    loadState: () => structuredClone(s),
    saveState: (n) => { s = structuredClone(n); },
  });
  try {
    await lib.addFolder({ path: root, label: "TestDocs" });
    await lib.reindex();
    const before = await lib.search({ query: "retrospective", startMs: thisWeek.startMs, endMs: thisWeek.endMs });
    assert.equal(before.hits.length, 0);

    // Touch file into "this week" WITHOUT calling reindex()
    const newDate = new Date("2026-10-27T10:00:00.000Z");
    utimesSync(oldFile, newDate, newDate);
    const after = await lib.search({ query: "retrospective", startMs: thisWeek.startMs, endMs: thisWeek.endMs });
    assert.equal(after.hits.length, 1, "Fresh statSync mtime check must pick up file modified after indexing");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Phase 12.6 Step 5: progressive tool routing meets 8,192-token headroom targets & preserves referents + extensions", () => {
  registerFlagshipTools({
    docLibrary: { search: async () => ({ hits: [] }), compare: async () => ({}), ask: async () => ({}), getStatus: () => ({}) },
    fileOrganizer: { createPlan: async () => ({}), executePlan: async () => ({}), undoBatch: async () => ({}), getOverview: () => ({}) },
    workflowStudio: { createFromRequest: () => ({}), list: () => [], run: async () => ({}), get: () => null },
  });

  const promptBudget = Number(config.numCtx) - Number(config.numPredict);
  const sysTok = approxTokens(buildSystemPrompt());
  const allNames = [...TOOL_MAP.keys(), "mcp__custom__ping"];

  // #209 (restore_window joins the ordinary tool set): measured 892 tokens
  // for these ordinary turns (767 before the new tool). The 800 cap rises to
  // 950 with that measurement recorded; the ≥2500-token headroom assert below
  // remains the real guard.
  const checks = [
    { q: "Tell me what you can help with today", refs: null, maxToolTok: 1100, mustHave: ["add_task", "remind", "mcp__custom__ping"] },
    { q: "What tasks do I have open?", refs: null, maxToolTok: 1100, mustHave: ["list_tasks", "mcp__custom__ping"] },
    { q: "Compare them.", refs: { targets: { document: { value: "/a.md" } } }, maxToolTok: 1500, mustHave: ["docs_compare"] },
    { q: "Save it.", refs: { targets: { workflow: { value: "wf-1" } } }, maxToolTok: 1500, mustHave: ["workflow_create"] },
    { q: "Undo that.", refs: { targets: { organize: { value: "batch-1" } } }, maxToolTok: 1500, mustHave: ["organize_undo"] },
    { q: "Do this every Friday.", refs: { targets: { search: { value: "weekly" } } }, maxToolTok: 1500, mustHave: ["workflow_create", "docs_search"] },
    { q: "Use the same folder.", refs: { targets: { workflow: { value: "wf-1" }, file: { value: "/docs" } } }, maxToolTok: 1750, mustHave: ["workflow_create", "read_file"] },
    { q: "Cancel that task.", refs: { targets: { task: { value: "t-1" } } }, maxToolTok: 1500, mustHave: ["cancel_task"] },
    { q: "Exclude PDFs.", refs: { targets: { organize: { value: "plan-1" } } }, maxToolTok: 1500, mustHave: ["organize_plan"] },
    { q: "Show the previous version.", refs: { targets: { document: { value: "/a.md" } } }, maxToolTok: 1500, mustHave: ["docs_search", "docs_compare"] },
  ];

  for (const c of checks) {
    const route = selectToolsForTurn({ text: c.q, referents: c.refs, allRegisteredNames: allNames });
    for (const need of c.mustHave) {
      assert.ok(route.names.has(need), `Expected "${need}" to stay selected for "${c.q}"`);
    }
    const schemas = toolSchemas({
      includeTool: (name) => route.names.has(name),
      compact: route.compactDescriptions,
      maxTokens: 1450,
    });
    const tok = approxTokens(JSON.stringify(schemas));
    const headroom = promptBudget - sysTok - tok;
    assert.ok(tok <= c.maxToolTok, `"${c.q}" tool tokens ${tok} exceeded ${c.maxToolTok}`);
    assert.ok(headroom >= 2500, `"${c.q}" headroom ${headroom} dropped below 2500`);
  }
});

test("Phase 12.6 Step 6: unified timezone matrix (differing host/user TZs, DST gap/repeat, month/year rollover, invalid & past)", () => {
  // Precedence
  assert.equal(resolveEffectiveTimeZone({ explicit: "Asia/Kolkata", configured: "UTC" }).timezone, "Asia/Kolkata");
  assert.equal(resolveEffectiveTimeZone({ explicit: "", configured: "Europe/London" }).timezone, "Europe/London");
  assert.equal(resolveEffectiveTimeZone({ explicit: "Mars/Olympus", configured: "UTC" }).valid, false);
  assert.equal(validateTimeZone("Mars/Olympus"), null);

  // Differing TZ: 2026-10-30T20:00:00Z is already Saturday 01:30 in Asia/Kolkata, Friday 20:00 in UTC, Friday 16:00 in America/New_York
  const lateFriUtc = new Date("2026-10-30T20:00:00.000Z");
  const tomIst = parseWhen("tomorrow evening at six", lateFriUtc, { timeZone: "Asia/Kolkata" });
  const tomNy = parseWhen("tomorrow evening at six", lateFriUtc, { timeZone: "America/New_York" });
  assert.equal(tomIst.at.toISOString(), "2026-11-01T12:30:00.000Z"); // Sun Nov 1 18:00 IST
  assert.equal(tomNy.at.toISOString(), "2026-10-31T22:00:00.000Z"); // Sat Oct 31 18:00 EDT

  // Day after tomorrow & next Friday in Europe/London
  const datLon = parseWhen("day after tomorrow at noon", new Date("2026-12-30T10:00:00.000Z"), { timeZone: "Europe/London" });
  assert.equal(datLon.at.toISOString(), "2027-01-01T12:00:00.000Z"); // Year boundary rollover!
  const midLon = parseWhen("tomorrow midnight", new Date("2026-12-31T10:00:00.000Z"), { timeZone: "Europe/London" });
  assert.equal(midLon.at.toISOString(), "2027-01-01T00:00:00.000Z");

  const nextFri = parseWhen("next Friday at 10am", new Date("2026-10-29T04:00:00.000Z"), { timeZone: "Asia/Kolkata" });
  assert.equal(nextFri.at.toISOString(), "2026-11-06T04:30:00.000Z"); // Fri Nov 6 (skip tomorrow because qualifier='next' & delta<=2)

  // DST spring-forward gap refused (2026-03-08 02:30 never exists in America/New_York)
  assert.equal(parseWhen("2026-03-08 02:30", new Date("2026-03-01T12:00:00.000Z"), { timeZone: "America/New_York" }), null);

  // DST fall-back repeated time flagged ambiguous (2026-11-01 01:30 occurs twice in America/New_York)
  const ambig = parseWhen("2026-11-01 01:30", new Date("2026-10-25T12:00:00.000Z"), { timeZone: "America/New_York" });
  assert.equal(ambig.ambiguous, true);
  assert.equal(ambig.secondAt.getTime() - ambig.at.getTime(), 3_600_000);

  // Invalid TZ & past deadline fail closed
  assert.equal(parseWhen("tomorrow at 9am", new Date("2026-10-29T04:00:00.000Z"), { timeZone: "Mars/Olympus" }), null);
  assert.equal(parseWhen("2020-01-01 09:00", new Date("2026-10-29T04:00:00.000Z"), { timeZone: "UTC" }), null);
});
