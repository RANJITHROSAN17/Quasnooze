/**
 * Shared contributor data helpers for the website and the README generator.
 *
 * This module is deliberately browser-safe: it has no filesystem, token, or
 * Node-only dependencies. Callers may provide a fetch implementation for tests
 * or for an authenticated workflow.
 */

export const CONTRIBUTOR_REPO = "RANJITHROSAN17/Quasnooze";
export const CONTRIBUTOR_API = `https://api.github.com/repos/${CONTRIBUTOR_REPO}`;

const LOGIN_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
const AVATAR_SIZE = 112;

function cleanLogin(value) {
  const login = String(value ?? "")
    .replace(/^app\//, "")
    .replace(/\[bot\]$/i, "");
  return LOGIN_PATTERN.test(login) ? login : null;
}

function profileFor(login, candidate) {
  const fallback = `https://github.com/${encodeURIComponent(login)}`;
  try {
    const url = new URL(candidate || fallback);
    if (url.protocol === "https:" && (url.hostname === "github.com" || url.hostname === "www.github.com")) {
      return url.toString();
    }
  } catch {
    // Use the constructed profile below.
  }
  return fallback;
}

function avatarFor(login, candidate) {
  const fallback = `https://github.com/${encodeURIComponent(login)}.png?size=${AVATAR_SIZE}`;
  try {
    const url = new URL(candidate || fallback);
    const allowedHost =
      url.hostname === "avatars.githubusercontent.com" ||
      url.hostname === "github.com" ||
      url.hostname === "githubusercontent.com";
    if (url.protocol !== "https:" || !allowedHost) return fallback;
    url.searchParams.set("size", String(AVATAR_SIZE));
    return url.toString();
  } catch {
    return fallback;
  }
}

/** Aggregate the same PR-author semantics used by the README generator. */
export function aggregatePrAuthors(pulls = []) {
  const byKey = new Map();
  for (const pull of pulls) {
    const user = pull?.user;
    const rawLogin = String(user?.login ?? "");
    const login = cleanLogin(rawLogin);
    if (!login) continue;
    const isBot = user.type === "Bot" || /\[bot\]$/i.test(rawLogin) || rawLogin.startsWith("app/");
    const key = login.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      existing.prs += 1;
      continue;
    }
    byKey.set(key, {
      login,
      display: isBot && login.toLowerCase() === "dependabot" ? "Dependabot" : login,
      isBot,
      profile: profileFor(login, user.html_url),
      avatar: !isBot || !user.avatar_url
        ? `https://github.com/${encodeURIComponent(login)}.png?size=${AVATAR_SIZE}`
        : avatarFor(login, user.avatar_url),
      prs: 1,
    });
  }
  return [...byKey.values()].sort(
    (a, b) => b.prs - a.prs || a.login.localeCompare(b.login, undefined, { sensitivity: "base" }),
  );
}

/** Aggregate GitHub's contributors endpoint for the live Community page. */
export function aggregateGithubContributors(contributors = []) {
  const byKey = new Map();
  for (const contributor of contributors) {
    const login = cleanLogin(contributor?.login);
    if (!login) continue;
    const key = login.toLowerCase();
    const contributions = Number.isFinite(contributor.contributions)
      ? Math.max(0, Math.floor(contributor.contributions))
      : 0;
    const existing = byKey.get(key);
    if (existing) {
      existing.contributions += contributions;
      continue;
    }
    byKey.set(key, {
      login,
      display: login,
      profile: profileFor(login, contributor.html_url),
      avatar: avatarFor(login, contributor.avatar_url),
      contributions,
    });
  }
  return [...byKey.values()].sort(
    (a, b) => b.contributions - a.contributions || a.login.localeCompare(b.login, undefined, { sensitivity: "base" }),
  );
}

async function fetchPage(fetchImpl, url, headers) {
  if (typeof fetchImpl !== "function") throw new Error("fetch is not available");
  const response = await fetchImpl(url, {
    headers: { accept: "application/vnd.github+json", ...headers },
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${url}`);
  const batch = await response.json();
  if (!Array.isArray(batch)) throw new Error(`GitHub API returned a non-array response for ${url}`);
  return batch;
}

/** Fetch every PR and aggregate its authors, optionally with workflow auth. */
export async function fetchPrAuthors({
  fetchImpl = globalThis.fetch,
  maxPages = 20,
  headers = {},
} = {}) {
  const pulls = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const url = `${CONTRIBUTOR_API}/pulls?state=all&per_page=100&page=${page}`;
    const batch = await fetchPage(fetchImpl, url, headers);
    if (batch.length === 0) break;
    pulls.push(...batch);
    if (batch.length < 100) break;
  }
  return { pulls, authors: aggregatePrAuthors(pulls) };
}

/** Fetch GitHub's live contributor list for the animated Community page. */
export async function fetchGithubContributors({ fetchImpl = globalThis.fetch, maxPages = 10 } = {}) {
  const contributors = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const url = `${CONTRIBUTOR_API}/contributors?per_page=100&page=${page}`;
    const batch = await fetchPage(fetchImpl, url, {});
    if (batch.length === 0) break;
    contributors.push(...batch);
    if (batch.length < 100) break;
  }
  return aggregateGithubContributors(contributors);
}
