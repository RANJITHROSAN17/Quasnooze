export const SEARCH_BACKENDS = Object.freeze(["ddg","tavily","brave","exa","searxng"]);
const UA = "Mozilla/5.0 (compatible; Quasnooze/1.0)";

function stripHtml(h) {
  let out = String(h || "");
  for (let i = 0; i < 5; i++) { const n = out.replace(/<[^>]*>/g, ""); if (n === out) break; out = n; }
  return out.replace(/[<>]/g, "").replace(/&quot;/g,'"').replace(/&#0*39;/g,"'")
    .replace(/&#0*27;/g,"'").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").trim();
}
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }
const timeout = (ms) => AbortSignal.timeout(ms);

async function ddgSearch(q, { limit = 6, signal } = {}) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
    { headers: { "user-agent": UA }, signal: signal ?? timeout(12000) });
  if (!res.ok) throw new Error(`DDG HTTP ${res.status}`);
  const html = await res.text();
  const hits = []; const re = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && hits.length < limit) {
    const url = m[1].includes("uddg=") ? safeDecode(m[1].split("uddg=")[1].split("&")[0]) : m[1];
    hits.push({ title: stripHtml(m[2]), url, snippet: stripHtml(m[3]).slice(0, 220) });
  }
  return { hits };
}

async function tavilySearch(q, { apiKey, limit = 6, signal } = {}) {
  if (!apiKey) throw new Error("TAVILY_API_KEY is not set");
  const res = await fetch("https://api.tavily.com/search", { method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, query: q, max_results: limit, search_depth: "basic" }),
    signal: signal ?? timeout(12000) });
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const d = await res.json();
  return { hits: (d.results || []).slice(0, limit).map(r => ({ title: r.title || r.url, url: r.url, snippet: (r.content || "").slice(0, 220) })) };
}

async function braveSearch(q, { apiKey, limit = 6, signal } = {}) {
  if (!apiKey) throw new Error("BRAVE_API_KEY is not set");
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${limit}`,
    { headers: { "x-api-key": apiKey, "accept": "application/json" }, signal: signal ?? timeout(12000) });
  if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
  const d = await res.json();
  return { hits: (d.web?.results || []).slice(0, limit).map(r => ({ title: stripHtml(r.title || r.url), url: r.url, snippet: stripHtml(r.description || "").slice(0, 220) })) };
}

async function exaSearch(q, { apiKey, limit = 6, signal } = {}) {
  if (!apiKey) throw new Error("EXA_API_KEY is not set");
  const res = await fetch("https://api.exa.ai/search", { method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey, query: q, numResults: limit, type: "auto" }),
    signal: signal ?? timeout(12000) });
  if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
  const d = await res.json();
  return { hits: (d.results || []).slice(0, limit).map(r => ({ title: r.title || r.url, url: r.url, snippet: (r.text || r.summary || "").slice(0, 220) })) };
}

async function searxngSearch(q, { baseUrl, limit = 6, signal } = {}) {
  if (!baseUrl) throw new Error("SEARXNG_URL is not set");
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/search?q=${encodeURIComponent(q)}&format=json`,
    { headers: { "accept": "application/json" }, signal: signal ?? timeout(12000) });
  if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
  const d = await res.json();
  return { hits: (d.results || []).slice(0, limit).map(r => ({ title: stripHtml(r.title || r.url), url: r.url, snippet: stripHtml(r.content || "").slice(0, 220) })) };
}

const BACKEND_IMPLS = { ddg: ddgSearch, tavily: tavilySearch, brave: braveSearch, exa: exaSearch, searxng: searxngSearch };

export async function searchWeb(q, { backend = "ddg", apiKey = "", searxngUrl = "", limit = 6, signal } = {}) {
  const impl = BACKEND_IMPLS[backend] || ddgSearch;
  try {
    const r = await impl(q, { apiKey, baseUrl: searxngUrl, limit, signal });
    return { hits: r.hits, backend, fallback: false };
  } catch (err) {
    if (backend !== "ddg") {
      try { const r = await ddgSearch(q, { limit, signal }); return { hits: r.hits, backend: "ddg", fallback: true }; }
      catch { throw err; }
    }
    throw err;
  }
}

export function extractReadableText(html, { maxChars = 8000 } = {}) {
  let out = String(html || "");
  out = out.replace(/[<>]/g, "");
  out = stripHtml(out).replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  return out.slice(0, maxChars);
}

export async function fetchPage(url, { maxChars = 8000, signal } = {}) {
  if (!url || typeof url !== "string") return { text: "", title: "", url: "", ok: false, error: "No URL provided" };
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, "accept": "text/html,application/xhtml+xml" }, signal: signal ?? timeout(15000) });
    if (!res.ok) return { text: "", title: "", url, ok: false, error: `HTTP ${res.status}` };
    const html = await res.text();
    const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return { text: extractReadableText(html, { maxChars }), title: t ? stripHtml(t[1]) : url, url, ok: true };
  } catch (err) { return { text: "", title: "", url, ok: false, error: err.message }; }
}
