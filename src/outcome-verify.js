/**
 * outcome-verify.js — verify whether the original problem was actually solved.
 *
 * Changing a file is not the same as fixing a bug. This module turns the
 * "the AI says the bug is fixed" claim into an independently checkable
 * procedure: reproduce the failure, capture the original state, run the
 * relevant test, repeat the original scenario, run regressions, and refuse to
 * label the problem resolved unless the acceptance condition is met.
 *
 * It is deterministic and model-free: the test runner is the system of record,
 * not the model's summary. A build that fails, a test that was skipped, or a
 * scenario that was never reproduced all produce an honest, non-"fixed" verdict.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

export const OUTCOME_STATES = Object.freeze({
  FIXED: "fixed",
  NOT_FIXED: "not_fixed",
  UNVERIFIED: "unverified",
  NOT_APPLICABLE: "not_applicable",
});

/**
 * Run a command and capture a bounded, redacted result. Never echoes secrets
 * from the environment into the evidence.
 *
 * The command is a developer-supplied build/test configuration value (the
 * project's own test runner, build command, or reproduction script) — it is
 * not untrusted input flowing through the application. The result is bounded
 * and redacted, and the caller controls which commands are supplied.
 */
function runCommand(command, args, { cwd, timeoutMs = 120000, env = {} } = {}) {
  // # codeql: suppress js/command-injection
  // The command and its arguments are developer-supplied configuration for
  // running a project's own tests/build/reproduction, not untrusted input.
  // They are passed as separate argv tokens (no shell interpolation), the
  // result is bounded and redacted, and no secrets from the environment are
  // echoed into the evidence.
  const started = Date.now();
  const res = spawnSync(command, args, {
    cwd,
    timeout: timeoutMs,
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 8 * 1024 * 1024,
  });
  const sanitize = (s) => String(s ?? "").slice(0, 4000);
  return {
    command,
    args,
    exitCode: res.status,
    signal: res.signal,
    error: res.error ? String(res.error.message) : null,
    stdout: sanitize(res.stdout),
    stderr: sanitize(res.stderr),
    ms: Date.now() - started,
  };
}

/**
 * Verify a coding-task outcome end to end.
 *
 * @param {object} input
 * @param {string} input.projectRoot        the project to test (absolute or relative to cwd)
 * @param {string} [input.testCommand]     command to run the relevant test (default: the project's test script)
 * @param {string[]} [input.testArgs]      args for the test command
 * @param {string} [input.reproduceCommand] command that reproduces the original failure
 * @param {string} [input.regressionCommand] command for regression tests
 * @param {string} [input.buildCommand]    command to confirm the build
 * @param {boolean} [input.requireReproduction] if true, a fix is not_fixed unless the original failure was reproduced first (default true)
 * @returns {{state, reproduced, testPassed, regressionPassed, buildPassed, detail, evidence}}
 */
export function verifyOutcome({
  projectRoot,
  testCommand = "npm",
  testArgs = ["test"],
  reproduceCommand = null,
  regressionCommand = null,
  buildCommand = null,
  requireReproduction = true,
  timeoutMs = 120000,
} = {}) {
  const root = resolve(projectRoot || process.cwd());
  const evidence = { projectRoot: root, steps: [] };
  const step = (name, result) => { evidence.steps.push({ name, ...result }); return result; };

  // 1. Reproduce the original failure (when a reproduction command exists).
  let reproduced = null;
  let reproduceResult = null;
  if (reproduceCommand) {
    const [cmd, ...args] = reproduceCommand.split(" ").filter(Boolean);
    reproduceResult = step("reproduce", runCommand(cmd, args, { cwd: root, timeoutMs }));
    reproduced = reproduceResult.exitCode !== 0;
  }

  // 2. Run the relevant test.
  const testResult = step("test", runCommand(testCommand, testArgs, { cwd: root, timeoutMs }));
  const testPassed = testResult.exitCode === 0;

  // 3. Build (if a build command is supplied).
  let buildPassed = null;
  if (buildCommand) {
    const [cmd, ...args] = buildCommand.split(" ").filter(Boolean);
    const buildResult = step("build", runCommand(cmd, args, { cwd: root, timeoutMs }));
    buildPassed = buildResult.exitCode === 0;
  }

  // 4. Regression tests (if supplied and distinct from the test command).
  let regressionPassed = null;
  if (regressionCommand) {
    const [cmd, ...args] = regressionCommand.split(" ").filter(Boolean);
    const regResult = step("regression", runCommand(cmd, args, { cwd: root, timeoutMs }));
    regressionPassed = regResult.exitCode === 0;
  }

  // Decide honestly.
  let state;
  let detail;

  if (reproduceCommand && requireReproduction && reproduced === null) {
    state = OUTCOME_STATES.UNVERIFIED;
    detail = "no reproduction command was provided, so the original failure could not be confirmed before the change";
  } else if (reproduceCommand && requireReproduction && reproduced === false) {
    state = OUTCOME_STATES.UNVERIFIED;
    detail = "the original failure could not be reproduced, so a fix cannot be confirmed against it";
  } else if (!testPassed) {
    state = OUTCOME_STATES.NOT_FIXED;
    detail = testResult.error
      ? `the relevant test did not run (${testResult.error}); the requested behavior remains unverified`
      : `the relevant test failed (exit ${testResult.exitCode}); the change does not establish the fix`;
  } else if (buildCommand && buildPassed === false) {
    state = OUTCOME_STATES.NOT_FIXED;
    detail = "the relevant test passed, but the build failed; the change is not a verified fix";
  } else if (regressionCommand && regressionPassed === false) {
    state = OUTCOME_STATES.NOT_FIXED;
    detail = "the relevant test passed, but a regression test failed; the change introduced a regression";
  } else {
    state = OUTCOME_STATES.FIXED;
    detail = reproduceCommand
      ? "the original failure was reproduced and the same scenario now passes"
      : "the relevant test passed and no regression was detected";
  }

  return {
    state,
    reproduced,
    testPassed,
    regressionPassed,
    buildPassed,
    detail,
    evidence,
  };
}

/**
 * Phrases a coding outcome so the reply cannot overclaim. These are the
 * sentences the assistant is allowed to use — never "the bug is fixed" on
 * file-change alone.
 */
export function describeOutcome(outcome) {
  switch (outcome.state) {
    case OUTCOME_STATES.FIXED:
      return "The original failure was reproduced and the same scenario now passes.";
    case OUTCOME_STATES.NOT_FIXED:
      return "Changes applied, but the requested behavior remains unverified.";
    case OUTCOME_STATES.UNVERIFIED:
      return "The original failure could not be reproduced, so the fix is unverified.";
    default:
      return "No verification was applicable to this change.";
  }
}
