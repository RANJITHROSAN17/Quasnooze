/**
 * knowledge-engine.js — XERJ-inspired local knowledge engine.
 *
 * Three knowledge tiers, all local, all deterministic:
 *   1. Personal:  owner-saved notes and facts (Mode A, no AI).
 *   2. Project:   repository documentation and code structure (Mode A).
 *   3. Public:    verified reference material from the bundled corpus (Mode A).
 *
 * Query path: BM25 keyword retrieval (always available, no model needed)
 *             with optional dense embedding reranking when a local model
 *             is installed. Falls back to BM25-only when no model exists.
 *
 * Privacy: all data stays on disk in the Quasnooze store. No network
 * calls are made for retrieval. Dense embedding uses the local Ollama
 * instance at 127.0.0.1:11434 only.
 */
import { bm25Rank, hybridRetrieve, tokenize, checkRetrievalModels, DEFAULT_EMBED_MODEL } from "./retrieval.js";
import { readVersioned, mutateJson, ensureData } from "./store.js";
import { config } from "./config.js";
import { join } from "node:path";

const KNOWLEDGE_PATH = join(config.dataDir, "knowledge", "entries.json");
const KNOWLEDGE_SCHEMA_VERSION = 1;
const MAX_ENTRIES = 500;
const MAX_ENTRY_CHARS = 4000;

/** Deterministic knowledge entry shape. */
function validateEntry(raw, index) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Entry " + index + " is not an object.");
  }
  const id = String(raw.id || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("Entry " + index + " has a bad id.");
  const tier = String(raw.tier || "").trim();
  if (!["personal", "project", "public"].includes(tier)) throw new Error("Entry " + index + " has a bad tier.");
  const title = String(raw.title || "").trim();
  if (title.length < 1 || title.length > 200) throw new Error("Entry " + index + " has a bad title.");
  const body = String(raw.body || "").trim();
  if (body.length < 1 || body.length > MAX_ENTRY_CHARS) throw new Error("Entry " + index + " has a bad body.");
  const tags = Array.isArray(raw.tags) ? raw.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 20) : [];
  return { id, tier, title, body, tags, updatedAt: String(raw.updatedAt || new Date().toISOString()) };
}

/** Read all knowledge entries from the store. */
export function readKnowledge() {
  ensureData();
  const raw = readVersioned(KNOWLEDGE_PATH, { version: KNOWLEDGE_SCHEMA_VERSION, entries: [] });
  // readVersioned wraps the data in { value: ... }
  const data = raw && typeof raw === "object" && "value" in raw ? raw.value : raw;
  if (!data || typeof data !== "object") return { version: KNOWLEDGE_SCHEMA_VERSION, entries: [] };
  const entries = Array.isArray(data.entries) ? data.entries : [];
  return { version: data.version ?? KNOWLEDGE_SCHEMA_VERSION, entries };
}

/** Add or update a knowledge entry. Deterministic, no AI. */
export function saveKnowledgeEntry(entry) {
  ensureData();
  const validated = validateEntry({ ...entry, updatedAt: new Date().toISOString() }, 0);
  return mutateJson(KNOWLEDGE_PATH, { version: KNOWLEDGE_SCHEMA_VERSION, entries: [] }, (store) => {
    const entries = Array.isArray(store.entries) ? store.entries : [];
    const idx = entries.findIndex(e => e.id === validated.id);
    if (idx >= 0) entries[idx] = validated;
    else entries.push(validated);
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    return store;
  });
}

/** Delete a knowledge entry by id. */
export function deleteKnowledgeEntry(id) {
  ensureData();
  return mutateJson(KNOWLEDGE_PATH, { version: KNOWLEDGE_SCHEMA_VERSION, entries: [] }, (store) => {
    const entries = Array.isArray(store.entries) ? store.entries : [];
    const filtered = entries.filter(e => e.id !== id);
    store.entries = filtered;
    return store;
  });
}

/** List knowledge entries, optionally filtered by tier. */
export function listKnowledge(tier = null) {
  const { entries } = readKnowledge();
  const filtered = tier ? entries.filter(e => e.tier === tier) : entries;
  return filtered.map(e => ({ id: e.id, tier: e.tier, title: e.title, updatedAt: e.updatedAt }));
}

/**
 * Search knowledge using BM25 (always available, no model needed).
 * Returns ranked entries with scores. Optionally uses dense embedding
 * reranking when a local model is installed.
 */
export async function searchKnowledge(query, { tier = null, limit = 10, signal, ollamaUrl } = {}) {
  const { entries } = readKnowledge();
  const pool = tier ? entries.filter(e => e.tier === tier) : entries;
  if (!pool.length) return { results: [], method: "empty", total: 0 };
  const chunks = pool.map((e, i) => ({
    id: e.id,
    tier: e.tier,
    title: e.title,
    body: e.body,
    text: (e.title + " " + e.body + " " + (e.tags || []).join(" ")).trim(),
    index: i,
  }));
  const queryText = query.trim();
  if (!queryText) return { results: [], method: "empty", total: pool.length };
  try {
    const modelsOk = await checkRetrievalModels({ ollamaUrl, timeoutMs: 2000, signal });
    if (modelsOk) {
      const hybrid = await hybridRetrieve(chunks, queryText, { ollamaUrl, signal });
      const top = hybrid.slice(0, limit).map(r => ({
        id: pool[r.index].id, tier: pool[r.index].tier, title: pool[r.index].title,
        body: pool[r.index].body, tags: pool[r.index].tags, score: r.score,
      }));
      return { results: top, method: "hybrid", total: pool.length };
    }
  } catch {
    // Dense model unavailable — fall through to BM25-only.
  }
  const ranked = bm25Rank(chunks, queryText);
  const top = ranked.slice(0, limit).map(r => ({
    id: pool[r.index].id, tier: pool[r.index].tier, title: pool[r.index].title,
    body: pool[r.index].body, tags: pool[r.index].tags, score: r.score,
  }));
  return { results: top, method: "bm25", total: pool.length };
}

/** Save a note via voice: "remember that ..." / "note that ..." */
export function rememberNote(text, { id = null, tier = "personal", title = null, tags = [] } = {}) {
  const body = String(text || "").trim();
  if (!body || body.length > MAX_ENTRY_CHARS) throw new Error("Note text is empty or too long.");
  const autoId = id || "note-" + Date.now().toString(36);
  const autoTitle = title || body.slice(0, 80);
  const entry = { id: autoId, tier, title: autoTitle, body, tags, updatedAt: new Date().toISOString() };
  saveKnowledgeEntry(entry);
  return entry;
}

/** Get a single entry by id. */
export function getKnowledgeEntry(id) {
  const { entries } = readKnowledge();
  return entries.find(e => e.id === id) || null;
}

/** Knowledge engine status: entry counts, model availability. */
export async function knowledgeStatus({ ollamaUrl, signal } = {}) {
  const { entries } = readKnowledge();
  const byTier = { personal: 0, project: 0, public: 0 };
  for (const e of entries) { if (byTier[e.tier] !== undefined) byTier[e.tier]++; }
  let modelAvailable = false;
  try {
    modelAvailable = await checkRetrievalModels({ ollamaUrl, timeoutMs: 2000, signal });
  } catch { /* model not available */ }
  return { total: entries.length, byTier, modelAvailable, embedModel: DEFAULT_EMBED_MODEL };
}
