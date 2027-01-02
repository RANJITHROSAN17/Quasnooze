import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { verifyPackagingTemplates } from "../scripts/verify-packaging.js";

test("#338: Homebrew & WinGet templates match package.json version and stay honestly not release-ready with placeholders", () => {
  const report = verifyPackagingTemplates();
  assert.equal(report.ok, true);
  assert.equal(report.version, "1.1.2");
  assert.deepEqual(report.errors, []);
  assert.equal(report.placeholders.homebrew, true);
  assert.equal(report.placeholders.winget, true);
  assert.equal(report.releaseReady, false);

  const help = execFileSync(process.execPath, ["scripts/verify-packaging.js", "--help"], { encoding: "utf8" });
  assert.match(help, /verify-packaging\.js/);
});
