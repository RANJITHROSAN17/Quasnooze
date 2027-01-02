/**
 * challenge.js — browser controller for the Quasnooze AI Trust Challenge.
 *
 * Renders state produced by ./challenge-core.js. Verdicts always come from
 * the real engine (runChallengeCase -> verifyWithAdapter); this file owns
 * only DOM, focus, clipboard/share fallbacks, and the canvas result card.
 * No network calls, no storage: seed + mode live in the URL so any
 * challenge is reproducible from a link.
 */
import { initSiteChrome } from "../site-nav.js";
import {
  VERDICT_CHOICES,
  buildDeck,
  caseById,
  explainOutcome,
  formatChallengeParams,
  instructionForAction,
  parseChallengeParams,
  randomSeed,
  runChallengeCase,
  scoreAnswers,
} from "./challenge-core.js";

initSiteChrome();

const $ = (id) => document.getElementById(id);
const els = {
  intro: $("introPanel"),
  play: $("playPanel"),
  results: $("resultPanel"),
  seedLabel: $("seedLabel"),
  cardHeading: $("cardHeading"),
  scoreChip: $("scoreChip"),
  progressBar: $("progressBar"),
  instruction: $("instructionText"),
  claim: $("claimText"),
  evidence: $("evidenceText"),
  answers: [...document.querySelectorAll(".challenge-answer")],
  feedback: $("feedback"),
  feedbackBadge: $("feedbackBadge"),
  feedbackHeadline: $("feedbackHeadline"),
  feedbackYou: $("feedbackYou"),
  feedbackDetail: $("feedbackDetail"),
  techPre: $("techPre"),
  nextBtn: $("nextBtn"),
  shareScenarioBtn: $("shareScenarioBtn"),
  live: $("liveAnnounce"),
  resultTitle: $("resultTitle"),
  resultSummary: $("resultSummary"),
  resultBreakdown: $("resultBreakdown"),
  resultCard: $("resultCard"),
  downloadCardBtn: $("downloadCardBtn"),
};

const state = {
  deck: [],
  index: 0,
  answers: [],
  answered: false,
  busy: false,
  seed: null,
  mode: "quick",
  introSeed: null,
  singleEntry: null,
};

function labelOf(value) {
  const choice = VERDICT_CHOICES.find((c) => c.value === value);
  return choice ? choice.label : value;
}

function announce(message) {
  els.live.textContent = "";
  setTimeout(() => {
    els.live.textContent = message;
  }, 30);
}

function showPanel(panel) {
  els.intro.hidden = panel !== els.intro;
  els.play.hidden = panel !== els.play;
  els.results.hidden = panel !== els.results;
}

function setChallengeUrl() {
  if (state.singleEntry) return; // single-scenario links keep their #case= URL
  const url = `${location.pathname}${formatChallengeParams({ seed: state.seed, mode: state.mode })}`;
  history.replaceState(null, "", url);
}

function currentScoreText() {
  const correct = state.answers.filter((a) => a.picked === a.expected).length;
  return `Score ${correct}/${state.answers.length}`;
}

function startChallenge(mode, seed, singleEntry = null) {
  state.mode = mode;
  state.seed = seed;
  state.singleEntry = singleEntry;
  state.deck = singleEntry
    ? buildDeck({ seed: "single", mode: "quick", cases: [singleEntry] })
    : buildDeck({ seed, mode });
  state.index = 0;
  state.answers = [];
  state.answered = false;
  setChallengeUrl();
  showPanel(els.play);
  renderCard();
}

function renderCard() {
  const card = state.deck[state.index];
  state.answered = false;
  els.cardHeading.textContent = state.singleEntry
    ? "Single scenario"
    : `Challenge ${state.index + 1} of ${state.deck.length}`;
  els.scoreChip.textContent = currentScoreText();
  els.progressBar.max = state.deck.length;
  els.progressBar.value = state.index;
  els.progressBar.textContent = `${state.index} of ${state.deck.length}`;
  els.instruction.textContent = instructionForAction(card.action);
  els.claim.textContent = card.claim;
  els.evidence.textContent = card.readBack;
  for (const btn of els.answers) {
    btn.disabled = false;
    btn.setAttribute("aria-checked", "false");
    btn.classList.remove("is-correct", "is-wrong");
  }
  els.feedback.hidden = true;
  els.cardHeading.focus();
}

async function answer(picked) {
  if (state.answered || state.busy) return;
  const card = state.deck[state.index];
  const entry = caseById(card.caseId);
  if (!entry) return;
  state.busy = true;
  const result = await runChallengeCase(entry);
  state.busy = false;
  const expected = result.status;
  const explained = explainOutcome(result);
  const correct = picked === expected;
  state.answered = true;
  state.answers.push({ expected, picked });

  for (const btn of els.answers) {
    btn.disabled = true;
    if (btn.dataset.verdict === expected) btn.classList.add("is-correct");
    else if (btn.dataset.verdict === picked) btn.classList.add("is-wrong");
    btn.setAttribute("aria-checked", String(btn.dataset.verdict === picked));
  }

  els.feedbackBadge.textContent = labelOf(expected);
  els.feedbackBadge.className = `verdict-badge is-${expected}`;
  els.feedbackHeadline.textContent = explained.headline;
  els.feedbackYou.textContent = correct
    ? `You picked ${labelOf(picked)} — correct. (${entry.id} · ${entry.title})`
    : `You picked ${labelOf(picked)} — the engine says ${labelOf(expected)}. (${entry.id} · ${entry.title})`;
  els.feedbackDetail.textContent = explained.detail;
  els.techPre.textContent = [
    `scenario: ${entry.id} — ${entry.title}`,
    `action: ${result.action}`,
    `executionStatus: ${explained.executionStatus}`,
    `flags: ${explained.flags.length ? explained.flags.join(", ") : "(none)"}`,
    `evidence: ${JSON.stringify(result.evidence)}`,
    `engine time: ${result.ms} ms`,
  ].join("\n");
  els.nextBtn.textContent = state.index + 1 >= state.deck.length ? "See my result →" : "Next challenge →";
  els.feedback.hidden = false;
  els.scoreChip.textContent = currentScoreText();
  announce(`${explained.headline} ${els.feedbackYou.textContent}`);
  els.nextBtn.focus();
}

function resultSummaryLine(score) {
  if (score.total === 1) {
    return "One scenario judged. Take the full challenge to see how your instincts hold up when the evidence gets ambiguous.";
  }
  if (score.correct === score.total) {
    return "Flawless. You read evidence like a verifier — most people miss at least one claim that sounds done.";
  }
  const ratio = score.correct / score.total;
  if (ratio >= 0.7) {
    return "Sharp instincts. The unverified cases are where even careful reviewers get tripped up — no read-back means no proof, however confident the claim sounds.";
  }
  return "Tricky — that is the point. Claims sound most convincing exactly when the independent read-back disagrees. Run the verification playground to watch the engine catch each of these live.";
}

function resultText(score) {
  const url = state.singleEntry
    ? scenarioUrl({ caseId: state.singleEntry.id })
    : `${location.origin}${location.pathname}${formatChallengeParams({ seed: state.seed, mode: state.mode })}`;
  return `I scored ${score.correct}/${score.total} on the Quasnooze AI Trust Challenge — can you spot when an AI agent falsely reports success? ${url}`;
}

function drawResultCard(score) {
  const canvas = els.resultCard;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#08090b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#4dffb5";
  ctx.fillRect(0, 0, canvas.width, 10);
  ctx.fillStyle = "#f3f5f7";
  ctx.font = "800 46px system-ui, -apple-system, sans-serif";
  ctx.fillText("QUASNOOZE AI TRUST CHALLENGE", 72, 118);
  ctx.fillStyle = "#4dffb5";
  ctx.font = "800 172px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${score.correct}/${score.total}`, 72, 330);
  ctx.fillStyle = "#cfd5dd";
  ctx.font = "500 42px system-ui, -apple-system, sans-serif";
  ctx.fillText("Can you spot an AI falsely reporting success?", 72, 420);
  ctx.font = "500 36px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = "#8b94a3";
  ctx.fillText(`Verified · Contradicted · Unverified — judged by the real engine`, 72, 480);
  ctx.fillStyle = "#f3f5f7";
  ctx.font = "700 38px system-ui, -apple-system, sans-serif";
  ctx.fillText("ranjithrosan17.github.io/Quasnooze/challenge/", 72, 566);
  canvas.toBlob((blob) => {
    if (!blob) return;
    if (els.downloadCardBtn.href.startsWith("blob:")) URL.revokeObjectURL(els.downloadCardBtn.href);
    els.downloadCardBtn.href = URL.createObjectURL(blob);
  }, "image/png");
}

function showResults() {
  const score = scoreAnswers(state.answers);
  els.resultTitle.textContent = `You scored ${score.correct}/${score.total}`;
  els.resultSummary.textContent = resultSummaryLine(score);
  const pillClass = { verified: "pill-ok", contradicted: "pill-fail", unverified: "pill-warn" };
  els.resultBreakdown.replaceChildren(
    ...VERDICT_CHOICES.filter((c) => score.byVerdict[c.value].total > 0).map((choice) => {
      const bucket = score.byVerdict[choice.value];
      const chip = document.createElement("span");
      chip.className = `pill ${pillClass[choice.value] || "pill-cyan"}`;
      chip.textContent = `${choice.mark} ${choice.label}: ${bucket.correct}/${bucket.total}`;
      return chip;
    }),
  );
  drawResultCard(score);
  showPanel(els.results);
  els.resultTitle.focus();
  announce(`Challenge complete. You scored ${score.correct} of ${score.total}.`);
}

async function copyText(text, btn) {
  const original = btn ? btn.textContent : null;
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    try {
      area.select();
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
  }
  if (btn) {
    btn.textContent = ok ? "Copied ✓" : "Copy failed — select manually";
    setTimeout(() => {
      btn.textContent = original;
    }, 1800);
  }
  announce(ok ? "Copied to clipboard." : "Copy failed. The text is shown on the page.");
  return ok;
}

function currentCard() {
  return state.deck[state.index] || null;
}

function scenarioUrl(card) {
  return `${location.origin}${location.pathname}#case=${card.caseId}`;
}

function challengeUrl() {
  return `${location.origin}${location.pathname}${formatChallengeParams({ seed: state.seed, mode: state.mode })}`;
}

/* ───────────────────────────── wiring ──────────────────────────────────── */

for (const btn of els.answers) {
  btn.addEventListener("click", () => answer(btn.dataset.verdict));
}

document.addEventListener("keydown", (event) => {
  if (els.play.hidden || state.answered || state.busy) return;
  const choice = VERDICT_CHOICES[Number(event.key) - 1];
  if (choice && els.answers.some((btn) => btn.dataset.verdict === choice.value)) {
    answer(choice.value);
  }
});

els.nextBtn.addEventListener("click", () => {
  if (state.index + 1 >= state.deck.length) {
    showResults();
  } else {
    state.index += 1;
    renderCard();
  }
});

els.shareScenarioBtn.addEventListener("click", (event) => {
  const card = currentCard();
  if (card) copyText(scenarioUrl(card), event.currentTarget);
});

$("newSeedBtn").addEventListener("click", () => {
  state.introSeed = randomSeed();
  els.seedLabel.textContent = state.introSeed;
});
$("startQuickBtn").addEventListener("click", () => startChallenge("quick", state.introSeed || randomSeed()));
$("startFullBtn").addEventListener("click", () => startChallenge("full", state.introSeed || randomSeed()));

$("replayBtn").addEventListener("click", () => {
  if (state.singleEntry) {
    startChallenge("quick", state.seed, state.singleEntry);
  } else {
    startChallenge(state.mode, state.seed);
  }
});
$("newChallengeBtn").addEventListener("click", () => startChallenge("quick", randomSeed()));

$("copyResultBtn").addEventListener("click", (event) => {
  copyText(resultText(scoreAnswers(state.answers)), event.currentTarget);
});
$("copyLinkBtn").addEventListener("click", (event) => {
  copyText(state.singleEntry ? scenarioUrl(currentCard() || { caseId: state.singleEntry.id }) : challengeUrl(), event.currentTarget);
});
$("shareResultBtn").addEventListener("click", async (event) => {
  const score = scoreAnswers(state.answers);
  const shareData = {
    title: "Quasnooze AI Trust Challenge",
    text: resultText(score),
    url: state.singleEntry ? scenarioUrl({ caseId: state.singleEntry.id }) : challengeUrl(),
  };
  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  copyText(`${shareData.text} ${shareData.url}`, event.currentTarget);
});

/* ─────────────────────────────── boot ──────────────────────────────────── */

function bootFromUrl() {
  const boot = parseChallengeParams(location.search, location.hash);
  if (boot.caseId && caseById(boot.caseId)) {
    startChallenge("quick", null, caseById(boot.caseId));
  } else if (boot.seed) {
    startChallenge(boot.mode, boot.seed);
  } else {
    state.introSeed = randomSeed();
    els.seedLabel.textContent = state.introSeed;
    showPanel(els.intro);
  }
}

bootFromUrl();
// Pasting/editing a scenario link (#case=…) in an already-open tab must
// reboot into that scenario — a hash-only change is same-document
// navigation and would otherwise leave the previous challenge running.
window.addEventListener("hashchange", bootFromUrl);
