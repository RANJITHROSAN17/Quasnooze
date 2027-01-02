/**
 * site-redesign.test.js — verifies the Quasnooze Living Intelligence website:
 *   1. All pages exist, carry metadata, zero external CDN scripts/fonts, zero innerHTML.
 *   2. Every internal relative link and asset resolves on disk (zero 404s on GitHub Pages).
 *   3. All 8 Interactive Verification Playground scenarios execute real verify-core.js logic.
 *   4. Hardware advisor thresholds stay synchronized with src/model-choice.js.
 *   5. site/data/site-data.json is fresh and matches real repo artifacts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PLAYGROUND_SCENARIOS,
  VERIFIED,
  CONTRADICTED,
  UNVERIFIED,
} from "../site/playground-scenarios.js";
import { computeHardwareRecommendation } from "../site/hardware-advisor.js";
import { SITE_LANGS } from "../site/i18n-strings.js";
import { recommendOllamaModel } from "../src/model-choice.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site");

const PAGES = [
  "index.html",
  "compare/index.html",
  "use-cases/index.html",
  "developers/index.html",
  "trust/index.html",
  "roadmap/index.html",
  "docs/index.html",
  "releases/index.html",
  "community/index.html",
  "404.html",
];

const JS_FILES = [
  "app.js",
  "scene.js",
  "receipt.js",
  "site-nav.js",
  "subpage.js",
  "playground-scenarios.js",
  "hardware-advisor.js",
  "i18n-strings.js",
];

test("all redesigned website pages have metadata, skip links, and zero external CDN assets", () => {
  for (const rel of PAGES) {
    const html = readFileSync(join(site, rel), "utf8");
    assert.match(html, /<title>[^<]+<\/title>/, `${rel}: missing title`);
    assert.match(html, /name="description"/, `${rel}: missing description`);
    assert.match(html, /class="skip-link"/, `${rel}: missing skip link`);
    assert.doesNotMatch(html, /<script[^>]+src="https?:/i, `${rel}: external script forbidden`);
    assert.doesNotMatch(html, /<link[^>]+href="https?:\/\/fonts\./i, `${rel}: external font CDN forbidden`);
    assert.doesNotMatch(html, /innerHTML/i, `${rel}: innerHTML forbidden`);
  }
});

test("website JS modules never use innerHTML or external fetch trackers", () => {
  for (const rel of JS_FILES) {
    const src = readFileSync(join(site, rel), "utf8");
    assert.doesNotMatch(src, /innerHTML/i, `${rel}: innerHTML forbidden`);
    assert.doesNotMatch(src, /outerHTML/i, `${rel}: outerHTML forbidden`);
    assert.doesNotMatch(src, /fetch\(["']https?:/i, `${rel}: runtime third-party fetch forbidden`);
  }
});

test("every internal relative link and asset across all redesigned pages resolves", () => {
  for (const rel of PAGES) {
    const pageDir = dirname(join(site, rel));
    const html = readFileSync(join(site, rel), "utf8");
    const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((r) => !/^(https?:|mailto:|data:|#)/.test(r));

    for (const raw of refs) {
      const clean = raw.split("#")[0].split("?")[0];
      if (!clean) continue;
      const target = clean.startsWith("/Quasnooze/")
        ? join(site, clean.slice("/Quasnooze/".length))
        : resolve(pageDir, clean);
      const exists = existsSync(target) || (clean.endsWith("/") && existsSync(join(target, "index.html")));
      assert.ok(exists, `${rel} references missing target "${raw}" (resolved: ${target})`);
    }
  }
});

test("all 8 Verification Playground scenarios run real verify-core.js and return honest verdicts", async () => {
  assert.equal(PLAYGROUND_SCENARIOS.length, 8);
  const expected = new Map([
    ["write-ok", VERIFIED],
    ["write-mismatch", CONTRADICTED],
    ["write-missing", CONTRADICTED],
    ["reminder-missing", CONTRADICTED],
    ["reminder-dup", CONTRADICTED],
    ["perm-denied", UNVERIFIED],
    ["incomplete-evidence", UNVERIFIED],
    ["interrupted", UNVERIFIED],
  ]);

  for (const scenario of PLAYGROUND_SCENARIOS) {
    const res = await scenario.run();
    assert.equal(res.status, expected.get(scenario.id), `scenario ${scenario.id} returned wrong verdict`);
    assert.ok(typeof res.detail === "string" && res.detail.length > 0, `${scenario.id}: missing detail`);
    assert.ok(res.executionStatus, `${scenario.id}: missing executionStatus`);
  }
});

test("browser hardware advisor matches src/model-choice.js thresholds exactly", () => {
  const cases = [
    { ramGb: 4, freeDiskGb: 20 },
    { ramGb: 8, freeDiskGb: 3 },
    { ramGb: 8, freeDiskGb: 25 },
    { ramGb: 16, freeDiskGb: 40 },
    { ramGb: 16, freeDiskGb: 5 },
  ];
  for (const c of cases) {
    const ui = computeHardwareRecommendation(c);
    const core = recommendOllamaModel({
      totalMemBytes: c.ramGb * 1024 ** 3,
      freeDiskBytes: c.freeDiskGb * 1024 ** 3,
    });
    assert.equal(ui.model, core.model, `model mismatch at ${c.ramGb} GB RAM`);
    assert.equal(ui.tier, core.tier, `tier mismatch at ${c.ramGb} GB RAM`);
    assert.equal(ui.approxDownloadGb, core.approxDownloadGb, `download size mismatch at ${c.ramGb} GB RAM`);
    assert.equal(Boolean(ui.diskWarning), Boolean(core.diskWarning), `disk warning mismatch at ${c.ramGb} GB RAM / ${c.freeDiskGb} GB disk`);
  }
});

test("site/data/site-data.json is fresh and matches repo artifacts", () => {
  const out = execFileSync(process.execPath, [join(root, "scripts", "build-site-data.js"), "--check"], {
    encoding: "utf8",
  });
  assert.match(out, /site-data: fresh/);
});

test("flagship landing page includes all required redesign sections, CSS parity, and sitemap covers subpages", () => {
  const index = readFileSync(join(site, "index.html"), "utf8");
  for (const id of ["workspace", "voice-assistant", "verify-playground", "benchmarks", "showcase", "privacy", "setup", "hardware", "community"]) {
    assert.match(index, new RegExp(`id="${id}"`), `missing #${id} section`);
  }
  const sitemap = readFileSync(join(site, "sitemap.xml"), "utf8");
  for (const route of ["compare/", "use-cases/", "developers/", "trust/", "roadmap/", "docs/", "releases/", "community/", "demo/verify.html"]) {
    assert.ok(sitemap.includes(route), `sitemap missing ${route}`);
  }
  // Ensure every class used across all 10 HTML pages exists in the styles that page loads.
  const shared = readFileSync(join(site, "style.css"), "utf8");
  const home = readFileSync(join(site, "home.css"), "utf8");
  const missing = [];
  for (const rel of PAGES) {
    const css = rel === "index.html" ? shared + home : shared;
    const html = readFileSync(join(site, rel), "utf8");
    for (const m of html.matchAll(/class="([^"]+)"/g)) {
      for (const c of m[1].split(/\s+/)) {
        if (!c) continue;
        if (!new RegExp(`\\.${c.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}(?![\\w-])`).test(css)) {
          missing.push(`${rel}:.${c}`);
        }
      }
    }
  }
  assert.deepEqual(missing, [], "HTML references CSS classes missing from their stylesheets");

  // Ensure site-nav.js toggles match style.css state classes and app.js reads data.community.
  const navJs = readFileSync(join(site, "site-nav.js"), "utf8");
  assert.match(navJs, /"is-open"/, "site-nav.js must toggle .is-open matching style.css");
  assert.match(navJs, /"reduce-motion"/, "site-nav.js must toggle .reduce-motion matching style.css");
  const appJs = readFileSync(join(site, "app.js"), "utf8");
  assert.match(appJs, /data\.community/, "app.js must hydrate from data.community");
  assert.doesNotMatch(appJs, /data\.repo\b/, "app.js must not reference nonexistent data.repo");
  // Guard against TDZ crash: the scene state must be declared before initSiteChrome().
  const declIdx = Math.max(appJs.indexOf("let scene"), appJs.indexOf("let still"));
  const initIdx = appJs.indexOf("\ninitSiteChrome({");
  assert.ok(declIdx > -1 && initIdx > -1 && declIdx < initIdx, "scene state must be declared before initSiteChrome() to prevent TDZ ReferenceError");
});

test("multilingual UI strings have complete key parity across English, Tamil, and Hindi", () => {
  const enKeys = Object.keys(SITE_LANGS.en).sort();
  for (const lang of ["ta", "hi"]) {
    assert.deepEqual(Object.keys(SITE_LANGS[lang]).sort(), enKeys, `${lang} keys differ from en`);
    for (const k of enKeys) {
      assert.ok(String(SITE_LANGS[lang][k] || "").trim().length > 0, `${lang}.${k} is empty`);
    }
  }
  const index = readFileSync(join(site, "index.html"), "utf8");
  for (const match of index.matchAll(/data-i18n="([^"]+)"/g)) {
    assert.ok(match[1] in SITE_LANGS.en, `unknown data-i18n key: ${match[1]}`);
  }
});

test("every doc linked from site/subpage.js exists in the repository", () => {
  const src = readFileSync(join(site, "subpage.js"), "utf8");
  const paths = [...src.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(paths.length >= 20, "expected rich documentation catalog");
  for (const p of paths) {
    assert.ok(existsSync(join(root, p)), `docs catalog points to missing repo file: ${p}`);
  }
});

test("homepage restores saved theme before paint and degrades cleanly without WebGL2 or JS", () => {
  const index = readFileSync(join(site, "index.html"), "utf8");
  const appJs = readFileSync(join(site, "app.js"), "utf8");
  const homeCss = readFileSync(join(site, "home.css"), "utf8");
  const sceneJs = readFileSync(join(site, "scene.js"), "utf8");

  // Blocking theme boot script must run before stylesheets to avoid a light flash.
  const boot = index.indexOf('localStorage.getItem("qz-theme")');
  const firstCss = index.indexOf('<link rel="stylesheet"');
  assert.ok(boot > -1 && firstCss > -1 && boot < firstCss, "saved theme must be applied before stylesheets");

  assert.match(index, /class="hero-fallback"/);
  assert.match(index, /assets\/hero-receipt-fallback\.svg/);
  assert.match(index, /<noscript>[\s\S]*hero-fallback\{display:flex\}[\s\S]*<\/noscript>/);
  assert.match(appJs, /body\.classList\.add\("no-webgl"\)/);
  assert.match(sceneJs, /webglcontextlost[\s\S]*no-webgl/);
  assert.match(homeCss, /body\.no-webgl \.hero-fallback/);
  // The accessible description lives on the wrapper so it survives the canvas/fallback switch.
  assert.match(index, /class="hero-visual" role="img" aria-label="/);
});

test("hero header overlap is measured, font API is optional, and reduced motion keeps the final beat", () => {
  const appJs = readFileSync(join(site, "app.js"), "utf8");
  const homeCss = readFileSync(join(site, "home.css"), "utf8");
  const styleCss = readFileSync(join(site, "style.css"), "utf8");

  assert.doesNotMatch(homeCss, /margin-top:\s*-68px/);
  assert.match(homeCss, /margin-top:\s*calc\(-1 \* var\(--nav-h/);
  assert.match(styleCss, /--nav-h:\s*68px/);
  assert.match(appJs, /ResizeObserver\(syncNavHeight\)/);
  assert.match(appJs, /document\.fonts\?\.load\(/);
  assert.match(appJs, /still \? "3"/);
});

test("active entry points use the current repository URL", () => {
  for (const rel of ["README.md", "CONTRIBUTING.md", ".github/ISSUE_TEMPLATE/config.yml", "package.json"]) {
    const text = readFileSync(join(root, rel), "utf8");
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
      let url;
      try {
        url = new URL(match[0]);
      } catch {
        continue;
      }
      const stale =
        url.hostname === "github.com" &&
        (url.pathname === "/Quasynvo/Quasnooze" || url.pathname.startsWith("/Quasynvo/Quasnooze/"));
      assert.ok(!stale, `${rel}: stale org URL ${match[0]}`);
    }
  }
});

test("GitHub Pages workflow verifies both preview and site-data freshness", () => {
  const wf = readFileSync(join(root, ".github", "workflows", "pages.yml"), "utf8");
  assert.match(wf, /scripts\/build-demo-site\.js --check/);
  assert.match(wf, /scripts\/build-site-data\.js --check/);
});
