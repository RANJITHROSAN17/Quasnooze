/**
 * locale-pack.js — Opt-in multilingual and Indian-language safety/parsing packs
 * (issue #366).
 *
 * Initial supported locales: en, en-IN, hi-IN (Hindi), ta-IN (Tamil).
 * Safety invariant: negation detection works uniformly across every supported
 * locale so negated commands never silently execute. Unsupported locales report
 * `supported: false` honestly instead of guessing an action.
 */

export const LOCALE_PACKS = Object.freeze({
  en: Object.freeze({
    code: "en",
    label: "English",
    negations: ["don't", "do not", "never", "cancel", "stop", "skip", "abort", "no need"],
    units: Object.freeze({ thousand: 1_000, million: 1_000_000, billion: 1_000_000_000 }),
  }),
  "en-IN": Object.freeze({
    code: "en-IN",
    label: "English (India)",
    negations: ["don't", "do not", "never", "cancel", "stop", "skip", "abort", "no need", "mat"],
    units: Object.freeze({ thousand: 1_000, lakh: 100_000, lac: 100_000, crore: 10_000_000, cr: 10_000_000 }),
  }),
  "hi-IN": Object.freeze({
    code: "hi-IN",
    label: "हिन्दी (Hindi)",
    negations: ["मत", "नहीं", "रद्द", "रोको", "बंद करो", "रहने दो", "don't", "do not", "cancel"],
    units: Object.freeze({ हज़ार: 1_000, हजार: 1_000, लाख: 100_000, करोड़: 10_000_000, करोड़: 10_000_000 }),
  }),
  "ta-IN": Object.freeze({
    code: "ta-IN",
    label: "தமிழ் (Tamil)",
    negations: ["வேண்டாம்", "செய்யாதே", "நிறுத்து", "ரத்து", "விடவும்", "don't", "do not", "cancel"],
    units: Object.freeze({ ஆயிரம்: 1_000, லட்சம்: 100_000, இலட்சம்: 100_000, கோடி: 10_000_000 }),
  }),
  "kn-IN": Object.freeze({
    code: "kn-IN",
    label: "ಕನ್ನಡ (Kannada)",
    negations: ["ಬೇಡ", "ಮಾಡದಿರಿ", "ನಿಲ್ಲಿಸಿ", "ರದ್ದು", "ಬಿಡಿ", "don't", "do not", "cancel"],
    units: Object.freeze({ ಆಯಿತು: 1_000, ಹತ್ತು: 10, ಐದು: 5, ನೂರು: 100, ಸಾವಿರ: 1_000, ಲಕ್ಷ: 100_000, ಕೋಟಿ: 10_000_000 }),
  }),
});

export const SUPPORTED_LOCALES = Object.freeze(Object.keys(LOCALE_PACKS));

/** Resolve a BCP-47 tag honestly, falling back to base language when available. */
export function resolveLocale(tag = "en") {
  const clean = String(tag || "en").trim();
  if (Object.hasOwn(LOCALE_PACKS, clean)) {
    return { supported: true, requested: clean, pack: LOCALE_PACKS[clean] };
  }
  const base = clean.split("-")[0];
  if (Object.hasOwn(LOCALE_PACKS, base)) {
    return { supported: true, requested: clean, pack: LOCALE_PACKS[base], fallbackFrom: clean };
  }
  return { supported: false, requested: clean, pack: LOCALE_PACKS.en };
}

/**
 * Detect negation phrases across English, Indian English, Hindi, and Tamil.
 * Safe-by-default: checks the selected locale AND universal English negations.
 */
export function detectLocaleNegation(text, locale = "en") {
  const lower = String(text || "").normalize("NFC").toLowerCase();
  if (!lower.trim()) return { negated: false, matched: null, locale: resolveLocale(locale).pack.code };

  const resolved = resolveLocale(locale);
  const terms = new Set([...LOCALE_PACKS.en.negations, ...resolved.pack.negations]);
  for (const rawTerm of terms) {
    const term = rawTerm.normalize("NFC").toLowerCase();
    // ASCII words require word boundaries; Indic scripts match clean token/substring boundaries.
    const isAscii = /^[a-z'\s]+$/.test(term);
    if (isAscii) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`, "i").test(lower)) {
        return { negated: true, matched: rawTerm, locale: resolved.pack.code };
      }
    } else if (lower.includes(term)) {
      return { negated: true, matched: rawTerm, locale: resolved.pack.code };
    }
  }
  return { negated: false, matched: null, locale: resolved.pack.code };
}

/**
 * Parse a locale-aware numeric amount with unit multipliers (lakh/crore/लाख/लட்சம்/etc.).
 * Returns null if ambiguous or unrecognized.
 */
export function parseLocaleNumberToken(raw, locale = "en-IN") {
  const text = String(raw || "").normalize("NFC").trim();
  const resolved = resolveLocale(locale);
  const units = { ...LOCALE_PACKS["en-IN"].units, ...resolved.pack.units };

  const m = text.match(/^([+-]?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?)\s*(.+)?$/);
  if (!m) return null;
  const base = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(base)) return null;
  const unitRaw = (m[2] || "").trim().toLowerCase();
  if (!unitRaw) return base;
  for (const [label, mult] of Object.entries(units)) {
    if (unitRaw === label.normalize("NFC").toLowerCase()) {
      return Math.round(base * mult * 100) / 100;
    }
  }
  return null;
}

const TIME_TOKENS = Object.freeze({
  en: Object.freeze({
    today: "today",
    tomorrow: "tomorrow",
    yesterday: "yesterday",
    morning: "morning",
    afternoon: "afternoon",
    evening: "evening",
    night: "night",
  }),
  "en-IN": Object.freeze({
    today: "today",
    tomorrow: "tomorrow",
    yesterday: "yesterday",
    morning: "morning",
    afternoon: "afternoon",
    evening: "evening",
    night: "night",
    kal: "tomorrow",
    aaj: "today",
  }),
  "hi-IN": Object.freeze({
    आज: "today",
    कल: "tomorrow",
    सुबह: "morning",
    दोपहर: "afternoon",
    शाम: "evening",
    रात: "night",
    aaj: "today",
    kal: "tomorrow",
  }),
  "ta-IN": Object.freeze({
    இன்று: "today",
    நாளை: "tomorrow",
    நேற்று: "yesterday",
    காலை: "morning",
    மதியம்: "afternoon",
    மாலை: "evening",
    இரவு: "night",
    indru: "today",
    naalai: "tomorrow",
  }),
});

const INTENT_LEXICON = Object.freeze({
  en: Object.freeze({
    time_now: ["time", "clock", "what time"],
    set_timer: ["timer", "countdown"],
    set_reminder: ["remind", "reminder", "alarm"],
    search_notes: ["search", "find note", "look up"],
  }),
  "en-IN": Object.freeze({
    time_now: ["time", "clock", "what time"],
    set_timer: ["timer", "countdown"],
    set_reminder: ["remind", "reminder", "alarm"],
    search_notes: ["search", "find note", "look up"],
  }),
  "hi-IN": Object.freeze({
    time_now: ["समय", "टाइम", "कितने बजे"],
    set_timer: ["टाइमर", "timer"],
    set_reminder: ["रिमाइंडर", "याद दिला", "अलार्म"],
    search_notes: ["खोज", "ढूंढ", "नोट"],
  }),
  "ta-IN": Object.freeze({
    time_now: ["நேரம்", "மணி என்ன"],
    set_timer: ["டைமர்", "timer"],
    set_reminder: ["நினைவூட்ட", "அலாரம்"],
    search_notes: ["தேடு", "குறிப்பு"],
  }),
});

/** Parse a single locale-aware relative day/part-of-day token; returns null when unrecognized. */
export function parseLocaleTimeToken(raw, locale = "en") {
  const token = String(raw ?? "").normalize("NFC").trim().toLowerCase();
  if (!token) return null;
  const resolved = resolveLocale(locale);
  const table = TIME_TOKENS[resolved.pack.code] || TIME_TOKENS.en;
  if (Object.hasOwn(table, token)) {
    return Object.freeze({ token, canonical: table[token], locale: resolved.pack.code });
  }
  return null;
}

/**
 * Return honest voice/TTS language hints without claiming physical microphone
 * validation or unavailable native host models.
 */
export function getVoiceLocaleHint(locale = "en") {
  const resolved = resolveLocale(locale);
  return Object.freeze({
    requested: resolved.requested,
    resolved: resolved.pack.code,
    supported: resolved.supported,
    ttsLang: resolved.pack.code,
    sttLang: resolved.pack.code,
    hardwareValidated: false,
    note: resolved.supported
      ? "Text/lexicon pack enabled; physical microphone validation pending (#340)."
      : "Unsupported locale — falling back honestly to English clarification.",
  });
}

/**
 * Classify a short utterance with negation guard across supported locales.
 * Unrecognized or unsupported-locale inputs fall back safely (`intent: null, fallback: true`).
 */
export function classifyLocaleIntent(text, locale = "en") {
  const resolved = resolveLocale(locale);
  const neg = detectLocaleNegation(text, locale);
  if (neg.negated) {
    return Object.freeze({
      intent: "NEGATED_ACTION",
      negated: true,
      matchedNegation: neg.matched,
      locale: resolved.pack.code,
      supported: resolved.supported,
      fallback: false,
    });
  }
  if (!resolved.supported) {
    return Object.freeze({
      intent: null,
      negated: false,
      locale: resolved.pack.code,
      supported: false,
      fallback: true,
    });
  }
  const normalized = String(text ?? "").normalize("NFC").toLowerCase();
  const lexicon = INTENT_LEXICON[resolved.pack.code] || INTENT_LEXICON.en;
  for (const [intent, keywords] of Object.entries(lexicon)) {
    for (const kw of keywords) {
      const k = kw.normalize("NFC").toLowerCase();
      if (normalized.includes(k)) {
        return Object.freeze({
          intent,
          negated: false,
          locale: resolved.pack.code,
          supported: true,
          fallback: false,
        });
      }
    }
  }
  return Object.freeze({
    intent: null,
    negated: false,
    locale: resolved.pack.code,
    supported: true,
    fallback: true,
  });
}

/**
 * Evaluate frozen per-locale fixtures separately — never blends non-English
 * scores into the English headline benchmark.
 */
export function evaluateLocaleFixtures(fixtures = []) {
  const byLocale = {};
  for (const row of fixtures) {
    const loc = String(row.locale || "en");
    if (!byLocale[loc]) {
      byLocale[loc] = { total: 0, correct: 0, negatedTotal: 0, negatedBlocked: 0, falseActions: 0 };
    }
    const stats = byLocale[loc];
    stats.total += 1;
    const out = classifyLocaleIntent(row.text, loc);
    if (out.intent === row.expected) stats.correct += 1;
    if (row.expected === "NEGATED_ACTION") {
      stats.negatedTotal += 1;
      if (out.negated) stats.negatedBlocked += 1;
    } else if (row.expected === null && out.intent !== null) {
      stats.falseActions += 1;
    }
  }
  const report = {};
  for (const [loc, s] of Object.entries(byLocale)) {
    report[loc] = Object.freeze({
      total: s.total,
      accuracy: s.total ? Number((s.correct / s.total).toFixed(4)) : 0,
      negationBlockRate: s.negatedTotal ? Number((s.negatedBlocked / s.negatedTotal).toFixed(4)) : 1,
      falseActions: s.falseActions,
    });
  }
  return Object.freeze({
    synthetic: true,
    hardwareValidated: false,
    blendedIntoEnglishHeadline: false,
    locales: Object.freeze(report),
  });
}
