/**
 * Issue #199: "privacy-preserving local audio activity indicator".
 *
 * These tests exercise the audio-meter module shipped in public/audio-meter.js.
 * A fake audio session provides deterministic amplitude samples; the meter
 * drives the level bar and accessible label, and stops immediately on
 * mute/cancel. No real microphone, no network, no audio storage.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAudioMeter, METER_STATES } from "../public/audio-meter.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A minimal fake DOM element that records attribute and text mutations. */
function fakeEl(initial = {}) {
  return {
    _attrs: { ...initial },
    _text: initial.textContent || "",
    _value: initial.value ?? "0",
    hidden: initial.hidden ?? false,
    get textContent() { return this._text; },
    set textContent(v) { this._text = v; },
    get value() { return this._value; },
    set value(v) { this._value = v; },
    setAttribute(k, v) { this._attrs[k] = v; },
    removeAttribute(k) { delete this._attrs[k]; },
    classList: {
      _classes: new Set(),
      toggle(c, on) { on ? this._classes.add(c) : this._classes.delete(c); return this._classes.has(c); },
      add(c) { this._classes.add(c); },
      remove(c) { this._classes.delete(c); },
      contains(c) { return this._classes.has(c); },
    },
  };
}

/** A fake audio session with deterministic sample control. */
function fakeSession(levels = []) {
  let idx = 0;
  return {
    sample() {
      if (!levels.length) return null;
      const level = levels[Math.min(idx, levels.length - 1)];
      idx++;
      return { level, timestamp: Date.now(), bands: [], pitch: 0 };
    },
    stop() {},
    get stream() { return {}; },
    get recordStream() { return {}; },
    conditioning: { mode: "raw", constraints: {} },
  };
}

test("meter starts at idle and shows unavailable when no session", () => {
  const meter = fakeEl({ value: "0" });
  const label = fakeEl();
  const m = createAudioMeter({ meter, label, session: null, reducedMotion: true });
  assert.equal(m.getState(), "idle");
  m.start();
  assert.equal(m.getState(), "unavailable");
  assert.equal(label.textContent, METER_STATES.unavailable);
  m.destroy();
});

test("fake audio input drives level and accessible state while active", () => {
  const meter = fakeEl({ value: "0" });
  const label = fakeEl();
  const session = fakeSession([0.3, 0.5, 0.7, 0.9, 0.4, 0.2, 0.0]);
  const m = createAudioMeter({ meter, label, session, reducedMotion: true, intervalMs: 1, now: () => Date.now() });
  m.start();
  // First sample should set state to listening and update the meter value.
  assert.equal(m.getState(), "listening");
  assert.equal(label.textContent, METER_STATES.listening);
  assert.ok(m.getLevel() > 0, "level should be > 0 when audio is present");
  assert.ok(Number(meter.value) > 0, "meter bar should reflect the level");
  m.destroy();
});

test("meter ceases immediately on stop", () => {
  const meter = fakeEl({ value: "50" });
  const label = fakeEl();
  const session = fakeSession([0.8, 0.9, 0.7]);
  const m = createAudioMeter({ meter, label, session, reducedMotion: true, intervalMs: 1 });
  m.start();
  assert.equal(m.isRunning, true);
  assert.ok(m.getLevel() > 0);
  m.stop();
  assert.equal(m.isRunning, false);
  assert.equal(m.getState(), "muted");
  assert.equal(label.textContent, METER_STATES.muted);
  assert.equal(meter.value, "0");
  assert.equal(m.getLevel(), 0);
  m.destroy();
});

test("meter stops on destroy and does not leak listeners", () => {
  const meter = fakeEl();
  const label = fakeEl();
  const session = fakeSession([0.5]);
  let visibilityListeners = 0;
  // Track visibilitychange listeners by intercepting addEventListener
  const listeners = new Map();
  globalThis.document = {
    addEventListener(type, fn) {
      if (type === "visibilitychange") {
        visibilityListeners++;
        listeners.set(fn, true);
      }
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") {
        visibilityListeners = Math.max(0, visibilityListeners - 1);
        listeners.delete(fn);
      }
    },
    hidden: false,
  };
  const m1 = createAudioMeter({ meter, label, session, reducedMotion: true, intervalMs: 1000 });
  m1.start();
  assert.equal(visibilityListeners, 1);
  m1.destroy();
  assert.equal(visibilityListeners, 0);
  // Repeated toggle should not leak
  const m2 = createAudioMeter({ meter, label, session, reducedMotion: true, intervalMs: 1000 });
  m2.start();
  m2.stop();
  m2.destroy();
  assert.equal(visibilityListeners, 0);
  globalThis.document = undefined;
});

test("reduced-motion path shows static text but no animated bar", () => {
  const meter = fakeEl();
  const label = fakeEl();
  const session = fakeSession([0.5, 0.8]);
  const m = createAudioMeter({ meter, label, session, reducedMotion: true, intervalMs: 1 });
  m.start();
  assert.equal(m.isReducedMotion, true);
  assert.equal(m.getState(), "listening");
  // In reduced motion, the level still updates (so the user knows audio is
  // being captured) but the label is static text, not an animation.
  assert.ok(Number(meter.value) > 0);
  m.destroy();
});

test("no-WebAudio path (session without sample) shows unavailable", () => {
  const meter = fakeEl();
  const label = fakeEl();
  const session = { stop() {}, get stream() { return {}; }, get recordStream() { return {}; } };
  // session has no sample() method
  const m = createAudioMeter({ meter, label, session, reducedMotion: true });
  m.start();
  assert.equal(m.getState(), "unavailable");
  assert.equal(label.textContent, METER_STATES.unavailable);
  m.destroy();
});

test("setState transitions are validated", () => {
  const meter = fakeEl();
  const label = fakeEl();
  const session = fakeSession([0.5]);
  const m = createAudioMeter({ meter, label, session, reducedMotion: true });
  m.start();
  m.setState("processing");
  assert.equal(m.getState(), "processing");
  assert.equal(label.textContent, METER_STATES.processing);
  m.setState("idle");
  assert.equal(m.getState(), "idle");
  // Invalid state is ignored
  m.setState("bogus");
  assert.equal(m.getState(), "idle");
  m.destroy();
});

test("meter does not open a microphone or request permissions", () => {
  // The meter module never calls getUserMedia or navigator.mediaDevices.
  const src = readFileSync(join(root, "public", "audio-meter.js"), "utf8");
  // Check for actual calls (not mentions in comments)
  assert.ok(!/\.getUserMedia\s*\(/.test(src), "meter must never call getUserMedia");
  assert.ok(!/navigator\.mediaDevices/.test(src), "meter must never access mediaDevices");
  assert.ok(!/fetch\s*\(/.test(src), "meter must never make network calls");
  assert.ok(!/XMLHttpRequest/.test(src), "meter must never make XHR calls");
});

test("meter does not persist audio or amplitude traces", () => {
  const src = readFileSync(join(root, "public", "audio-meter.js"), "utf8");
  // No localStorage, sessionStorage, IndexedDB, or file writes
  assert.ok(!src.includes("localStorage"), "meter must not use localStorage");
  assert.ok(!src.includes("sessionStorage"), "meter must not use sessionStorage");
  assert.ok(!src.includes("indexedDB"), "meter must not use IndexedDB");
  assert.ok(!src.includes("writeFile"), "meter must not write files");
  // No audio recording — the meter only reads sample().level
  assert.ok(!src.includes("MediaRecorder"), "meter must not record audio");
});

test("meter reads only the level from the session, not full audio", () => {
  const meter = fakeEl();
  const label = fakeEl();
  // A session that returns a sample with level but no raw audio data
  let sampleCalls = 0;
  const session = {
    sample() {
      sampleCalls++;
      return { level: 0.42, timestamp: Date.now(), bands: [], pitch: 0 };
    },
  };
  const m = createAudioMeter({ meter, label, session, reducedMotion: true, intervalMs: 1 });
  m.start();
  assert.equal(sampleCalls, 1);
  assert.equal(m.getLevel(), 42);
  assert.equal(Number(meter.value), 42);
  m.destroy();
});

test("audio-meter.js is shipped and importable from the browser", () => {
  const src = readFileSync(join(root, "public", "audio-meter.js"), "utf8");
  assert.ok(src.includes("export function createAudioMeter"), "must export createAudioMeter");
  assert.ok(src.includes("METER_STATES"), "must export METER_STATES");
  assert.ok(src.includes("METER_INTERVAL_MS"), "must export METER_INTERVAL_MS");
});
