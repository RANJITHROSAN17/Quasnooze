/**
 * evidence-contract.js — versioned structured execution evidence.
 *
 * "Don't trust Done. Verify it." needs a record that survives the claim. This
 * module defines the schema every consequential action is wrapped in, separating
 * *what the tool did* (execution status) from *what the world actually shows*
 * (verification status). A successful execution can still be contradicted or
 * unverified; a partial workflow can never read as fully verified.
 *
 * The contract is deliberately plain: a frozen object with a fixed field set,
 * machine-readable, and independent of any model. The model may describe a
 * receipt; it never writes the deterministic verification fields.
 *
 * Schema version 1. Additive changes bump the minor version; breaking changes
 * bump the major version and MUST preserve a migration path (see
 * docs/VERIFICATION-ARCHITECTURE.md).
 */

export const EVIDENCE_SCHEMA_VERSION = "1.0.0";

/**
 * Execution status: did the tool attempt to run?
 * Ordered from not-started through terminal states. These describe the
 * *attempt*, never the outcome's truth.
 */
export const EXECUTION_STATES = Object.freeze({
  NOT_STARTED: "NOT_STARTED",
  RUNNING: "RUNNING",
  AWAITING_APPROVAL: "AWAITING_APPROVAL",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
  PARTIAL: "PARTIAL",
  UNKNOWN: "UNKNOWN",
});

/**
 * Verification status: what did an independent read of the world conclude?
 * These are deterministic and must never be overwritten by a model summary.
 */
export const VERIFICATION_STATES = Object.freeze({
  VERIFIED: "VERIFIED",
  CONTRADICTED: "CONTRADICTED",
  UNVERIFIED: "UNVERIFIED",
  NOT_APPLICABLE: "NOT_APPLICABLE",
});

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * Generate a short, collision-resistant id with a readable prefix.
 * Not cryptographic; sufficient for correlating a request and its evidence.
 */
export function makeId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}${rand}`;
}

/**
 * Validate the shape of an evidence receipt. Returns { ok, errors }.
 * Does not judge truth — only structure. A receipt with the wrong shape cannot
 * be trusted, so it is refused before it is stored or displayed.
 */
export function validateEvidenceReceipt(receipt) {
  const errors = [];
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    return { ok: false, errors: ["receipt must be a non-null object"] };
  }
  const required = [
    "schemaVersion", "requestId", "actionId", "timestamp", "actionType",
    "executionStatus", "verificationResult", "verificationMethod",
  ];
  for (const field of required) {
    if (receipt[field] === undefined || receipt[field] === null || receipt[field] === "") {
      errors.push(`missing required field: ${field}`);
    }
  }
  if (typeof receipt.schemaVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(receipt.schemaVersion)) {
    errors.push("schemaVersion must be a semver string");
  }
  if (typeof receipt.requestId !== "string" || !ID_RE.test(receipt.requestId)) {
    errors.push("requestId must be a non-empty id string");
  }
  if (typeof receipt.actionId !== "string" || !ID_RE.test(receipt.actionId)) {
    errors.push("actionId must be a non-empty id string");
  }
  if (!Number.isFinite(Date.parse(receipt.timestamp))) {
    errors.push("timestamp must be a valid ISO-8601 date");
  }
  const execStates = Object.values(EXECUTION_STATES);
  if (!execStates.includes(receipt.executionStatus)) {
    errors.push(`executionStatus must be one of ${execStates.join(", ")}`);
  }
  const verStates = Object.values(VERIFICATION_STATES);
  if (!verStates.includes(receipt.verificationResult)) {
    errors.push(`verificationResult must be one of ${verStates.join(", ")}`);
  }
  // An invariant the whole contract exists to enforce: a contradicted or
  // unverified outcome can never be reported as a verified execution status.
  if (
    receipt.verificationResult === VERIFICATION_STATES.CONTRADICTED &&
    receipt.executionStatus === EXECUTION_STATES.COMPLETED
  ) {
    // This is allowed at the field level (the tool DID complete; the world
    // disagrees) — but the receipt must carry a failureReason so the two can
    // never be read as "done and good".
    if (!receipt.failureReason) {
      errors.push("a contradicted receipt must carry a failureReason");
    }
  }
  if (receipt.executionStatus === EXECUTION_STATES.PARTIAL) {
    if (receipt.verificationResult === VERIFICATION_STATES.VERIFIED) {
      errors.push("a partial execution must never be marked fully verified");
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Build a versioned evidence receipt from an action's inputs and its
 * independent verification result.
 *
 * @param {object} input
 * @param {string} input.actionType        what kind of action (write_file, calculator, …)
 * @param {object} [input.args]           the arguments the action was called with
 * @param {object} [input.result]         what the tool reported
 * @param {boolean} [input.denied]        the call was refused before execution
 * @param {object} [input.verification]   the independent read-back { status, detail, evidence }
 * @param {object} [input.originalState]  baseline captured before the action (hash, size, …)
 * @param {object} [input.observedState]  baseline captured after the action
 * @param {object} [input.acceptanceCriteria] what would count as success
 * @param {object} [input.approvalReference] reference to the approval that authorized this
 * @param {string} [input.operatingMode]  "local" | "cloud" | "hybrid"
 * @param {string[]} [input.evidenceReferences] pointers to raw evidence (paths, hashes)
 * @param {string[]} [input.warnings]
 * @param {boolean} [input.rollbackAvailable]
 * @param {number} [input.elapsedTime]
 * @returns {object} a frozen, validated evidence receipt
 */
export function buildEvidenceReceipt({
  actionType,
  args = {},
  result = null,
  denied = false,
  verification = null,
  originalState = null,
  observedState = null,
  acceptanceCriteria = null,
  approvalReference = null,
  operatingMode = "local",
  evidenceReferences = [],
  warnings = [],
  rollbackAvailable = false,
  elapsedTime = null,
  requestId = null,
  actionId = null,
  transactionId = null,
} = {}) {
  const rid = requestId ?? makeId("req");
  const aid = actionId ?? makeId("act");

  const toolClaimedOk = Boolean(result?.ok) && !denied;
  const vStatus = verification?.status
    ? String(verification.status).toUpperCase()
    : VERIFICATION_STATES.UNVERIFIED;

  // Map execution state from the tool's own report. This describes the attempt.
  let executionStatus;
  if (denied) {
    executionStatus = EXECUTION_STATES.CANCELLED;
  } else if (!toolClaimedOk) {
    executionStatus = result ? EXECUTION_STATES.FAILED : EXECUTION_STATES.NOT_STARTED;
  } else if (vStatus === VERIFICATION_STATES.CONTRADICTED) {
    // The tool ran and claims success, but the world disagrees. The execution
    // did complete; the outcome is not trustworthy. Carry the reason.
    executionStatus = EXECUTION_STATES.COMPLETED;
  } else if (vStatus === VERIFICATION_STATES.VERIFIED) {
    executionStatus = EXECUTION_STATES.COMPLETED;
  } else if (vStatus === VERIFICATION_STATES.UNVERIFIED) {
    executionStatus = EXECUTION_STATES.COMPLETED;
  } else {
    executionStatus = EXECUTION_STATES.UNKNOWN;
  }

  const receipt = {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    requestId: rid,
    actionId: aid,
    transactionId: transactionId ?? null,
    timestamp: new Date().toISOString(),
    operatingMode,
    actionType: String(actionType || "unknown"),
    targetIdentity: args?.path ?? args?.id ?? args?.title ?? args?.text ?? args?.expression ?? null,
    requestedOutcome: acceptanceCriteria?.description ?? null,
    acceptanceCriteria,
    originalState,
    proposedChanges: result?.receipt ?? null,
    approvalReference,
    executionStatus,
    observedState,
    verificationMethod: verification?.detail ? `independent read-back: ${verification.detail}` : "independent read-back",
    verificationResult: vStatus,
    evidenceReferences,
    warnings,
    failureReason: vStatus === VERIFICATION_STATES.CONTRADICTED ? (verification?.detail ?? "independent read-back disagreed with the tool's claim") : null,
    rollbackAvailable,
    elapsedTime,
  };

  const { ok, errors } = validateEvidenceReceipt(receipt);
  if (!ok) {
    throw new Error(`invalid evidence receipt: ${errors.join("; ")}`);
  }
  return Object.freeze(receipt);
}

/**
 * Render a receipt as a compact human-readable block for the terminal or a
 * chat reply. Plain language; never green-washes a contradiction.
 */
export function renderEvidenceReceipt(receipt) {
  const v = receipt.verificationResult;
  const icon =
    v === VERIFICATION_STATES.VERIFIED ? "✓" :
    v === VERIFICATION_STATES.CONTRADICTED ? "✗" :
    v === VERIFICATION_STATES.UNVERIFIED ? "?" : "–";
  const label =
    v === VERIFICATION_STATES.VERIFIED ? "VERIFIED" :
    v === VERIFICATION_STATES.CONTRADICTED ? "CHANGE NOT VERIFIED" :
    v === VERIFICATION_STATES.UNVERIFIED ? "UNVERIFIED" : "NOT APPLICABLE";
  const lines = [`${icon} ${label}`, `${receipt.actionType}: ${receipt.targetIdentity ?? "(no target)"}`];
  if (receipt.failureReason) lines.push(receipt.failureReason);
  if (receipt.executionStatus === EXECUTION_STATES.PARTIAL) {
    lines.push("Execution was partial — see per-action results.");
  }
  if (receipt.rollbackAvailable) lines.push("A backup of the previous state is available.");
  return lines.join("\n");
}
