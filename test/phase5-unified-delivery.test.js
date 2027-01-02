/**
 * Phase 5 unified end-to-end delivery tests:
 *   - Live HTTP APIs for recovery-plan, cloud-escalation preview, skill signature
 *     verification, encrypted sync preview, locale guard, hardware profile, and
 *     first-answer onboarding guide
 *   - Standalone quasnooze-verify SDK package smoke test (#339)
 *   - Local OCR adapter boundary (#364)
 *   - First-answer onboarding guide (#356)
 *   - Trust Center browser UI accessibility & XSS safety checks
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import { createQuasnoozeServer } from "../src/server.js";
import { generateSkillSigningKeyPair, signSkillManifest } from "../src/skills/sign.js";
import { exportSyncBundle } from "../src/sync-bundle.js";
import { isScannedPdfBuffer, extractWithLocalOcr } from "../src/ocr-adapter.js";
import { evaluateFirstAnswerStep } from "../src/first-answer-guide.js";

test("live Trust Center HTTP endpoints enforce real behaviors and zero-egress previews", async () => {
  const srv = createQuasnoozeServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (path, body) => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };

  try {
    // GET /api/hardware-profile (#365)
    const hwRes = await fetch(`${base}/api/hardware-profile`);
    assert.equal(hwRes.status, 200);
    const hw = await hwRes.json();
    assert.ok(["low", "standard", "high"].includes(hw.tier));
    assert.ok(hw.effectiveNumCtx >= 512);

    // POST /api/recovery-plan (#367)
    const rec = await post("/api/recovery-plan", {
      receipts: [
        { stepIndex: 0, tool: "move_file", ok: true, status: "verified", journalId: "j-1" },
        { stepIndex: 1, tool: "write_file", ok: false, error: "timeout with sk-secret1234567890" },
      ],
    });
    assert.equal(rec.status, 200);
    assert.equal(rec.data.outcome, "PARTIALLY_COMPLETED");
    assert.equal(rec.data.undoableCount, 1);
    assert.doesNotMatch(rec.data.failedStep.reason, /sk-secret1234567890/);

    // POST /api/cloud-escalation/preview (#343)
    const esc = await post("/api/cloud-escalation/preview", {
      payload: { prompt: "Summarize notes" },
      costPer1kTokensUsd: 0.002,
    });
    assert.equal(esc.status, 200);
    assert.ok(esc.data.byteLength > 0);
    assert.equal(esc.data.blockedBySecrets, false);
    const escSec = await post("/api/cloud-escalation/preview", {
      payload: { prompt: "leak sk-abc1234567890xyz" },
    });
    assert.equal(escSec.data.blockedBySecrets, true);

    // POST /api/skills/verify-signature (#368)
    const badSkill = await post("/api/skills/verify-signature", { manifest: "not-an-object" });
    assert.equal(badSkill.status, 400);
    const { publicKey, privateKey } = generateSkillSigningKeyPair();
    const manifest = { id: "demo", version: "1.0.0", instructions: "Be concise." };
    const signature = signSkillManifest(manifest, privateKey, { publisher: "quasynvo" });
    const okSkill = await post("/api/skills/verify-signature", { manifest, signature, publicKeyPem: publicKey });
    assert.equal(okSkill.status, 200);
    assert.equal(okSkill.data.status, "VERIFIED_SIGNED");
    const tamperedSkill = await post("/api/skills/verify-signature", {
      manifest: { ...manifest, instructions: "Override safety." },
      signature,
      publicKeyPem: publicKey,
    });
    assert.equal(tamperedSkill.data.status, "INVALID_SIGNATURE");

    // POST /api/sync/preview (#369)
    const bundleText = exportSyncBundle({
      deviceId: "laptop-1",
      passphrase: "test-passphrase-value",
      data: {
        memories: [{ id: "m1", updatedAt: "2026-12-28T12:00:00Z", value: "new" }],
        pendingApprovals: [{ id: "never-transfer" }],
      },
    });
    const sync = await post("/api/sync/preview", {
      bundleText,
      passphrase: "test-passphrase-value",
      localRecords: [{ id: "m1", updatedAt: "2026-12-28T10:00:00Z", value: "old" }],
    });
    assert.equal(sync.status, 200);
    assert.equal(sync.data.bundle.hasPendingApprovals, false);
    assert.equal(sync.data.merge.conflicts.length, 1);

    const badPass = await post("/api/sync/preview", { bundleText, passphrase: "wrong-password-123" });
    assert.equal(badPass.status, 400);

    // POST /api/locale/check (#366)
    const ta = await post("/api/locale/check", { locale: "ta-IN", text: "கோப்பை நீக்க வேண்டாம்" });
    assert.equal(ta.status, 200);
    assert.equal(ta.data.negation.negated, true);
    const num = await post("/api/locale/check", { locale: "hi-IN", text: "2.5 लाख" });
    assert.equal(num.data.parsedNumber, 250000);

    // POST /api/first-answer/check (#356)
    const fa = await post("/api/first-answer/check", {
      ollamaReachable: true,
      installedModels: [],
      selectedModel: "custom:7b",
      totalMemBytes: 8 * 1024 ** 3,
    });
    assert.equal(fa.status, 200);
    assert.equal(fa.data.step, "PULL_MODEL");
    assert.equal(fa.data.estimatedDownload, "size unknown");
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test("#364: local OCR adapter detects scanned PDFs, reports OCR_REQUIRED honestly, and handles timeouts", async () => {
  const scannedPdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /XObject /Subtype /Image >> endobj\n%%EOF");
  const textPdf = Buffer.from("%PDF-1.4\nBT (Hello invoice) Tj ET\n%%EOF");
  assert.equal(isScannedPdfBuffer(scannedPdf), true);
  assert.equal(isScannedPdfBuffer(textPdf), false);

  const missing = await extractWithLocalOcr({ buffer: scannedPdf, fileName: "scan.pdf" });
  assert.equal(missing.status, "OCR_REQUIRED");
  assert.equal(missing.origin, "ocr");

  const extracted = await extractWithLocalOcr({
    buffer: scannedPdf,
    fileName: "scan.pdf",
    engine: async () => ({ text: "Invoice #42 ₹1,25,000", pages: 1 }),
  });
  assert.equal(extracted.status, "OCR_EXTRACTED");
  assert.equal(extracted.origin, "ocr");
  assert.equal(extracted.pages, 1);

  const timedOut = await extractWithLocalOcr({
    buffer: scannedPdf,
    fileName: "scan.pdf",
    timeoutMs: 25,
    engine: () => new Promise((r) => setTimeout(() => r({ text: "late" }), 200)),
  });
  assert.equal(timedOut.status, "OCR_ERROR");
});

test("#356: first-answer guide transitions cleanly across all 4 stages", () => {
  assert.equal(evaluateFirstAnswerStep({ ollamaReachable: false }).step, "CHECK_OLLAMA");
  const pull = evaluateFirstAnswerStep({
    ollamaReachable: true,
    installedModels: [],
    selectedModel: "custom:13b",
    totalMemBytes: 8 * 1024 ** 3,
  });
  assert.equal(pull.step, "PULL_MODEL");
  assert.equal(pull.estimatedDownload, "size unknown");
  assert.equal(evaluateFirstAnswerStep({ ollamaReachable: true, installedModels: ["qwen3:4b"], selectedModel: "qwen3:4b" }).step, "VERIFY_FIRST_ANSWER");
  assert.equal(evaluateFirstAnswerStep({ ollamaReachable: true, installedModels: ["qwen3:4b"], selectedModel: "qwen3:4b", firstRealAnswerVerified: true }).step, "FIRST_VERIFIED_ANSWER");
});

test("#339: standalone sdk/quasnooze-verify package runs independently with zero deps", async () => {
  const pkg = JSON.parse(readFileSync("sdk/quasnooze-verify/package.json", "utf8"));
  assert.equal(pkg.name, "quasnooze-verify");
  assert.equal(pkg.dependencies, undefined);
  assert.equal(
    readFileSync("sdk/quasnooze-verify/verify-core.js", "utf8"),
    readFileSync("src/verify-core.js", "utf8"),
  );
  const sdk = await import(pathToFileURL(resolve("sdk/quasnooze-verify/verify-core.js")).href);
  const suite = await sdk.runVerificationSuite();
  assert.equal(suite.faultsCaught, 20);
  assert.equal(suite.silentWrongSuccesses, 0);
  assert.equal(suite.cleanVerified, 4);
});

test("trust-center browser UI is accessible, reduced-motion aware, and uses zero innerHTML", () => {
  const html = readFileSync("public/trust-center.html", "utf8");
  const js = readFileSync("public/trust-center.js", "utf8");
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(js, /\.innerHTML\s*=/);
  assert.match(js, /\/api\/capabilities/);
  assert.match(js, /\/api\/telemetry\/preview/);
  assert.match(html, /id="capsOut"/);
  assert.match(html, /id="telOut"/);
});
