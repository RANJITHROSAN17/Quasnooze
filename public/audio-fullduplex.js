
import { createSemanticEndpointer, ENDPOINTER_DEFAULTS } from "./audio-input.js";

export const BARGE_IN_LATENCY_BUDGET_MS = 150;
export const BARGE_IN_ONSET_FRAMES = 2;

export const FULL_DUPLEX_CONTRACT = Object.freeze({
  mode: "browser-barge-in",
  aec: "browser-native (echoCancellation constraint)",
  bargeInLatencyBudgetMs: BARGE_IN_LATENCY_BUDGET_MS,
  bargeInOnsetFrames: BARGE_IN_ONSET_FRAMES,
  notes: Object.freeze([
    "AEC is delegated to the browser's echoCancellation constraint, not reimplemented.",
    "Barge-in fires on voice onset, not on the user's first word.",
    "The companion must stop TTS on receiving the barge-in event; this module only detects.",
    "If echoCancellation is unsupported, barge-in may fire on the assistant's own voice.",
  ]),
});

export function createBargeInDetector(options = {}) {
  const cfg = {
    speechThreshold: ENDPOINTER_DEFAULTS.speechThreshold,
    silenceThreshold: ENDPOINTER_DEFAULTS.silenceThreshold,
    onsetFrames: BARGE_IN_ONSET_FRAMES,
    ...options,
  };
  let voicedFrames = 0, firstVoiceAt = 0, active = false;
  const reset = () => { voicedFrames = 0; firstVoiceAt = 0; active = false; };
  return {
    reset,
    get active() { return active; },
    arm(at = 0) { reset(); active = true; if (Number.isFinite(at) && at > 0) firstVoiceAt = at; },
    disarm() { reset(); },
    push(level, at) {
      if (!active) return null;
      const value = Number.isFinite(level) ? Math.max(0, level) : 0;
      if (value < cfg.speechThreshold) { voicedFrames = 0; return null; }
      if (voicedFrames === 0) firstVoiceAt = at;
      voicedFrames += 1;
      if (voicedFrames >= cfg.onsetFrames) {
        const event = { type: "barge-in", at, latencyMs: firstVoiceAt > 0 ? Math.max(0, at - firstVoiceAt) : 0, level: value };
        reset();
        return event;
      }
      return null;
    },
  };
}

export function createFullDuplexSession(audioSession, options = {}) {
  const detector = createBargeInDetector(options);
  let state = "idle", framesSeen = 0, bargeInCount = 0, lastLatencyMs = 0;
  return {
    arm(at = 0) { if (state !== "idle") this.disarm(); detector.arm(at); state = "speaking"; framesSeen = 0; },
    disarm() { detector.disarm(); if (state !== "idle") state = "idle"; },
    push(level, at) {
      framesSeen += 1;
      if (state !== "speaking") return null;
      const event = detector.push(level, at);
      if (event) { state = "barged"; bargeInCount += 1; lastLatencyMs = event.latencyMs; return event; }
      return null;
    },
    sample() {
      const s = audioSession.sample?.();
      return s ? this.push(s.level, s.timestamp) : null;
    },
    get state() { return state; },
    get active() { return state === "speaking"; },
    get bargeInCount() { return bargeInCount; },
    get lastLatencyMs() { return lastLatencyMs; },
    get framesSeen() { return framesSeen; },
    get withinLatencyBudget() { return bargeInCount > 0 && lastLatencyMs <= BARGE_IN_LATENCY_BUDGET_MS; },
    reset() { detector.reset(); state = "idle"; framesSeen = 0; bargeInCount = 0; lastLatencyMs = 0; },
  };
}

export function checkEchoCancellation(conditioningState) {
  const aec = conditioningState?.constraints?.echoCancellation;
  const requested = aec?.requested !== false;
  const supported = aec?.supported !== false;
  return {
    requested,
    supported,
    detail: !requested ? "echoCancellation was not requested for this mic session"
      : !supported ? "browser did not report echoCancellation support"
      : "browser echoCancellation active; AEC delegated to platform",
  };
}
