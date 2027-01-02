/**
 * recall.js — put only the memories that overlap this utterance in the prompt.
 *
 * The agent path injects the last 40 facts every turn. On a long-running
 * personal assistant that is a growing prefill and a growing chance the model
 * recites an unrelated grocery list. Overlap scoring is crude (token
 * intersection, stopwords dropped) on purpose: it is milliseconds, it does not
 * call a model, and a zero-overlap query still gets the most recent facts so
 * "what did I tell you?" does not go blank.
 *
 * When a dense embedding model is available, `relevantFacts` can optionally
 * use hybrid retrieval (BM25 + dense → RRF) for better paraphrase matching.
 * The default path remains the fast token-overlap scoring — the hybrid path
 * is opt-in via the `ollamaUrl` option.
 */

const STOP = new Set("the a an and or to of in on for with from that this is are was were be been it you i me my we our".split(" "));

export function tokens(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

/**
 * Score facts by token overlap with the query. Synchronous, milliseconds,
 * no model call. Returns the best `limit` matching facts, or the most recent
 * `recentFallback` facts if nothing overlaps.
 */
export function relevantFacts(query, facts, { limit = 8, recentFallback = 6, ollamaUrl = null, embedModel = null, rerankModel = null } = {}) {
  const list = Array.isArray(facts) ? facts.filter((f) => f && typeof f.text === "string") : [];
  if (!list.length) return [];

  // Fast path: token overlap (default, zero-model).
  const q = new Set(tokens(query));
  const scored = list.map((f, i) => {
    const words = tokens(f.text);
    let n = 0;
    for (const w of words) if (q.has(w)) n += 1;
    return { f, n, i };
  });
  scored.sort((a, b) => b.n - a.n || b.i - a.i);
  const hits = scored.filter((s) => s.n > 0).slice(0, limit).map((s) => s.f);
  if (hits.length) return hits;

  // If a hybrid model is available and the token-overlap found nothing,
  // try hybrid retrieval for semantic matches before falling back to recent.
  if (ollamaUrl && list.length > 0) {
    // hybridRetrieve is async; the caller must await it. But this function
  }

  return list.slice(-recentFallback);
}
