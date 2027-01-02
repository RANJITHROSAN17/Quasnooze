/** Retrieval tests: BM25 ranking, RRF fusion, and hybrid retrieve fallback. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  tokenize,
  bm25Rank,
  reciprocalRankFusion,
  cosineSimilarity,
  hybridRetrieve,
  checkRetrievalModels,
  RRF_K,
} from "../src/retrieval.js";

const dataDir = mkdtempSync(join(tmpdir(), "quasnooze-retrieval-"));

after(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

test("tokenize extracts lowercase word tokens", () => {
  assert.deepEqual(tokenize("Hello World foo"), ["hello", "world", "foo"]);
  assert.deepEqual(tokenize(""), []);
  assert.deepEqual(tokenize(null), []);
});

test("bm25Rank returns results sorted by score with coverage gate", () => {
  const chunks = [
    { text: "the travel policy covers meals and hotels", counts: new Map([["travel", 1], ["policy", 1], ["meals", 1], ["hotels", 1]]), length: 4 },
    { text: "the travel teleportation allowance is undefined", counts: new Map([["travel", 1], ["teleportation", 1], ["allowance", 1]]), length: 3 },
    { text: "completely unrelated content about gardening", counts: new Map([["gardening", 1]]), length: 1 },
  ];
  const results = bm25Rank(chunks, "travel policy meals");
  assert.ok(results.length > 0);
  assert.equal(results[0].text, "the travel policy covers meals and hotels");
  // Coverage gate: "teleportation allowance" only matches 1 of 3 query terms
  // (2*1 < 3), so it must be filtered out.
  assert.ok(!results.some((r) => r.text.includes("teleportation")));
});

test("bm25Rank returns empty for empty input", () => {
  assert.deepEqual(bm25Rank([], "query"), []);
  assert.deepEqual(bm25Rank([{ text: "x", counts: new Map(), length: 0 }], ""), []);
});

test("reciprocalRankFusion merges two ranked lists", () => {
  const listA = [
    { _id: "a", text: "alpha", _source: "bm25" },
    { _id: "b", text: "beta", _source: "bm25" },
  ];
  const listB = [
    { _id: "b", text: "beta", _source: "dense" },
    { _id: "c", text: "gamma", _source: "dense" },
  ];
  const fused = reciprocalRankFusion([listA, listB]);
  assert.equal(fused.length, 3);
  // "b" appears in both lists at rank 2 and rank 1 — highest fused score
  assert.equal(fused[0]._id, "b");
  assert.equal(fused[0]._sources.length, 2);
});

test("reciprocalRankFusion uses k=60 default", () => {
  const list = [{ _id: "x", text: "x" }];
  const fused = reciprocalRankFusion([list], RRF_K);
  assert.equal(fused[0].score, 1 / (60 + 1));
});

test("cosineSimilarity computes correctly", () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-10);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(cosineSimilarity([1, 1], [1, 1]) - 1) < 1e-10);
  assert.equal(cosineSimilarity(null, [1, 0]), 0);
  assert.equal(cosineSimilarity([1], [1, 0]), 0);
});

test("hybridRetrieve falls back to BM25-only without ollamaUrl", async () => {
  const chunks = [
    { _id: "1", text: "the travel policy covers meals", counts: new Map([["travel", 1], ["policy", 1], ["meals", 1]]), length: 3 },
    { _id: "2", text: "gardening tips for winter", counts: new Map([["gardening", 1], ["tips", 1]]), length: 2 },
  ];
  const results = await hybridRetrieve(chunks, "travel policy", { ollamaUrl: null, limit: 5 });
  assert.ok(results.length > 0);
  assert.equal(results[0]._method, "bm25");
  assert.equal(results[0].text, "the travel policy covers meals");
});

test("hybridRetrieve returns empty for empty input", async () => {
  assert.deepEqual(await hybridRetrieve([], "query"), []);
  assert.deepEqual(await hybridRetrieve([{ text: "x" }], ""), []);
});

test("hybridRetrieve uses hybrid method with mock Ollama server", async () => {
  // Mock Ollama /api/embed and /api/rerank
  const embedVectors = [
    [0.9, 0.1], // query
    [0.8, 0.2], // chunk 1
    [0.1, 0.9], // chunk 2
  ];
  const server = createServer((req, res) => {
    if (req.url === "/api/embed") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ embeddings: embedVectors }));
    } else if (req.url === "/api/rerank") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        results: [{ relevance_score: 0.9 }, { relevance_score: 0.1 }],
      }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  try {
    const chunks = [
      { _id: "1", text: "the travel policy covers meals", counts: new Map([["travel", 1], ["policy", 1], ["meals", 1]]), length: 3 },
      { _id: "2", text: "gardening tips for winter", counts: new Map([["gardening", 1], ["tips", 1]]), length: 2 },
    ];
    const results = await hybridRetrieve(chunks, "travel policy", {
      ollamaUrl: url,
      embedModel: "test-embed",
      rerankModel: "test-rerank",
      limit: 2,
    });
    assert.ok(results.length > 0);
    assert.equal(results[0]._method, "hybrid");
    // The cross-encoder scored chunk 1 higher (0.9 > 0.1)
    assert.equal(results[0]._id, "1");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("hybridRetrieve degrades to BM25 when Ollama embed fails", async () => {
  // Mock Ollama that returns 500 for /api/embed
  const server = createServer((req, res) => {
    res.writeHead(500);
    res.end(JSON.stringify({ error: "model not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  try {
    const chunks = [
      { _id: "1", text: "the travel policy covers meals", counts: new Map([["travel", 1], ["policy", 1], ["meals", 1]]), length: 3 },
    ];
    const results = await hybridRetrieve(chunks, "travel policy", {
      ollamaUrl: url,
      embedModel: "missing-model",
      rerankModel: "missing-model",
      limit: 2,
    });
    assert.ok(results.length > 0);
    // Embed failed, so BM25 results are returned directly
    assert.equal(results[0]._method, "bm25");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("checkRetrievalModels returns false without ollamaUrl", async () => {
  const result = await checkRetrievalModels({ ollamaUrl: null });
  assert.equal(result.embedAvailable, false);
  assert.equal(result.rerankAvailable, false);
});

test("checkRetrievalModels checks /api/tags for model availability", async () => {
  const server = createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "bge-m3" }, { name: "other-model" }] }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  try {
    const result = await checkRetrievalModels({
      ollamaUrl: url,
      embedModel: "bge-m3",
      rerankModel: "bge-reranker-v2-m3",
    });
    assert.equal(result.embedAvailable, true);
    assert.equal(result.rerankAvailable, false);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
