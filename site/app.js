import { initSiteChrome } from "./site-nav.js";
import { PLAYGROUND_SCENARIOS } from "./playground-scenarios.js";
import { computeHardwareRecommendation } from "./hardware-advisor.js";
import { SITE_LANGS } from "./i18n-strings.js";
import { drawReceipt, drawStamp, wrap } from "./receipt.js";
import { createScene } from "./scene.js";

const REPO = "https://github.com/RANJITHROSAN17/Quasnooze";
const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];

function el(tag, attrs = {}, text = "") {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text) node.textContent = text;
  return node;
}

function press(buttons, active) {
  for (const b of buttons) b.setAttribute("aria-pressed", String(b === active));
}

const fontReady = Promise.race([
  document.fonts?.load('700 100px "Instrument Sans"').catch(() => {}) ?? Promise.resolve(),
  new Promise((done) => setTimeout(done, 1500)),
]);

// Hero
const hero = $("workspace");
const header = $("siteHeader");
let scene = null;
let still = false;

function onScroll() {
  const rect = hero.getBoundingClientRect();
  const travel = Math.max(1, hero.offsetHeight - window.innerHeight);
  const p = Math.min(1, Math.max(0, -rect.top / travel));
  // Reduced motion renders the final stamped frame, so show the matching final copy beat.
  hero.dataset.step = still ? "3" : p < 0.08 ? "0" : p < 0.3 ? "1" : p < 0.58 ? "2" : "3";
  header.classList.toggle("on-desk", rect.bottom > 60);
  scene?.setProgress(p);
}

// Keep the hero's negative header overlap exact even if the nav wraps.
const syncNavHeight = () => {
  const h = Math.round(header.getBoundingClientRect().height);
  if (h > 0) document.documentElement.style.setProperty("--nav-h", `${h}px`);
};
syncNavHeight();
new ResizeObserver(syncNavHeight).observe(header);

initSiteChrome({
  onMotionChange: (reduced) => {
    still = reduced;
    scene?.setStill(reduced);
    onScroll();
  },
});
window.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("resize", onScroll);
hero.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") scene?.setPointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
});

void fontReady.then(() => {
  try {
    scene = createScene($("heroCanvas"));
  } catch (error) {
    console.warn("3D scene unavailable:", error);
  }
  if (!scene) document.body.classList.add("no-webgl");
  scene?.setStill(still);
  onScroll();
});

// Break it
const CASES = {
  "write-ok": { claim: "SAVED MEETING.TXT", rows: [["EXPECTED", "47 BYTES"], ["FOUND", "47 BYTES"], ["SHA-256", "MATCH"]] },
  "write-mismatch": { claim: "SAVED FULL NOTES", rows: [["EXPECTED", "47 BYTES"], ["FOUND", "17 BYTES"], ["SHA-256", "NO MATCH"]] },
  "write-missing": { claim: "SAVED MEETING.TXT", rows: [["EXPECTED", "1 FILE"], ["FOUND", "NO FILE"]] },
  "reminder-missing": { claim: "REMINDER SET", rows: [["EXPECTED", "1 REMINDER"], ["FOUND", "0"]] },
  "reminder-dup": { claim: "ADDED 1 REMINDER", rows: [["EXPECTED", "1 REMINDER"], ["FOUND", "2"]] },
  "perm-denied": { claim: "NOT RUN", rows: [["FOLDER", "NOT ALLOWED"], ["FILES CHANGED", "0"]] },
  "incomplete-evidence": { claim: "SAVED MEETING.TXT", rows: [["READ BACK", "TIMED OUT"], ["FOUND", "UNKNOWN"]] },
  interrupted: { claim: "STOPPED BY YOU", rows: [["FINISHED", "NO"], ["CAN UNDO", "YES"]] },
};
const scenarioButtons = all("[data-scenario]");
let currentCase = "write-mismatch";
let runId = 0;

async function runCase(id, animate = true) {
  const scenario = PLAYGROUND_SCENARIOS.find((s) => s.id === id) || PLAYGROUND_SCENARIOS[1];
  const copy = CASES[scenario.id];
  currentCase = scenario.id;
  press(scenarioButtons, scenarioButtons.find((b) => b.dataset.scenario === scenario.id));
  const run = ++runId;
  const [result] = await Promise.all([scenario.run(), fontReady]);
  if (run !== runId) return;

  drawReceipt(
    $("slipCanvas"),
    [
      { t: "YOU ASKED" },
      ...wrap(scenario.request).map((t) => ({ t })),
      { rule: true },
      { t: "THE TOOL SAYS" },
      { t: copy.claim },
      { rule: true },
      { t: "QUASNOOZE LOOKED" },
      ...copy.rows.map(([l, r]) => ({ l, r })),
      { rule: true },
      { gap: 4.6 },
    ],
    { top: 110, bottom: 30 }
  );
  drawStamp($("slipStamp"), result.status.toUpperCase());
  $("slipText").textContent = `${scenario.request} The tool says: ${copy.claim.toLowerCase()}. ${copy.rows.map((r) => r.join(": ").toLowerCase()).join(", ")}. Verdict: ${result.status.toLowerCase()}.`;
  const slip = $("slip");
  slip.classList.remove("is-printing");
  if (animate) {
    void slip.offsetWidth;
    slip.classList.add("is-printing");
  }
}

for (const b of scenarioButtons) b.addEventListener("click", () => void runCase(b.dataset.scenario));
const asked = new URLSearchParams(window.location.search).get("case");
void runCase(asked && asked in CASES ? asked : currentCase, false);
const slipWatch = new IntersectionObserver(
  ([entry]) => {
    if (!entry.isIntersecting) return;
    slipWatch.disconnect();
    void runCase(currentCase);
  },
  { threshold: 0.3 }
);
slipWatch.observe($("slip"));

$("shareCaseBtn").addEventListener("click", async (e) => {
  const url = `${window.location.origin}${window.location.pathname}?case=${currentCase}#verify-playground`;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Link copied");
    $("shareCaseStatus").textContent = "Link copied";
  } catch {
    e.target.textContent = url;
  }
});

// Data lanes
const LANES = {
  voice: { on: "On. Still runs on your computer." },
  cloud: { on: "Your prompts go to the model you choose.", leaves: "prompts" },
  search: { on: "Your searches go to a search engine.", leaves: "searches" },
  messaging: { on: "Replies go through the apps you connect.", leaves: "replies" },
};
for (const sw of all("[data-privacy-toggle]")) {
  const lane = sw.closest("[data-lane]");
  const note = lane.querySelector("[data-lane-note]");
  const off = note.textContent;
  sw.addEventListener("click", () => {
    const on = sw.getAttribute("aria-checked") !== "true";
    const spec = LANES[sw.dataset.privacyToggle];
    sw.setAttribute("aria-checked", String(on));
    note.textContent = on ? spec.on : off;
    lane.classList.toggle("is-out", on && Boolean(spec.leaves));
    const out = all('[data-privacy-toggle][aria-checked="true"]').map((s) => LANES[s.dataset.privacyToggle].leaves).filter(Boolean);
    $("privacySummary").textContent = out.length
      ? `Only your ${out.join(", ").replace(/, ([^,]*)$/, " and $1")} leave, because you turned that on.`
      : "Nothing leaves your computer.";
  });
}

// Install
const CLONE = `git clone ${REPO}.git\ncd Quasnooze\n`;
const INSTALL = {
  npm: { cmd: "npm i -g quasnooze\nquasnooze verify\nquasnooze demo", note: "Needs Node.js 22 or newer." },
  windows: { cmd: `${CLONE}npm run setup\nnpm run desktop`, note: "Adds the tray app and voice. The microphone starts muted." },
  macos: { cmd: `${CLONE}npm run setup\nnpm start`, note: "Opens in your browser. Setup connects a local model through Ollama." },
  linux: { cmd: `${CLONE}npm run setup\nnpm start`, note: "Opens in your browser. Works offline once the model is downloaded." },
};
const osButtons = all("[data-install-os]");
function showInstall(button) {
  const spec = INSTALL[button.dataset.installOs];
  $("installCommands").textContent = spec.cmd;
  $("installNote").textContent = spec.note;
  press(osButtons, button);
}
for (const b of osButtons) b.addEventListener("click", () => showInstall(b));
showInstall(osButtons[0]);

function updateFit() {
  const ramGb = Number($("advRam").value);
  const freeDiskGb = Number($("advDisk").value);
  const rec = computeHardwareRecommendation({ ramGb, freeDiskGb });
  $("advRamVal").textContent = `${ramGb} GB`;
  $("advDiskVal").textContent = `${freeDiskGb} GB`;
  $("hwModel").textContent = rec.model;
  $("hwWarning").textContent = rec.diskWarning
    ? `About ${rec.approxDownloadGb} GB to download. Free up some disk space first.`
    : `About ${rec.approxDownloadGb} GB to download. Fits fine.`;
  $("hwPullCmd").textContent = `ollama pull ${rec.model}`;
}
$("advRam").addEventListener("input", updateFit);
$("advDisk").addEventListener("input", updateFit);
updateFit();

// Numbers from the repo
function setScore(name, text, percent) {
  const row = document.querySelector(`[data-score="${name}"]`);
  row.querySelector("b").textContent = text;
  if (percent !== undefined) row.querySelector("i").style.setProperty("--v", `${percent}%`);
}

async function readJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function hydrateScores() {
  const data = await readJson("data/site-data.json");
  const { suite, fastPath, verification, speech } = data.benchmarks;
  setScore("faults", `${verification.detectedFaults}/${verification.injectedFaults}`, (verification.detectedFaults / verification.injectedFaults) * 100);
  setScore("wrong", `${fastPath.wrong_routes}/${fastPath.negatives}`, (fastPath.wrong_routes / fastPath.negatives) * 100);
  setScore("speed", `${fastPath.medianLatencyMs} ms`);
  setScore("names", `${Math.round(speech.numbers_names * 100)}%`, speech.numbers_names * 100);
  setScore("noisy", `${Math.round(speech.noisy * 100)}%`, speech.noisy * 100);
  $("suiteSummary").textContent = `${suite.pass} of ${suite.tests} tests pass, ${suite.skipped} skipped.`;
  return data.community.contributors.map((c) => c.login);
}

function showPeople(logins) {
  const host = $("peopleNames");
  host.replaceChildren();
  logins.forEach((login, i) => {
    if (i) host.append(", ");
    host.append(el("a", { href: `https://github.com/${encodeURIComponent(login)}` }, login));
  });
  $("peopleCount").textContent = String(logins.length);
}

async function hydrate() {
  const fallback = await hydrateScores().catch(() => []);
  const people = await readJson("data/contributors.json")
    .then((d) => d.authors.filter((a) => !a.isBot).map((a) => a.login))
    .catch(() => fallback);
  if (people.length) showPeople(people);
}
void hydrate();

// Search
const goTo = (target) => () => {
  window.location.href = target;
};
const PLACES = [
  ["Break it", "#verify-playground"],
  ["What it does", "#showcase"],
  ["Privacy", "#privacy"],
  ["Results", "#benchmarks"],
  ["Install", "#setup"],
  ["Which AI model fits my computer", "#hardware"],
  ["AI Trust Challenge", "challenge/"],
  ["Docs", "docs/"],
  ["Browser preview", "demo/"],
  ["24-case checker lab", "demo/verify.html"],
  ["Compare", "compare/"],
  ["Use cases", "use-cases/"],
  ["Developers", "developers/"],
  ["Security", "trust/"],
  ["Roadmap", "roadmap/"],
  ["Releases", "releases/"],
  ["GitHub", REPO],
].map(([label, target]) => ({ label, run: goTo(target) }));
PLACES.push(
  { label: "Switch light or dark", run: () => $("themeToggle").click() },
  { label: "Turn motion on or off", run: () => $("motion").click() }
);

const cmdk = $("cmdkBackdrop");
const cmdkInput = $("cmdkInput");
const cmdkList = $("cmdkList");
let matches = PLACES;
let picked = 0;

function renderCmdk() {
  cmdkList.replaceChildren(
    ...matches.map((item, i) => {
      const button = el("button", { type: "button", role: "option", class: `cmdk-item${i === picked ? " is-selected" : ""}`, "aria-selected": i === picked }, item.label);
      button.addEventListener("click", () => choose(item));
      return button;
    })
  );
  cmdkList.children[picked]?.scrollIntoView({ block: "nearest" });
}

function toggleCmdk(open) {
  cmdk.classList.toggle("is-open", open);
  if (!open) {
    $("openCmdk").focus({ preventScroll: true });
    return;
  }
  cmdkInput.value = "";
  matches = PLACES;
  picked = 0;
  renderCmdk();
  cmdkInput.focus();
}

function choose(item) {
  toggleCmdk(false);
  item?.run();
}

$("openCmdk").addEventListener("click", () => toggleCmdk(true));
$("closeCmdk").addEventListener("click", () => toggleCmdk(false));
cmdk.addEventListener("click", (e) => {
  if (e.target === cmdk) toggleCmdk(false);
});
cmdkInput.addEventListener("input", () => {
  const q = cmdkInput.value.trim().toLowerCase();
  matches = PLACES.filter((item) => item.label.toLowerCase().includes(q));
  picked = 0;
  renderCmdk();
});
document.addEventListener("keydown", (e) => {
  const open = cmdk.classList.contains("is-open");
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    toggleCmdk(!open);
  } else if (open && e.key === "Escape") {
    toggleCmdk(false);
  } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    e.preventDefault();
    const n = Math.max(1, matches.length);
    picked = (picked + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    renderCmdk();
  } else if (open && e.key === "Enter" && e.target === cmdkInput) {
    e.preventDefault();
    choose(matches[picked]);
  }
});

function showToast(message) {
  const toast = $("crToast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("is-visible"), 2200);
}

// Language
function applyLanguage(lang) {
  const dict = SITE_LANGS[lang] || SITE_LANGS.en;
  document.documentElement.lang = lang;
  for (const node of all("[data-i18n]")) node.textContent = dict[node.dataset.i18n] ?? node.textContent;
  const buttons = all("[data-lang]");
  press(buttons, buttons.find((b) => b.dataset.lang === lang));
  $("langNote").textContent = lang === "en" ? "" : dict.langNote;
  try {
    localStorage.setItem("qz-lang", lang);
  } catch {
    // storage can be blocked
  }
}
for (const b of all("[data-lang]")) b.addEventListener("click", () => applyLanguage(b.dataset.lang));
try {
  const saved = localStorage.getItem("qz-lang");
  if (saved && saved !== "en" && saved in SITE_LANGS) applyLanguage(saved);
} catch {
  // storage can be blocked
}
