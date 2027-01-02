import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDocumentLibrary } from "../src/document-library.js";
import { createFileOrganizer, parseOrganizationRequest } from "../src/file-organizer.js";

function makeMemoryJournal() {
  const entries = [];
  return {
    entries,
    loadFileJournal: () => [...entries],
    appendFileJournal: (e) => { entries.push(...(Array.isArray(e) ? e : [e])); return entries; },
    updateFileJournalEntry: (id, patch) => {
      const idx = entries.findIndex((x) => x.id === id);
      if (idx === -1) return null;
      entries[idx] = { ...entries[idx], ...patch };
      return entries[idx];
    },
  };
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

test("parseOrganizationRequest handles all core intents, ambiguity & refuses inferred delete", () => {
  assert.equal(parseOrganizationRequest("Organize my Downloads folder by file type").strategy, "category");
  assert.equal(parseOrganizationRequest("Group my documents by year and month").strategy, "year_month");
  assert.equal(parseOrganizationRequest("Separate invoices, resumes and certificates into folders").strategy, "document_category");
  assert.equal(parseOrganizationRequest("Find duplicate files and show me how much space they occupy").intent, "duplicates");
  assert.equal(parseOrganizationRequest("Group my project documents by project name").strategy, "project");
  const stale = parseOrganizationRequest("Show me files I have not modified in the last six months");
  assert.equal(stale.intent, "filter_stale");
  assert.equal(stale.inactiveDays, 180);
  assert.equal(parseOrganizationRequest("Rename selected files using a consistent naming pattern").strategy, "rename_pattern");
  assert.equal(parseOrganizationRequest("Undo my previous organization").intent, "undo");

  const del = parseOrganizationRequest("Clean up and delete all duplicate files");
  assert.equal(del.intent, "refuse_delete");
  assert.equal(del.needsClarification, true);

  const amb = parseOrganizationRequest("make it nice");
  assert.equal(amb.intent, "clarify");
  assert.equal(amb.needsClarification, true);
});

test("file organizer blocks system folders, unapproved paths & unapproved execution", async () => {
  let state = null;
  const org = createFileOrganizer({ loadState: () => state, saveState: (s) => { state = s; }, journalApi: makeMemoryJournal() });
  assert.throws(() => org.approveFolder(process.platform === "win32" ? process.env.SystemRoot : "/etc"), /operating system|system/i);
  await assert.rejects(() => org.scanFolder({ folderId: "not-approved" }), /permission denied/i);

  const dir = mkdtempSync(join(tmpdir(), "qz-org-perm-"));
  try {
    writeFileSync(join(dir, "note.txt"), "hello world");
    const folder = org.approveFolder(dir, "PermTest");
    const plan = await org.createPlan({ folderId: folder.id, strategy: "category" });
    await assert.rejects(() => org.executePlan({ planId: plan.planId, planHash: plan.planHash, approved: false }), /approval/i);
    await assert.rejects(() => org.executePlan({ planId: plan.planId, planHash: "wrong-hash", approved: true }), /planHash/i);
    assert.equal(existsSync(join(dir, "note.txt")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("duplicate intelligence handles identical content, hardlinks, name collisions & version families", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qz-org-dup-"));
  try {
    const shared = "identical bytes payload 1234567890";
    writeFileSync(join(dir, "a.txt"), shared);
    writeFileSync(join(dir, "b.txt"), shared);
    // Hardlink alias MUST NOT be double-counted as recoverable space
    try { linkSync(join(dir, "a.txt"), join(dir, "a-hardlink.txt")); } catch { /* ignore fs without hardlink */ }
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "report.txt"), "version alpha text");
    writeFileSync(join(dir, "sub", "report.txt"), "different content same filename!!");
    writeFileSync(join(dir, "budget-v1.md"), "Budget 100");
    writeFileSync(join(dir, "budget-v2.md"), "Budget 200");

    let state = null;
    const org = createFileOrganizer({ loadState: () => state, saveState: (s) => { state = s; }, journalApi: makeMemoryJournal() });
    const folder = org.approveFolder(dir, "DupTest");
    const scan = await org.scanFolder({ folderId: folder.id, includeDuplicates: true });

    assert.equal(scan.duplicates.identicalGroups.length, 1);
    assert.equal(scan.duplicates.recoverableBytes, Buffer.byteLength(shared));
    assert.equal(scan.duplicates.nameCollisions.length, 1);
    assert.equal(scan.duplicates.versionFamilies.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("full lifecycle: conflicts, modified-after-preview, execute, doc reconciliation, modified-after-execution & undo", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qz-org-life-"));
  try {
    const invContent = "INV-101 Acme Cloud $500";
    const imgContent = "PNG-BYTES-FAKE-IMAGE";
    const driftContent = "original before preview";
    const editLaterContent = "initial before execute";
    const unicodeContent = "தமிழ் ஆவணம் Unicode check";

    writeFileSync(join(dir, "invoice-101.pdf"), invContent);
    writeFileSync(join(dir, "vacation.png"), imgContent);
    writeFileSync(join(dir, "drift.txt"), driftContent);
    writeFileSync(join(dir, "edited-later.txt"), editLaterContent);
    writeFileSync(join(dir, "குறிப்பு.txt"), unicodeContent);
    writeFileSync(join(dir, "mystery.xyzabc"), "unknown extension goes to Needs Review");

    // Pre-existing destination conflict — MUST NOT be silently overwritten!
    mkdirSync(join(dir, "Invoices"), { recursive: true });
    writeFileSync(join(dir, "Invoices", "invoice-101.pdf"), "DO NOT OVERWRITE EXISTING");

    const origHashes = {
      img: sha256(join(dir, "vacation.png")),
      uni: sha256(join(dir, "குறிப்பு.txt")),
    };

    let docState = null;
    const docLib = createDocumentLibrary({ loadState: () => docState, saveState: (s) => { docState = s; } });
    docLib.addFolder({ path: dir, label: "DocsLinked" });
    await docLib.reindex({ force: true });

    const journal = makeMemoryJournal();
    let orgState = null;
    const org = createFileOrganizer({
      loadState: () => orgState,
      saveState: (s) => { orgState = s; },
      journalApi: journal,
      onFilesystemChange: async () => docLib.reindex({ force: true }),
    });

    const folder = org.approveFolder(dir, "Lifecycle");
    const plan = await org.createPlan({ folderId: folder.id, strategy: "category", conflictMode: "skip" });

    // Unknown extension routed to Needs Review rather than forced
    const mysteryOp = plan.operations.find((o) => o.currentName === "mystery.xyzabc");
    assert.equal(mysteryOp.category, "Needs Review");

    // Pre-existing conflict flagged & unselected by default
    const invOp = plan.operations.find((o) => o.currentName === "invoice-101.pdf");
    assert.equal(invOp.conflictStatus, "conflict_exists");
    assert.equal(invOp.selected, false);

    // Modify drift.txt AFTER preview — execution MUST skip it!
    writeFileSync(join(dir, "drift.txt"), "modified AFTER preview!!");

    // Escape attempt in destination override MUST throw!
    await assert.rejects(() => org.executePlan({
      planId: plan.planId,
      planHash: plan.planHash,
      approved: true,
      overrides: { [mysteryOp.opId]: "../../escape.txt" },
    }), /escapes approved folder/i);

    const { batch } = await org.executePlan({
      planId: plan.planId,
      planHash: plan.planHash,
      approved: true,
      selectedOpIds: plan.operations.filter((o) => o.selected).map((o) => o.opId),
    });

    // Existing conflict file preserved untouched!
    assert.equal(readFileSync(join(dir, "Invoices", "invoice-101.pdf"), "utf8"), "DO NOT OVERWRITE EXISTING");
    assert.equal(existsSync(join(dir, "invoice-101.pdf")), true);

    // drift.txt skipped safely
    assert.equal(existsSync(join(dir, "drift.txt")), true);
    assert.equal(readFileSync(join(dir, "drift.txt"), "utf8"), "modified AFTER preview!!");

    // vacation.png and Unicode file moved & SHA-256 verified!
    assert.equal(existsSync(join(dir, "Images", "vacation.png")), true);
    assert.equal(sha256(join(dir, "Images", "vacation.png")), origHashes.img);
    assert.equal(existsSync(join(dir, "Documents", "குறிப்பு.txt")), true);
    assert.equal(sha256(join(dir, "Documents", "குறிப்பு.txt")), origHashes.uni);
    assert.equal(batch.verified, true);

    // Document Intelligence reconciled moved file (new path, zero stale path!)
    const docHits = await docLib.search({ query: "தமிழ் ஆவணம்", limit: 3 });
    assert.ok(docHits.hits.some((h) => h.path.endsWith(join("Documents", "குறிப்பு.txt"))));

    // Simulate user editing a moved file AFTER execution
    writeFileSync(join(dir, "Documents", "edited-later.txt"), "USER NEWER EDIT — DO NOT DESTROY");

    // Preview undo detects modified file and protects it!
    const undoPreview = await org.previewUndo(batch.batchId);
    const editItem = undoPreview.items.find((i) => i.source.endsWith("edited-later.txt"));
    assert.equal(editItem.eligible, false);
    assert.equal(editItem.modifiedAfterExecution, true);

    // Execute undo
    const undoRes = await org.undoBatch({ batchId: batch.batchId });
    assert.ok(undoRes.restored >= 2);
    assert.equal(existsSync(join(dir, "Images", "vacation.png")), false);
    assert.equal(sha256(join(dir, "vacation.png")), origHashes.img);
    assert.equal(sha256(join(dir, "குறிப்பு.txt")), origHashes.uni);
    // User's newer edit stayed safely in place!
    assert.equal(readFileSync(join(dir, "Documents", "edited-later.txt"), "utf8"), "USER NEWER EDIT — DO NOT DESTROY");

    // Privacy-conscious summary contains basenames only, not full paths
    const summary = org.exportBatchSummary(batch.batchId);
    assert.ok(!JSON.stringify(summary).includes(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("interrupted pending journal entries surface as recovery issues & EXDEV/ENOSPC fail safely", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qz-org-rec-"));
  try {
    writeFileSync(join(dir, "cross.txt"), "cross-volume bytes");
    writeFileSync(join(dir, "full.txt"), "disk-full bytes");
    const journal = makeMemoryJournal();
    journal.appendFileJournal({
      id: "j-crash-1",
      batchId: "batch-crashed",
      kind: "apply",
      action: "move",
      source: join(dir, "unknown.txt"),
      destination: join(dir, "Documents", "unknown.txt"),
      status: "pending",
      at: new Date().toISOString(),
    });

    let state = null;
    const org = createFileOrganizer({
      loadState: () => state,
      saveState: (s) => { state = s; },
      journalApi: journal,
      fsOps: {
        rename: async (src) => {
          if (src.endsWith("cross.txt")) { const e = new Error("EXDEV"); e.code = "EXDEV"; throw e; }
          if (src.endsWith("full.txt")) { const e = new Error("ENOSPC"); e.code = "ENOSPC"; throw e; }
        },
      },
    });
    const issues = org.listRecoveryIssues();
    assert.equal(issues.length, 1);
    assert.equal(issues[0].status, "unknown");

    const folder = org.approveFolder(dir, "Recovery");
    const plan = await org.createPlan({ folderId: folder.id, strategy: "category" });
    const { batch } = await org.executePlan({ planId: plan.planId, planHash: plan.planHash, approved: true });
    assert.equal(batch.status, "partial");
    assert.equal(existsSync(join(dir, "Documents", "cross.txt")), true);
    assert.equal(readFileSync(join(dir, "Documents", "cross.txt"), "utf8"), "cross-volume bytes");
    assert.equal(existsSync(join(dir, "full.txt")), true); // Preserved on ENOSPC!
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("historical v0-state fixtures exist for all 6 stores & validate-product enforces artifact hash / diagnostic-only stale flag", () => {
  for (const name of ["memory.json", "tasks.json", "reminders.json", "onboarding.json", "voice-calibration.json", "workflows.json"]) {
    const p = join("test-fixtures/historical/v0-state", name);
    assert.equal(existsSync(p), true, `missing historical fixture ${p}`);
    assert.doesNotThrow(() => JSON.parse(readFileSync(p, "utf8")));
  }

  const tmp = mkdtempSync(join(tmpdir(), "qz-val-stale-"));
  try {
    const badReport = join(tmp, "stale-report.json");
    const fakeExe = join(tmp, "Quasnooze-Setup-1.1.1.exe");
    writeFileSync(fakeExe, "real-bytes-here");
    writeFileSync(badReport, JSON.stringify({
      gitCommitSha: "0000000000000000000000000000000000000000",
      appVersion: "1.1.1",
      installerFile: "Quasnooze-Setup-1.1.1.exe",
      installerSha256: "a".repeat(64), // valid hex format, WRONG digest!
      generatedAt: new Date().toISOString(),
      osVersion: "Windows 11",
      testEnvironment: "test",
      classifications: { installer: "INSTALLER GENERATED", installation: "INSTALLATION PASSED", launch: "APPLICATION LAUNCH PASSED" },
    }));
    const r1 = spawnSync(process.execPath, ["scripts/validate-product.js", "--json", "--installer-report", badReport, "--installer-artifact", fakeExe], { encoding: "utf8" });
    assert.equal(r1.status, 1);
    const j1 = JSON.parse(r1.stdout);
    assert.equal(j1.maturity, "ENGINEERING_PREVIEW");
    assert.equal(j1.categories.find((c) => c.id === "windows_packaging").status, "FAIL");
    assert.match(j1.categories.find((c) => c.id === "windows_packaging").summary, /SHA-256 mismatch/i);

    // Even with --allow-stale-report, a stale commit report MUST NEVER qualify for ALPHA/PRODUCTION_READY!
    const validHash = sha256(fakeExe);
    writeFileSync(badReport, JSON.stringify({
      gitCommitSha: "0000000000000000000000000000000000000000",
      appVersion: "1.1.1",
      installerFile: "Quasnooze-Setup-1.1.1.exe",
      installerSha256: validHash,
      generatedAt: new Date().toISOString(),
      osVersion: "Windows 11",
      testEnvironment: "test",
      classifications: { installer: "INSTALLER GENERATED", installation: "INSTALLATION PASSED", launch: "APPLICATION LAUNCH PASSED" },
    }));
    const r2 = spawnSync(process.execPath, ["scripts/validate-product.js", "--json", "--installer-report", badReport, "--installer-artifact", fakeExe, "--allow-stale-report"], { encoding: "utf8" });
    const j2 = JSON.parse(r2.stdout);
    assert.equal(j2.maturity, "ENGINEERING_PREVIEW");
    assert.equal(j2.productionReady, false);
    assert.match(j2.categories.find((c) => c.id === "windows_packaging").summary, /DIAGNOSTIC ONLY/i);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("validate-product never infers a readiness match when the evaluated git revision is unavailable", () => {
  const tmp = mkdtempSync(join(tmpdir(), "qz-val-nogit-"));
  try {
    const exe = join(tmp, "Quasnooze-Setup-1.1.1.exe");
    writeFileSync(exe, "real-bytes-here");
    const report = join(tmp, "report.json");
    // Source archive: no .git, so the evaluated revision cannot be established. Size is omitted too.
    writeFileSync(report, JSON.stringify({
      gitCommitSha: "5122a1a0000000000000000000000000000000000",
      appVersion: "1.1.1",
      installerFile: "Quasnooze-Setup-1.1.1.exe",
      installerSha256: sha256(exe),
      generatedAt: new Date().toISOString(),
      osVersion: "Windows 11",
      testEnvironment: "test",
      classifications: { installer: "INSTALLER GENERATED", installation: "INSTALLATION PASSED", launch: "APPLICATION LAUNCH PASSED" },
    }));
    // GIT_DIR pointing nowhere makes `git rev-parse HEAD` fail even when tmp sits inside a checkout.
    const env = { ...process.env, GIT_DIR: join(tmp, "no-git-here") };
    const r = spawnSync(process.execPath, [join(process.cwd(), "scripts/validate-product.js"), "--json", "--installer-report", report, "--installer-artifact", exe], { encoding: "utf8", cwd: tmp, env });
    const pack = JSON.parse(r.stdout).categories.find((c) => c.id === "windows_packaging");
    assert.notEqual(pack.status, "PASS", "a report with no evaluated revision must not qualify as a match");
    assert.doesNotMatch(pack.summary, /undefined/, "a missing installer size must not render undefined");
    assert.match(pack.summary, /DIAGNOSTIC ONLY/i);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Disposable git repo whose HEAD is the only evaluated revision; the report commit is chosen by the caller.
function runPackagingWithRevision(reportSha) {
  const tmp = mkdtempSync(join(tmpdir(), "qz-val-rev-"));
  const git = (args) => spawnSync("git", ["-c", "user.name=qz-test", "-c", "user.email=qz-test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: tmp, encoding: "utf8" });
  const exe = join(tmp, "Quasnooze-Setup-1.1.1.exe");
  writeFileSync(exe, "real-bytes-here");
  const report = join(tmp, "report.json");
  git(["init", "-q"]);
  git(["commit", "-q", "--allow-empty", "-m", "fixture"]);
  const head = git(["rev-parse", "HEAD"]).stdout.trim();
  writeFileSync(report, JSON.stringify({
    gitCommitSha: reportSha === "HEAD" ? head : reportSha,
    appVersion: "1.1.1",
    installerFile: "Quasnooze-Setup-1.1.1.exe",
    installerSha256: sha256(exe),
    installerSizeMb: 2.5,
    generatedAt: new Date().toISOString(),
    osVersion: "Windows 11",
    testEnvironment: "test",
    classifications: { installer: "INSTALLER GENERATED", installation: "INSTALLATION PASSED", launch: "APPLICATION LAUNCH PASSED" },
  }));
  try {
    const r = spawnSync(process.execPath, [join(process.cwd(), "scripts/validate-product.js"), "--json", "--installer-report", report, "--installer-artifact", exe], { encoding: "utf8", cwd: tmp });
    return JSON.parse(r.stdout).categories.find((c) => c.id === "windows_packaging");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("validate-product accepts a report whose commit matches the evaluated git revision", () => {
  const pack = runPackagingWithRevision("HEAD");
  assert.equal(pack.status, "PASS");
  assert.match(pack.summary, /2\.5 MB/);
  assert.doesNotMatch(pack.summary, /DIAGNOSTIC ONLY/i);
});

test("validate-product rejects a report whose commit differs from the evaluated git revision", () => {
  const pack = runPackagingWithRevision("0123456789abcdef0123456789abcdef01234567");
  assert.equal(pack.status, "FAIL");
  assert.match(pack.summary, /REJECTED installer report/);
  assert.match(pack.summary, /does not match evaluated HEAD/);
});
