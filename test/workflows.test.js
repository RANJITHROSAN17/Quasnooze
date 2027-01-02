import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, unlinkSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileOrganizer } from "../src/file-organizer.js";
import { createWorkflowEngine } from "../src/workflows.js";

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function makeJournal({ failMarkUndone = false } = {}) {
  const entries = [];
  return {
    entries,
    loadFileJournal: () => [...entries],
    appendFileJournal: (entry) => {
      const items = Array.isArray(entry) ? entry : [entry];
      for (const item of items) {
        entries.push({ status: "pending", ...item });
      }
      return entries;
    },
    updateFileJournalEntry: (id, patch) => {
      if (failMarkUndone && patch?.status === "undone") {
        throw new Error("Simulated journal disk write failure");
      }
      const rec = entries.find((e) => e.id === id);
      if (rec) Object.assign(rec, patch);
      return rec || null;
    },
  };
}

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), "quasnooze-wf-"));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/* ──────────────── Step 0: P0 undo & P1 recovery regressions ────────────── */

test("Step 0 P0 undo: verifies SHA-256 before marking journal undone, handles journal write failure & repeated undo", async () => {
  await withTemp(async (dir) => {
    writeFileSync(join(dir, "report.pdf"), "ORIGINAL-REPORT-CONTENT");
    const origHash = sha256(join(dir, "report.pdf"));

    // 1. Journal persistence failure leaves status as recovery_required (NOT falsely verified)
    const failingJournal = makeJournal({ failMarkUndone: true });
    let state1 = null;
    const org1 = createFileOrganizer({ loadState: () => state1, saveState: (s) => { state1 = s; }, journalApi: failingJournal });
    const f1 = org1.approveFolder(dir, "UndoFail");
    const plan1 = await org1.createPlan({ folderId: f1.id, strategy: "category" });
    const { batch: b1 } = await org1.executePlan({ planId: plan1.planId, planHash: plan1.planHash, approved: true });
    const undoFail = await org1.undoBatch({ batchId: b1.batchId });
    assert.equal(undoFail.status, "recovery_required");
    assert.equal(undoFail.verified, false);
    assert.equal(undoFail.recoveryRequired, 1);
    assert.notEqual(failingJournal.entries[0].status, "undone", "original journal entry must NOT be marked undone on persistence failure");
    assert.equal(existsSync(join(dir, "report.pdf")), true);
    assert.equal(sha256(join(dir, "report.pdf")), origHash);

    // 2. Normal verified undo succeeds, marks journal undone, repeated undo is safe (no duplicate move)
    const okJournal = makeJournal();
    let state2 = null;
    const org2 = createFileOrganizer({ loadState: () => state2, saveState: (s) => { state2 = s; }, journalApi: okJournal });
    const f2 = org2.approveFolder(dir, "UndoOk");
    const plan2 = await org2.createPlan({ folderId: f2.id, strategy: "category" });
    const { batch: b2 } = await org2.executePlan({ planId: plan2.planId, planHash: plan2.planHash, approved: true });
    const undoOk = await org2.undoBatch({ batchId: b2.batchId });
    assert.equal(undoOk.status, "undone");
    assert.equal(undoOk.verified, true);
    assert.equal(okJournal.entries[0].status, "undone");
    assert.equal(sha256(join(dir, "report.pdf")), origHash);

    // Repeated undo produces zero restored duplicates and keeps undone state
    const undoRepeat = await org2.undoBatch({ batchId: b2.batchId });
    assert.equal(undoRepeat.restored, 0);
    assert.equal(undoRepeat.status, "undone");
  });
});

test("Step 0 P0 undo: externally modified destination is skipped and never overwritten", async () => {
  await withTemp(async (dir) => {
    writeFileSync(join(dir, "notes.txt"), "INITIAL");
    const journal = makeJournal();
    let state = null;
    const org = createFileOrganizer({ loadState: () => state, saveState: (s) => { state = s; }, journalApi: journal });
    const folder = org.approveFolder(dir, "ExtMod");
    const plan = await org.createPlan({ folderId: folder.id, strategy: "category" });
    const { batch } = await org.executePlan({ planId: plan.planId, planHash: plan.planHash, approved: true });

    const movedPath = batch.operations[0].destination;
    writeFileSync(movedPath, "USER-EDITED-LATER");

    const undoRes = await org.undoBatch({ batchId: batch.batchId });
    assert.equal(undoRes.restored, 0);
    assert.equal(undoRes.skipped, 1);
    assert.equal(readFileSync(movedPath, "utf8"), "USER-EDITED-LATER", "newer user edits must NEVER be overwritten");
    assert.notEqual(journal.entries[0].status, "undone");
  });
});

test("Step 0 P1 recovery: classifies all filesystem reconciliation states accurately without auto-replay", async () => {
  await withTemp(async (dir) => {
    const srcApplied = join(dir, "applied.txt");
    const dstApplied = join(dir, "dst-applied.txt");
    writeFileSync(dstApplied, "APPLIED-DATA");
    const hApplied = sha256(dstApplied);

    const srcNotApplied = join(dir, "not-applied.txt");
    const dstNotApplied = join(dir, "dst-not-applied.txt");
    writeFileSync(srcNotApplied, "ORIGINAL-DATA");
    const hNotApplied = sha256(srcNotApplied);

    const srcConflict = join(dir, "conflict.txt");
    const dstConflict = join(dir, "dst-conflict.txt");
    writeFileSync(srcConflict, "SRC-MOD");
    writeFileSync(dstConflict, "DST-MOD");

    const srcMissing = join(dir, "gone-src.txt");
    const dstMissing = join(dir, "gone-dst.txt");

    const journal = {
      entries: [
        { id: "j1", status: "pending", source: srcApplied, destination: dstApplied, beforeSha256: hApplied },
        { id: "j2", status: "pending", source: srcNotApplied, destination: dstNotApplied, beforeSha256: hNotApplied },
        { id: "j3", status: "pending", source: srcConflict, destination: dstConflict, beforeSha256: "deadbeef" },
        { id: "j4", status: "pending", source: srcMissing, destination: dstMissing, beforeSha256: "deadbeef" },
      ],
      loadFileJournal() { return this.entries; },
      appendFileJournal(e) { this.entries.push(e); },
      updateFileJournalEntry() {},
    };

    const orgState = {
      folders: [],
      plans: [],
      batches: [
        {
          batchId: "b_partial",
          status: "partially_completed",
          operations: [
            { opId: "op_vf", status: "verification_failed", source: srcNotApplied, destination: dstNotApplied, error: "SHA-256 mismatch" },
          ],
        },
      ],
    };

    const org = createFileOrganizer({ loadState: () => orgState, saveState: () => {}, journalApi: journal });
    const issues = org.listRecoveryIssues();
    const byId = Object.fromEntries(issues.map((i) => [i.journalId || i.batchId, i.status]));
    assert.equal(byId.j1, "confirmed_applied");
    assert.equal(byId.j2, "confirmed_not_applied");
    assert.equal(byId.j3, "conflicting_filesystem_state");
    assert.equal(byId.j4, "unknown");
    assert.equal(issues.some((i) => i.status === "verification_failed"), true);
    assert.equal(issues.some((i) => i.status === "partially_completed" || i.batchId === "b_partial"), true);

    // Ensure restored file is classified as confirmed_restored for undo journal entries
    // (undo entry moves FROM moved path source TO original path destination)
    unlinkSync(dstApplied);
    writeFileSync(srcApplied, "APPLIED-DATA");
    journal.entries[0] = {
      id: "j1",
      kind: "undo",
      status: "pending",
      source: dstApplied,
      destination: srcApplied,
      beforeSha256: hApplied,
    };
    const issues3 = org.listRecoveryIssues();
    assert.equal(issues3.find((i) => i.journalId === "j1").status, "confirmed_restored");
  });
});

/* ──────────────── Phase 5C: Teachable, Verified Workflows ──────────────── */

test("Phase 5C: all 5 templates, NL parsing, secret rejection, import guard, versioning & drift", async () => {
  await withTemp(async (dir) => {
    const tasks = [{ id: "t1", text: "Send invoice", done: false }];
    let wfState = null;
    const engine = createWorkflowEngine({
      loadState: () => wfState,
      saveState: (s) => { wfState = s; },
      services: {
        loadTasks: () => tasks,
        saveTask: (text) => { const t = { id: `t${tasks.length + 1}`, text, done: false }; tasks.push(t); return t; },
        pendingReminders: () => [{ id: "r1", text: "Call Alex", dueAt: new Date().toISOString() }],
        loadMemory: () => ({ facts: [{ text: "Prefers concise summaries" }] }),
        docSearch: async () => ({ hits: [{ title: "Roadmap.md", path: join(dir, "Roadmap.md"), snippet: "Phase 5C" }] }),
        docCompare: async () => ({ added: 1, removed: 0 }),
        organizePlan: async () => ({ planId: "p1", planHash: "h1", operations: [{ opId: "o1", selected: true }] }),
        organizeExecute: async () => ({
          batch: { batchId: "b1", status: "completed", verified: true, counts: { applied: 1, verified: 1, skipped: 0, failed: 0 } },
        }),
        hasOrganizeFolder: (id) => id === "approved_folder",
        isApprovedFolder: (p) => String(p).startsWith(dir),
      },
    });

    const ov = engine.getOverview();
    assert.equal(ov.templates.length, 5, "must provide all 5 working templates");

    // Secret scanner blocks tokens inside workflow definitions
    assert.throws(() => engine.createWorkflow({
      name: "Leaky",
      steps: [{ action: "summary.build", args: { token: "sk-1234567890abcdefghijklmnop" } }],
    }), /secret/i);

    // Imported workflows stay disabled until reviewed
    const imported = engine.importWorkflow({
      name: "Imported Briefing",
      enabled: true,
      steps: [{ action: "tasks.list" }],
    });
    assert.equal(imported.enabled, false);
    assert.equal(imported.imported, true);
    assert.equal(imported.reviewed, false);

    // NL parser drafts editable workflow & requests clarification on vague prompts
    const vague = engine.parseWorkflowRequest("do it");
    assert.equal(vague.needsClarification, true);
    const parsed = engine.parseWorkflowRequest("Every morning at 9 AM show my pending tasks and find documents modified yesterday and prepare a daily summary");
    assert.equal(parsed.needsClarification, false);
    assert.ok(parsed.draft.steps.length >= 2);
    assert.equal(parsed.draft.trigger.kind, "daily");

    // Create & execute Daily Personal Briefing template -> independently VERIFIED!
    const tpl = ov.templates[0];
    const wf = engine.createWorkflow({
      name: tpl.name,
      description: tpl.description,
      trigger: tpl.trigger,
      parameters: tpl.parameters,
      steps: tpl.steps,
    });
    const exec1 = await engine.executeWorkflow({ workflowId: wf.id, approved: false, idempotencyKey: "k-brief-1" });
    assert.equal(exec1.status, "VERIFIED");
    assert.equal(exec1.verified, true);

    // Idempotency prevents duplicate execution
    const execDup = await engine.executeWorkflow({ workflowId: wf.id, approved: false, idempotencyKey: "k-brief-1" });
    assert.equal(execDup.skipped, true);
    assert.match(execDup.reason, /idempotency/i);

    // Versioning & restore (structural changes bump version)
    const origTriggerLabel = wf.trigger.label;
    engine.updateWorkflow(wf.id, { trigger: "weekly on fri at 18:00" }, "Changed schedule");
    assert.equal(engine.getOverview().workflows.find((w) => w.id === wf.id).version, 2);
    const restored = engine.restoreVersion(wf.id, 1);
    assert.equal(restored.trigger.label, origTriggerLabel);
    assert.equal(restored.version, 3);

    // Consequential action pauses at AWAITING_APPROVAL when not approved
    const tplOrg = ov.templates.find((t) => t.templateId === "tpl-monthly-organize");
    const wfOrg = engine.createWorkflow({ name: tplOrg.name, steps: tplOrg.steps, parameters: tplOrg.parameters });
    const pausedExec = await engine.executeWorkflow({
      workflowId: wfOrg.id,
      params: { folderId: "approved_folder" },
      approved: false,
    });
    assert.equal(pausedExec.status, "AWAITING_APPROVAL");
    assert.equal(pausedExec.verified, false);

    // Approving resumes & verifies!
    const resumedExec = await engine.executeWorkflow({
      workflowId: wfOrg.id,
      params: { folderId: "approved_folder" },
      approved: true,
      resumeExecutionId: pausedExec.executionId,
    });
    assert.equal(resumedExec.status, "VERIFIED");
    assert.equal(resumedExec.undoBatchId, "b1");

    // Drift detection catches missing approved folder safely -> RECOVERY_REQUIRED
    const driftedExec = await engine.executeWorkflow({
      workflowId: wfOrg.id,
      params: { folderId: "revoked_folder" },
      approved: true,
    });
    assert.equal(driftedExec.status, "RECOVERY_REQUIRED");
    assert.ok(driftedExec.driftIssues.length > 0);

    // Explicit teaching mode records deliberate actions and saves disabled workflow
    engine.startTeaching("My Morning Check");
    engine.recordTaughtAction({ action: "tasks.list" });
    engine.recordTaughtAction({ action: "reminders.list" });
    const taught = engine.stopTeaching({ save: true });
    assert.equal(taught.workflow.enabled, false);
    assert.equal(taught.workflow.steps.length, 2);

    // Emergency stop pauses all schedules
    const stopRes = engine.emergencyStopAll();
    assert.equal(stopRes.schedulesPaused, true);
    assert.equal(engine.getOverview().schedulesPaused, true);
  });
});

test("teaching mode refuses recordTaughtAction without an active session", async () => {
  await withTemp(async () => {
    const engine = createWorkflowEngine({
      loadState: () => null,
      saveState: () => {},
      services: {},
    });
    assert.throws(
      () => engine.recordTaughtAction({ action: "tasks.list" }),
      /No active teaching session/,
    );
  });
});

test("teaching mode refuses an unknown action and leaves the session empty", async () => {
  await withTemp(async () => {
    const engine = createWorkflowEngine({
      loadState: () => null,
      saveState: () => {},
      services: {},
    });
    engine.startTeaching("Unknown Action Test");
    assert.throws(
      () => engine.recordTaughtAction({ action: "not.a.real.action" }),
      /cannot be recorded/,
    );
    const stopped = engine.stopTeaching({ save: false });
    assert.equal(stopped.draft.actions.length, 0);
  });
});

test("teaching mode refuses secret-like arguments and leaves the session empty", async () => {
  await withTemp(async () => {
    const engine = createWorkflowEngine({
      loadState: () => null,
      saveState: () => {},
      services: {},
    });
    engine.startTeaching("Secret Argument Test");
    assert.throws(
      () => engine.recordTaughtAction({ action: "tasks.list", args: { apiKey: "sk-1234567890abcdef" } }),
      /secret-like argument/,
    );
    const stopped = engine.stopTeaching({ save: false });
    assert.equal(stopped.draft.actions.length, 0);
  });
});

test("teaching mode stopTeaching({ save: false }) discards the draft without persisting", async () => {
  await withTemp(async () => {
    const engine = createWorkflowEngine({
      loadState: () => null,
      saveState: () => {},
      services: {},
    });
    const beforeCount = engine.getOverview().workflows.length;
    engine.startTeaching("Discard Draft Test");
    engine.recordTaughtAction({ action: "tasks.list" });
    const result = engine.stopTeaching({ save: false });
    assert.equal(result.stopped, true);
    assert.equal(result.saved, false);
    assert.equal(result.draft.actions.length, 1);
    assert.equal(engine.getOverview().workflows.length, beforeCount);
  });
});

test("teaching mode stopTeaching() with no active session returns stopped: false", async () => {
  await withTemp(async () => {
    const engine = createWorkflowEngine({
      loadState: () => null,
      saveState: () => {},
      services: {},
    });
    const result = engine.stopTeaching();
    assert.deepEqual(result, { stopped: false });
  });
});

test("Phase 5C UI XSS hygiene: public/workflows.js uses zero innerHTML", () => {
  const src = readFileSync("public/workflows.js", "utf8");
  assert.equal(/\.innerHTML\s*=/.test(src), false, "workflows.js must not assign innerHTML");
  assert.equal(/\.outerHTML\s*=/.test(src), false, "workflows.js must not assign outerHTML");
  assert.equal(/insertAdjacentHTML/.test(src), false, "workflows.js must not use insertAdjacentHTML");
});

/* ──────────── Phase 6 Step 0: Durable idempotency & report integrity ───── */

test("Phase 6 Step 0: durable triggerRecords survive restart, >500 runs, concurrent triggers, version change & interruption", async () => {
  await withTemp(async (dir) => {
    const statePath = join(dir, "workflows.json");
    const makeEngine = () => createWorkflowEngine({
      loadState: () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : null),
      saveState: (s) => writeFileSync(statePath, JSON.stringify(s)),
      services: {
        loadTasks: () => [{ id: "t1", text: "One task", done: false }],
        pendingReminders: () => [],
        loadMemory: () => ({ facts: [] }),
      },
    });

    const e1 = makeEngine();
    const wf = e1.createWorkflow({ name: "Durable", enabled: true, steps: [{ id: "s1", action: "tasks.list" }] });

    // 1. Run with trigger key "sched-001", then run 510 more distinct trigger keys
    const r0 = await e1.executeWorkflow({ workflowId: wf.id, idempotencyKey: "sched-001", triggerSource: "schedule", approved: false });
    assert.equal(r0.status, "VERIFIED");
    const rFirst = await e1.executeWorkflow({ workflowId: wf.id, idempotencyKey: "sched-keep-1", triggerSource: "schedule" });
    assert.equal(rFirst.status, "VERIFIED");
    for (let i = 0; i < 510; i++) {
      await e1.executeWorkflow({ workflowId: wf.id, idempotencyKey: `sched-bulk-${i}`, triggerSource: "schedule" });
    }

    // 2. Simulate full application restart with a fresh engine instance!
    const e2 = makeEngine();
    const dupAfterRestart = await e2.executeWorkflow({ workflowId: wf.id, idempotencyKey: "sched-keep-1", triggerSource: "schedule" });
    assert.equal(dupAfterRestart.skipped, true, "trigger key must survive restart AND >500 runs");
    assert.equal(dupAfterRestart.duplicate, true);
    assert.equal(dupAfterRestart.priorExecutionId, rFirst.executionId);

    // 3. Repeated request with identical explicit executionId is also blocked durably
    const exA = await e2.executeWorkflow({ workflowId: wf.id, executionId: "custom-exec-42" });
    assert.equal(exA.executionId, "custom-exec-42");
    const exB = await e2.executeWorkflow({ workflowId: wf.id, executionId: "custom-exec-42" });
    assert.equal(exB.skipped, true);
    assert.equal(exB.duplicate, true);

    // 4. Legitimate repeated manual runs (no idempotencyKey) still work!
    const man1 = await e2.executeWorkflow({ workflowId: wf.id });
    const man2 = await e2.executeWorkflow({ workflowId: wf.id });
    assert.notEqual(man1.executionId, man2.executionId);

    // 5. Concurrent simultaneous triggers execute once, duplicate skipped
    const [c1, c2] = await Promise.all([
      e2.executeWorkflow({ workflowId: wf.id, idempotencyKey: "race-key-9" }),
      e2.executeWorkflow({ workflowId: wf.id, idempotencyKey: "race-key-9" }),
    ]);
    assert.equal([c1, c2].filter((x) => x.duplicate).length, 1);

    // 6. Simulate crash leaving an execution stuck in RUNNING with an in_flight trigger record
    const raw = JSON.parse(readFileSync(statePath, "utf8"));
    raw.executions.push({
      executionId: "exec-crashed-1",
      workflowId: wf.id,
      workflowName: wf.name,
      workflowVersion: wf.version,
      triggerSource: "manual",
      triggerKey: "crashed-trigger-1",
      status: "RUNNING",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      stepResults: [],
      checkpoint: { nextIndex: 0, inFlightStep: { stepId: "s1", action: "organize.execute" } },
      verified: false,
    });
    raw.triggerRecords["crashed-trigger-1"] = {
      triggerKey: "crashed-trigger-1",
      executionId: "exec-crashed-1",
      workflowId: wf.id,
      workflowVersion: wf.version,
      status: "in_flight",
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    writeFileSync(statePath, JSON.stringify(raw));

    const e3 = makeEngine();
    const ov = e3.getOverview();
    const crashed = ov.executions.find((e) => e.executionId === "exec-crashed-1");
    assert.equal(crashed.status, "RECOVERY_REQUIRED", "interrupted run must reconcile to RECOVERY_REQUIRED");
    assert.equal(crashed.verified, false);
    const replayAttempt = await e3.executeWorkflow({ workflowId: wf.id, idempotencyKey: "crashed-trigger-1" });
    assert.equal(replayAttempt.skipped, true, "uncertain interrupted trigger must NEVER auto-replay");
    assert.equal(replayAttempt.priorStatus, "recovery_required");

    // 7. Changed workflow version refuses resume of older checkpoint
    const wfV = e3.createWorkflow({
      name: "Versioned",
      steps: [
        { id: "s1", action: "tasks.list" },
        { id: "s2", action: "approval.gate" },
        { id: "s3", action: "summary.build" },
      ],
    });
    const paused = await e3.executeWorkflow({ workflowId: wfV.id, approved: false });
    assert.equal(paused.status, "AWAITING_APPROVAL");
    e3.updateWorkflow(wfV.id, { steps: [{ id: "s1", action: "reminders.list" }] }, "Changed steps");
    await assert.rejects(
      () => e3.executeWorkflow({ workflowId: wfV.id, approved: true, resumeExecutionId: paused.executionId }),
      /workflow changed from v1 to v2/i,
    );
  });
});

test("Phase 6 Step 0: report.save performs real SHA-256 verification and distinguishes optional vs required skips", async () => {
  await withTemp(async (dir) => {
    let wfState = null;
    const engine = createWorkflowEngine({
      loadState: () => wfState,
      saveState: (s) => { wfState = s; },
      services: {
        loadTasks: () => [{ id: "t1", text: "Write docs", done: false }],
        isApprovedFolder: (p) => String(p).startsWith(dir),
      },
    });

    // 1. Optional missing folder -> skipped (NOT verified) -> COMPLETED_UNVERIFIED
    const wfOpt = engine.createWorkflow({
      name: "OptionalReport",
      steps: [
        { id: "s1", action: "summary.build", required: true },
        { id: "s2", action: "report.save", args: { folder: "" }, required: false },
      ],
    });
    const exOpt = await engine.executeWorkflow({ workflowId: wfOpt.id });
    const rOpt = exOpt.stepResults.find((r) => r.action === "report.save");
    assert.equal(rOpt.status, "skipped");
    assert.equal(rOpt.verified, false, "skipped report step must NEVER be marked verified");

    // 2. Required missing folder -> FAILED (never verified!)
    const wfReq = engine.createWorkflow({
      name: "RequiredReport",
      steps: [
        { id: "s1", action: "summary.build", required: true },
        { id: "s2", action: "report.save", args: { folder: "" }, required: true },
      ],
    });
    const exReq = await engine.executeWorkflow({ workflowId: wfReq.id });
    assert.equal(exReq.status, "PARTIALLY_COMPLETED");
    assert.equal(exReq.verified, false);

    // 3. Real approved report write -> fsynced + SHA-256 verified!
    const wfSave = engine.createWorkflow({
      name: "SaveReal",
      steps: [
        { id: "s1", action: "tasks.list", required: true },
        { id: "s2", action: "summary.build", required: true },
        { id: "s3", action: "report.save", args: { folder: dir, fileName: "verified-report.md" }, required: true },
      ],
    });
    const exSave = await engine.executeWorkflow({ workflowId: wfSave.id });
    assert.equal(exSave.status, "VERIFIED");
    assert.equal(exSave.verified, true);
    const savedStep = exSave.stepResults.find((r) => r.action === "report.save");
    assert.match(savedStep.evidence, /sha256:/);
    assert.match(savedStep.evidence, /fsynced/);
    assert.equal(existsSync(join(dir, "verified-report.md")), true);

    // 4. Re-running to same path refuses silent overwrite!
    const exDup = await engine.executeWorkflow({ workflowId: wfSave.id });
    assert.equal(exDup.verified, false);
    assert.match(exDup.stepResults.find((r) => r.action === "report.save").error, /already exists/i);
  });
});

test("Workflow Studio controls have programmatic labels and teachLog is a polite live region", () => {
  const html = readFileSync(new URL("../public/workflows.html", import.meta.url), "utf8");
  assert.match(html, /<label[^>]*\bfor="wfFilter"[^>]*>[^<]+<\/label>/, "#wfFilter needs an associated label");
  assert.match(html, /<label[^>]*\bfor="teachName"[^>]*>[^<]+<\/label>/, "#teachName needs an associated label");
  assert.match(html, /<label[^>]*\bfor="teachActionSelect"[^>]*>[^<]+<\/label>/, "#teachActionSelect needs an associated label");
  assert.match(html, /<label[^>]*\bfor="addStepSelect"[^>]*>[^<]+<\/label>/, "#addStepSelect needs an associated label");
  const teachLog = html.match(/<div[^>]*\bid="teachLog"[^>]*>/);
  assert.ok(teachLog, "#teachLog element should exist");
  assert.match(teachLog[0], /\brole="status"/, "#teachLog needs role='status'");
  assert.match(teachLog[0], /\baria-live="polite"/, "#teachLog needs aria-live='polite'");
  assert.match(teachLog[0], /\baria-atomic="true"/, "#teachLog needs aria-atomic='true'");
});
