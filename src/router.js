/**
 * router.js — try backends in order, stop at the first that answers.
 *
 * The ordered list is the whole policy, and every attempt is
 * recorded so a caller can say not just "it failed" but "the local model was rate limited, the
 * cloud key was rejected, and here is what each one said".
 *
 * Three rules matter more than the loop itself.
 *
 * 1. A final failure stops the chain. A malformed request or an over-long conversation fails
 *    identically everywhere, so trying it again elsewhere only doubles the latency (and, on a
 *    metered API, the bill). `FINAL_CODES` in failure.js is that list.
 *
 * 2. Streaming pins the chain to one backend. If text has already been handed to a caller, a
 *    second attempt would print the answer's beginning twice, so a failure after that point is
 *    reported as STREAM_CUT rather than retried.
 *
 * 3. Before failing over to the next backend, a transient failure is retried on the SAME
 *    backend a bounded number of times, with backoff. Transient outages (rate limits,
 *    unreachable, timeout, upstream breakage) often clear in seconds; retrying the local
 *    backend before paying for a cloud failover is both faster and cheaper. The retry budget
 *    is bounded (retries + backoff are capped) so a dead backend never stalls the turn, and
 *    `retryAfterSeconds` from the provider is honoured when present.
 */
import { CODES, QuasError, classify } from "./failure.js";

/** Default per-backend retry budget: at most this many retries after the first attempt. */
export const DEFAULT_MAX_RETRIES = 2;
/** Default base backoff between retries, in milliseconds. */
export const DEFAULT_RETRY_BASE_MS = 500;
/** Hard ceiling on a single wait, so a huge retryAfter cannot stall the turn. */
export const DEFAULT_RETRY_MAX_WAIT_MS = 8_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ResilientRouter {
  /**
   * @param backends ordered candidates `{ name, provider?, chat(messages, options) }`
   * @param options.now injectable clock, so tests can assert timings without sleeping
   * @param options.onAttempt called after each attempt with its record (telemetry hook)
   * @param options.sleep injectable waiter, so tests never actually sleep
   * @param options.maxRetries bounded per-backend retry budget (default 2)
   * @param options.retryBaseMs base backoff between retries (default 500)
   * @param options.retryMaxWaitMs ceiling on a single wait (default 8000)
   */
  constructor(backends, { now = () => Date.now(), onAttempt = null, sleep: sleepFn = sleep, maxRetries = DEFAULT_MAX_RETRIES, retryBaseMs = DEFAULT_RETRY_BASE_MS, retryMaxWaitMs = DEFAULT_RETRY_MAX_WAIT_MS } = {}) {
    if (!Array.isArray(backends) || backends.length === 0) {
      throw new Error("ResilientRouter needs at least one backend");
    }
    this.backends = backends;
    this.now = now;
    this.onAttempt = onAttempt;
    this.sleep = sleepFn;
    this.maxRetries = maxRetries;
    this.retryBaseMs = retryBaseMs;
    this.retryMaxWaitMs = retryMaxWaitMs;
  }

  /** The candidate names, in order — what `pinch doctor` shows as the turn's plan. */
  get plan() {
    return this.backends.map((backend) => backend.provider || backend.name);
  }

  async run(messages, options = {}) {
    const attempts = [];
    let primaryFailure = null;
    // True once the chain has moved past the first backend due to failures.
    // A same-backend retry that recovered is not a failover, so it is not
    // "degraded": the answer still came from the primary.
    let failedOver = false;
    // The turn's cancellation signal. A user interrupt stops the chain here:
    // no next candidate is tried (the user asked for less model, not another
    // model), the cancelled attempt never wears a failure's code, and it is
    // never reported as STREAM_CUT — that code means a stream that broke, not
    // one somebody stopped.
    const signal = options.signal;

    /**
     * Attempt the backend once, classify any failure, and decide whether to
     * retry the SAME backend or fail over. Returns the QuasError to throw
     * when the backend is exhausted (or the attempt record on success).
     */
    const attemptBackend = async (backend, label, attemptIndex) => {
      const started = this.now();
      let emitted = false;
      let deltaError = null;
      const forwarded =
        typeof options.onDelta === "function"
          ? (piece) => {
              emitted = true;
              try {
                options.onDelta(piece);
              } catch (err) {
                deltaError = err;
                throw err;
              }
            }
          : undefined;

      try {
        const result = await backend.chat(messages, { ...options, onDelta: forwarded });
        const record = { backend: label, ok: true, ms: this.now() - started, streamed: emitted, attempt: attemptIndex + 1 };
        attempts.push(record);
        this.onAttempt?.(record);
        return { ok: true, record, result };
      } catch (err) {
        // Cancelled mid-attempt: rethrow the cancellation itself, before any
        // classification or attempt bookkeeping — an interrupt is the caller's
        // own action, not something that happened to the backend.
        if (signal?.aborted) throw err;
        // Caller streaming callback bugs are not backend outages or STREAM_CUT.
        if (deltaError !== null && err === deltaError) throw err;
        const failure = classify(err, { provider: label });
        const record = {
          backend: label,
          ok: false,
          code: failure.code,
          status: failure.status || undefined,
          message: failure.message,
          ms: this.now() - started,
          streamed: emitted,
          attempt: attemptIndex + 1,
        };
        attempts.push(record);
        this.onAttempt?.(record);
        if (!primaryFailure) primaryFailure = failure;

        // A stream that already emitted text is never retried anywhere: a
        // second attempt would print the answer's beginning twice.
        if (emitted) {
          return { ok: false, throw: new QuasError(CODES.STREAM_CUT, failure.message, {
            provider: label,
            status: failure.status,
            attempts,
            cause: err,
          }) };
        }
        // Final failures (bad input, context limit) are not retried — they
        // fail identically on every backend, so retrying or failing over
        // only doubles the latency and the bill.
        if (failure.final) {
          return { ok: false, throw: new QuasError(failure.code, failure.message, {
            provider: label,
            status: failure.status,
            attempts,
            retryAfterSeconds: failure.retryAfterSeconds,
            cause: err,
          }) };
        }
        return { ok: false, failure, emitted };
      }
    };

    for (let bi = 0; bi < this.backends.length; bi++) {
      const backend = this.backends[bi];
      if (signal?.aborted) {
        throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
      }
      const label = backend.provider || backend.name;

      // Bounded retry on the SAME backend before paying for a failover:
      // transient outages (rate limit, unreachable, timeout, upstream
      // breakage) often clear in seconds, and a local retry is faster and
      // cheaper than a cloud failover. The budget is hard-bounded so a dead
      // backend can never stall the turn.
      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        const outcome = await attemptBackend(backend, label, attempt);
        if (outcome.ok) {
          return {
            result: outcome.result,
            attempts,
            provider: outcome.result?.provider || label,
            index: bi,
            /** Answered, but not by the primary: the numbers are real, something upstream was not. */
            degraded: failedOver,
          };
        }
        if (outcome.throw) throw outcome.throw;

        // Not ok, not final, not streamed. Wait before retrying, honouring
        // the provider's own retry-after window when it gave one. The wait
        // is capped so a huge retryAfter cannot stall the turn.
        const isLastAttempt = attempt === this.maxRetries;
        if (!isLastAttempt) {
          const retryAfterMs = outcome.failure.retryAfterSeconds != null
            ? Math.min(Math.max(outcome.failure.retryAfterSeconds * 1000, 0), this.retryMaxWaitMs)
            : Math.min(this.retryBaseMs * 2 ** attempt, this.retryMaxWaitMs);
          if (retryAfterMs > 0) {
            try {
              await this.sleep(retryAfterMs);
            } catch {
              // A waiter that rejects (e.g. cancelled) just proceeds to the
              // next attempt; the attempt itself re-checks the signal.
            }
          }
        }
      }
      // Exhausted this backend's retry budget: on to the next candidate.
      // This is a real failover — the answer, if one comes, is not from the primary.
      failedOver = true;
    }

    // Nothing answered. Report the *primary's* reason — it is the one that explains the turn —
    // with the whole trail attached so a caller can show what else was tried.
    const failure = primaryFailure || new QuasError(CODES.UNREACHABLE, "no backend answered", {});
    throw new QuasError(failure.code, failure.message, {
      provider: failure.provider || attempts[0]?.backend || null,
      status: failure.status,
      attempts,
      retryAfterSeconds: failure.retryAfterSeconds,
      cause: failure.cause || null,
    });
  }
}
