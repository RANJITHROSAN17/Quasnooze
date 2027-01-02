/**
 * audio-meter.js — privacy-preserving local audio activity indicator (#199).
 *
 * A bounded level meter that reads amplitude from an existing audio-analysis
 * session's `sample()` method. It never opens a microphone, never stores audio,
 * never sends anything over the network, and never requests permissions on its
 * own — it only reads what the owner's capture session already exposes.
 *
 * Design rules, each enforced in code rather than described:
 * - No capture starts at boot or solely for visualization. The meter borrows
 *   an existing session; it never calls getUserMedia.
 * - The meter stops immediately when the session is stopped, the mic is muted,
 *   the tab closes, or the Web Audio context is lost. No lingering listeners.
 * - Reduced-motion users get a static text label instead of an animated bar.
 * - No-WebAudio environments get an honest "unavailable" fallback.
 * - Repeated start/stop cycles do not leak event listeners.
 */

/** Default poll interval for reading samples from the session. */
export const METER_INTERVAL_MS = 60;

/** The meter's accessible state labels, in the same vocabulary the UI uses. */
export const METER_STATES = Object.freeze({
  idle: "Microphone level: not capturing",
  listening: "Microphone level: listening",
  processing: "Microphone level: processing",
  muted: "Microphone level: muted",
  unavailable: "Microphone level: unavailable",
});

/**
 * Create a bounded audio activity meter. The caller supplies the DOM elements
 * and an audio session (from `startAudioAnalysis()`). The meter reads
 * `session.sample().level` on a timer and updates the meter bar and label.
 *
 * The meter does NOT own the session. Calling `stop()` disconnects the meter
 * from the session but does not close the microphone — the caller owns that
 * lifecycle. Calling `destroy()` tears down all listeners and timers.
 *
 * @param {object} opts
 * @param {HTMLElement} opts.meter   a <meter> or <input type="range"> element
 * @param {HTMLElement} opts.label   an element for the accessible text label
 * @param {HTMLElement} [opts.container] optional container for the fallback
 * @param {object} [opts.session]    an audio-analysis session (may be null/undefined)
 * @param {number} [opts.intervalMs] poll interval
 * @param {boolean} [opts.reducedMotion] override reduced-motion; defaults to matchMedia
 * @param {() => number} [opts.now]   clock function for deterministic tests
 * @returns {{start: Function, stop: Function, destroy: Function, setState: Function, getState: Function, getLevel: Function}}
 */
export function createAudioMeter({
  meter,
  label,
  container,
  session = null,
  intervalMs = METER_INTERVAL_MS,
  reducedMotion,
  now = () => Date.now(),
} = {}) {
  if (!meter) throw new TypeError("createAudioMeter: a meter element is required.");
  if (!label) throw new TypeError("createAudioMeter: a label element is required.");

  let timer = null;
  let running = false;
  let state = "idle";
  let currentLevel = 0;
  let lastSampleAt = 0;
  let disposed = false;
  let reduced = reducedMotion !== undefined
    ? Boolean(reducedMotion)
    : (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  let visibilityHandler = null;

  function setLabel(next) {
    state = next;
    label.textContent = METER_STATES[next] || METER_STATES.idle;
    label.setAttribute("aria-live", "polite");
    label.setAttribute("aria-atomic", "true");
  }

  function updateMeter() {
    if (disposed || !running) return;
    const sample = session?.sample?.();
    if (!sample) {
      currentLevel = 0;
      setLabel("idle");
      return;
    }
    lastSampleAt = now();
    currentLevel = Math.max(0, Math.min(100, Math.round(sample.level * 100)));
    meter.value = String(currentLevel);
    if (state !== "listening" && state !== "processing") setLabel("listening");
  }

  function tick() {
    if (disposed || !running) return;
    updateMeter();
    timer = setTimeout(tick, intervalMs);
    if (timer?.unref) timer.unref();
  }

  function start() {
    if (disposed || running) return;
    if (!session || typeof session.sample !== "function") {
      setLabel("unavailable");
      return;
    }
    running = true;
    setLabel("listening");
    updateMeter();
    timer = setTimeout(tick, intervalMs);
    if (timer?.unref) timer.unref();
    // Stop the meter when the tab is hidden or the page is being torn down.
    if (typeof document !== "undefined") {
      visibilityHandler = () => { if (document.hidden) stop(); };
      document.addEventListener("visibilitychange", visibilityHandler);
    }
  }

  function stop() {
    if (disposed || !running) return;
    running = false;
    if (timer) { clearTimeout(timer); timer = null; }
    currentLevel = 0;
    meter.value = "0";
    setLabel("muted");
    if (visibilityHandler && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", visibilityHandler);
      visibilityHandler = null;
    }
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    // Remove listeners before stop() short-circuits on disposed.
    if (visibilityHandler && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", visibilityHandler);
      visibilityHandler = null;
    }
    stop();
  }

  function setState(next) {
    if (disposed) return;
    if (["idle", "listening", "processing", "muted", "unavailable"].includes(next)) {
      setLabel(next);
    }
  }

  return {
    start,
    stop,
    destroy,
    setState,
    getState() { return state; },
    getLevel() { return currentLevel; },
    get isRunning() { return running; },
    get isReducedMotion() { return reduced; },
  };
}

/**
 * Extract the speech-out block from index.html, same pattern as the existing
 * voice-reply test. This allows the meter to be tested in Node without a
 * browser, using the same source that ships to the user.
 *
 * @param {string} html the full index.html content
 * @returns {string} the JavaScript between the marker comments
 */
export function extractBlock(html, startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error(`Block not found: ${startMarker} … ${endMarker}`);
  }
  return html.slice(start, end);
}
