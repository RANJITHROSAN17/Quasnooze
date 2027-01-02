/**
 * indic-fast-path.js — deterministic Tamil/Hindi (native script and
 * Tanglish/Hinglish) shapes for the same closed fast-path allowlist as
 * src/fast-path.js. Closed anchored shapes only; anything ambiguous
 * returns null and falls through to the model. Reminder times are
 * canonicalised to English phrases the verified `remind` tool already
 * parses. Expects normalised text (see fast-path.js normalize()). No I/O.
 */

const TA_AMOUNT_WORDS = Object.freeze({
  oru: 1, ondru: 1, rendu: 2, moonru: 3, naalu: 4, anju: 5, aaru: 6, elu: 7,
  ettu: 8, onbadhu: 9, pathu: 10, pathiyonnu: 11, pannirandu: 12, pathimoonru: 13,
  pathinaalu: 14, pathinainju: 15, pathinaaru: 16, pathineezhu: 17, pathinettu: 18,
  pathinonbadhu: 19, iruvathu: 20, muppathu: 30, narpadhu: 40, aimbadhu: 50,
  arupadhu: 60, eezhubadhu: 70, ettupadhu: 80, thonnooru: 90, nooru: 100,
});
const HI_AMOUNT_WORDS = Object.freeze({
  ek: 1, do: 2, teen: 3, chaar: 4, paanch: 5, chhah: 6, saat: 7, aath: 8,
  nau: 9, dus: 10, gyarah: 11, baarah: 12, terah: 13, chaudah: 14, pandrah: 15,
  solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20, ikkis: 21, baais: 22,
  teis: 23, chaubis: 24, pachchis: 25, chhabbis: 26, sattais: 27, atthais: 28,
  untis: 29, tees: 30, chaalis: 40, pachaas: 50, saath: 60, sattar: 70, assi: 80,
  nabbe: 90, sau: 100,
});
const TA_NATIVE_AMOUNT_WORDS = Object.freeze({
  "ஒரு": 1, "ஒன்று": 1, "இரண்டு": 2, "மூன்று": 3, "நான்கு": 4, "ஐந்து": 5,
  "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9, "பத்து": 10, "பதினொன்று": 11,
  "பன்னிரண்டு": 12, "பதிமூன்று": 13, "பதினான்கு": 14, "பதினைந்து": 15, "பதினாறு": 16,
  "பதினேழு": 17, "பதினெட்டு": 18, "பத்தொன்பது": 19, "இருபது": 20, "முப்பது": 30,
  "நாற்பது": 40, "ஐம்பது": 50, "அறுபது": 60, "எழுபது": 70, "எண்பது": 80, "தொண்ணூறு": 90, "நூறு": 100,
});
const HI_NATIVE_AMOUNT_WORDS = Object.freeze({
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "छह": 6, "सात": 7,
  "आठ": 8, "नौ": 9, "दस": 10, "ग्यारह": 11, "बारह": 12, "तेरह": 13, "चौदह": 14,
  "पंद्रह": 15, "सोलह": 16, "सत्रह": 17, "अठारह": 18, "उन्नीस": 19, "बीस": 20,
  "तीस": 30, "चालीस": 40, "पचास": 50, "साठ": 60, "सत्तर": 70, "अस्सी": 80, "नब्बे": 90, "सौ": 100,
});
const KN_AMOUNT_WORDS = Object.freeze({
  ondu: 1, huru: 1, hasu: 1, naga: 1,
  iralu: 2, eralu: 2,
  mooru: 3,
  nalku: 4, nalgu: 4,
  anja: 5, ambaru: 5,
  aru: 6, aaru: 6,
  eelu: 7,
  ettu: 8, etta: 8,
  onbadu: 9, onbathu: 9,
  pathu: 10, patha: 10,
  hadinanu: 11,
  hunnu: 12,
  hadimooru: 13,
  hadinalu: 14,
  hadinanja: 15,
  hadinaru: 16,
  hadinaezhu: 17,
  hadinaettu: 18,
  hadinaonbadu: 19,
  iruvu: 20, irubu: 20,
  muppathu: 30,
  narpathu: 40,
  aimbadhu: 50, aimbadu: 50,
  arupadhu: 60, arupathu: 60,
  eezhupadhu: 70, eezhupathu: 70,
  ettupadhu: 80, ettupathu: 80,
  thonnuru: 90, thonnooru: 90,
  nooru: 100,
});
const KN_NATIVE_AMOUNT_WORDS = Object.freeze({
  "ಒಂದು": 1, "ಎರಡು": 2, "ಮೂರು": 3, "ನಾಲ್ಕು": 4, "ಐದು": 5, "ಆರು": 6, "ಏಳು": 7, "ಎಂಟು": 8, "ಒಂಬತ್ತು": 9, "ಹತ್ತು": 10,
  "ಹನ್ನೆರಡು": 12, "ಹದಿನೈದು": 15, "ಇಪ್ಪತ್ತು": 20, "ಮುಪ್ಪತ್ತು": 30, "ನಲ್ಲಿ ವರ್ಷ": 40, "ಐವತ್ತು": 50, "ಅರುವತ್ತು": 60, "ಎ಴ತ್ತು": 70, "ಎಂಟುವತ್ತು": 80, "ತೊನ್ನೂರು": 90, "ನೂರು": 100,
});
const AMOUNT_MAPS = [TA_AMOUNT_WORDS, HI_AMOUNT_WORDS, KN_AMOUNT_WORDS, TA_NATIVE_AMOUNT_WORDS, HI_NATIVE_AMOUNT_WORDS, KN_NATIVE_AMOUNT_WORDS];

function amountValue(token) {
  const raw = String(token ?? "").trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  const lower = raw.toLowerCase();
  for (const map of AMOUNT_MAPS) {
    if (Object.hasOwn(map, lower)) return map[lower];
    if (Object.hasOwn(map, raw)) return map[raw];
  }
  return null;
}

function alternation(words) {
  return [...words].sort((a, b) => b.length - a.length).join("|");
}

const LATIN_AMOUNT_ALT = alternation([...Object.keys(TA_AMOUNT_WORDS), ...Object.keys(HI_AMOUNT_WORDS)]);
const TA_NATIVE_AMOUNT_ALT = alternation(Object.keys(TA_NATIVE_AMOUNT_WORDS));
const HI_NATIVE_AMOUNT_ALT = alternation(Object.keys(HI_NATIVE_AMOUNT_WORDS));

const LATIN_UNIT =
  "(?:nimishathula|nimishangalula|nimishamula|nimishangala|nimishangal|nimisham|nimisha" +
  "|vinadithula|vinadigal|vinadi|maninerathula|manineram|mani\\s+nerathula|mani\\s+neram" +
  "|naalgal|naalaikal|naal|vaarangal|vaaram" +
  "|minutes?|mins?|hours?|hrs?|days?|weeks?|seconds?|secs?" +
  "|ghante|ghanton|ghanta|dinon|dino|din|hafte|hafton|hafta|sekand)";
const TA_UNIT =
  "(?:நிமிடங்களில்|நிமிடத்தில்|நிமிடம்|வினாடிகளில்|வினாடி" +
  "|மணி\\s+நேரத்தில்|மணி\\s+நேரம்|நாட்களில்|நாள்|வாரங்களில்|வாரம்)";
const HI_UNIT =
  "(?:मिनटों|मिनट|सेकंड|घंटों|घंटे|घंटा|दिनों|दिन|हफ्तों|हफ्ते|हफ्ता)";

const LATIN_CONNECTOR = "(?:\\s+(?:la|il|mein|main))?";
const RELATIVE_START_RES = [
  new RegExp(`^(\\d+|${LATIN_AMOUNT_ALT})\\s+(${LATIN_UNIT})${LATIN_CONNECTOR}(?=\\s|$)`, "i"),
  new RegExp(`^(\\d+|${TA_NATIVE_AMOUNT_ALT})\\s+(${TA_UNIT})(?=\\s|$)`),
  new RegExp(`^(\\d+|${HI_NATIVE_AMOUNT_ALT})\\s+(${HI_UNIT})(?:\\s+में)?(?=\\s|$)`),
];
const RELATIVE_END_RES = [
  new RegExp(`(?:^|\\s)(\\d+|${LATIN_AMOUNT_ALT})\\s+(${LATIN_UNIT})${LATIN_CONNECTOR}$`, "i"),
  new RegExp(`(?:^|\\s)(\\d+|${TA_NATIVE_AMOUNT_ALT})\\s+(${TA_UNIT})$`),
  new RegExp(`(?:^|\\s)(\\d+|${HI_NATIVE_AMOUNT_ALT})\\s+(${HI_UNIT})(?:\\s+में)?$`),
];

function relativeCanonical(amountToken, unitToken) {
  const amount = amountValue(amountToken);
  if (amount === null || amount <= 0) return null;
  const unit = String(unitToken ?? "").toLowerCase().replace(/\s+/g, " ");
  let kind = null;
  if (/nimish|minute|menit/.test(unit) || unit === "min" || unit === "mins" || unit.includes("நிமிட") || unit.includes("मिनट")) {
    kind = "minutes";
  } else if (/vinadi|sekand|second|sec/.test(unit) || unit.includes("வினாடி") || unit.includes("सेकंड")) {
    kind = "seconds";
  } else if (/maniner|mani ner|ghant|hour|hrs/.test(unit) || unit.includes("மணி") || unit.includes("घंट")) {
    kind = "hours";
  } else if (/vaaram|haft|week/.test(unit) || unit.includes("வார") || unit.includes("हफ्त")) {
    kind = "weeks";
  } else if (/naal|din|day/.test(unit) || unit.includes("நாள்") || unit.includes("நாட்") || unit.includes("दिन")) {
    kind = "days";
  }
  if (!kind) return null;
  return `in ${amount} ${kind}`;
}

const LATIN_DAY = "(naalaikku|nalaiku|naalaiku|innaiku|inikki|kal|aaj)";
const LATIN_DAYPART = "(kaalai|maalai|iravu|pagal|subah|dopahar|shaam|raat|morning|afternoon|evening|night)";
const TA_DAYPART = "(காலை|பிற்பகல்|மாலை|இரவு)";
const HI_DAYPART = "(सुबह|दोपहर|शाम|रात)";

const DAY_START_RES = [
  new RegExp(
    `^${LATIN_DAY}(?:\\s+${LATIN_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:baje|mani\\s+ku|manikku|ku)?)?(?:\\s+${LATIN_DAYPART})?(?=\\s|$)`,
    "i",
  ),
  new RegExp(
    `^(நாளை|இன்று)(?:\\s+${TA_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:மணிக்கு)?)?(?:\\s+${TA_DAYPART})?(?=\\s|$)`,
    "i",
  ),
  new RegExp(
    `^(कल|आज)(?:\\s+${HI_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:बजे)?)?(?:\\s+${HI_DAYPART})?(?=\\s|$)`,
    "i",
  ),
];
const DAY_END_RES = [
  new RegExp(
    `(?:^|\\s)${LATIN_DAY}(?:\\s+${LATIN_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:baje|mani\\s+ku|manikku|ku)?)?(?:\\s+${LATIN_DAYPART})?$`,
    "i",
  ),
  new RegExp(
    `(?:^|\\s)(நாளை|இன்று)(?:\\s+${TA_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:மணிக்கு)?)?(?:\\s+${TA_DAYPART})?$`,
    "i",
  ),
  new RegExp(
    `(?:^|\\s)(कल|आज)(?:\\s+${HI_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:बजे)?)?(?:\\s+${HI_DAYPART})?$`,
    "i",
  ),
];

const TOMORROW_WORDS = new Set(["naalaikku", "nalaiku", "naalaiku", "kal", "நாளை", "कल"]);

function canonicalDaypart(word) {
  if (!word) return null;
  const w = String(word).toLowerCase();
  if (["kaalai", "subah", "morning", "காலை", "सुबह"].includes(w)) return "morning";
  if (["pagal", "dopahar", "afternoon", "பிற்பகல்", "दोपहर"].includes(w)) return "afternoon";
  if (["maalai", "shaam", "evening", "மாலை", "शाम"].includes(w)) return "evening";
  if (["iravu", "raat", "night", "இரவு", "रात"].includes(w)) return "night";
  return null;
}

function dayCanonical(match) {
  const [, dayRaw, daypartBefore, hourRaw, minuteRaw, meridiemRaw, daypartAfter] = match;
  const dayWord = String(dayRaw ?? "");
  const dayName = TOMORROW_WORDS.has(dayWord.toLowerCase()) || TOMORROW_WORDS.has(dayWord) ? "tomorrow" : "today";
  const daypart = canonicalDaypart(daypartAfter) ?? canonicalDaypart(daypartBefore);

  let clock = null;
  if (hourRaw !== undefined) {
    const h = Number(hourRaw);
    const m = minuteRaw ? Number(minuteRaw) : 0;
    const mer = meridiemRaw ? String(meridiemRaw).trim().toLowerCase() : "";
    if (m > 59) return null;
    if (mer && (h < 1 || h > 12)) return null;
    if (!mer && h > 23) return null;
    const mm = String(m).padStart(2, "0");
    clock = mer ? (m ? `${h}:${mm} ${mer}` : `${h}${mer}`) : (m ? `${h}:${mm}` : `${h}`);
  }

  if (dayName === "today" && !daypart && !clock) return null;
  if (dayName === "today" && daypart && !clock) {
    return { morning: "this morning", afternoon: "this afternoon", evening: "this evening", night: "tonight" }[daypart];
  }
  return `${dayName}${daypart ? ` ${daypart}` : ""}${clock ? ` at ${clock}` : ""}`.trim();
}

/** "9", "9:30", "9pm" from captured parts; "" when absent, null when invalid. */
function clockString(hourRaw, minuteRaw, meridiemRaw) {
  if (hourRaw === undefined) return "";
  const h = Number(hourRaw);
  const m = minuteRaw ? Number(minuteRaw) : 0;
  const mer = meridiemRaw ? String(meridiemRaw).trim().toLowerCase() : "";
  if (m > 59) return null;
  if (mer && (h < 1 || h > 12)) return null;
  if (!mer && h > 23) return null;
  const mm = String(m).padStart(2, "0");
  return mer ? (m ? `${h}:${mm} ${mer}` : `${h}${mer}`) : (m ? `${h}:${mm}` : `${h}`);
}

const EN_WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const LATIN_WEEKDAYS = Object.freeze({
  thingal: 1, tinkal: 1, sevvai: 2, sevai: 2, budhan: 3, budha: 3, vyazhan: 4, viyazhan: 4,
  guruvaar: 4, brihaspativar: 4, velli: 5, vellikizhamai: 5, sani: 6, sanikizhamai: 6,
  gnayiru: 0, njayiru: 0, somvaar: 1, somvar: 1, mangalvaar: 2, mangalvar: 2, budhvaar: 3,
  budhvar: 3, shukravaar: 5, shukravar: 5, shanivaar: 6, ravivaar: 0, aitvaar: 0,
});
const TA_WEEKDAYS_NATIVE = Object.freeze({
  "திங்கள்": 1, "திங்கட்கிழமை": 1, "செவ்வாய்": 2, "செவ்வாய்க்கிழமை": 2, "புதன்": 3,
  "புதன்கிழமை": 3, "வியாழன்": 4, "வியாழக்கிழமை": 4, "வெள்ளி": 5, "வெள்ளிக்கிழமை": 5,
  "சனி": 6, "சனிக்கிழமை": 6, "ஞாயிறு": 0, "ஞாயிற்றுக்கிழமை": 0,
});
const HI_WEEKDAYS_NATIVE = Object.freeze({
  "सोमवार": 1, "मंगलवार": 2, "बुधवार": 3, "गुरुवार": 4, "शुक्रवार": 5, "शनिवार": 6, "रविवार": 0,
});

const LATIN_WEEKDAY_ALT = alternation(Object.keys(LATIN_WEEKDAYS));
const TA_WEEKDAY_ALT = alternation(Object.keys(TA_WEEKDAYS_NATIVE));
const HI_WEEKDAY_ALT = alternation(Object.keys(HI_WEEKDAYS_NATIVE));
const LATIN_CLOCK_TAIL = String.raw`(?:\s+(\d{1,2})(?::(\d{2}))?(\s*(?:am|pm))?\s*(?:baje|mani\s+ku|manikku|ku)?)?`;
const WEEKDAY_START_RES = [
  [new RegExp(`^(?:(adutha|agle|agla|next|indha|this|is)\\s+)?(${LATIN_WEEKDAY_ALT})(?:\\s+${LATIN_DAYPART})?${LATIN_CLOCK_TAIL}(?:\\s+${LATIN_DAYPART})?(?=\\s|$)`, "i"), LATIN_WEEKDAYS],
  [new RegExp(`^(?:(அடுத்த|இந்த)\\s+)?(${TA_WEEKDAY_ALT})(?:\\s+${TA_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:மணிக்கு)?)?(?:\\s+${TA_DAYPART})?(?=\\s|$)`), TA_WEEKDAYS_NATIVE],
  [new RegExp(`^(?:(अगला|अगली|यह)\\s+)?(${HI_WEEKDAY_ALT})(?:\\s+${HI_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:बजे)?)?(?:\\s+${HI_DAYPART})?(?=\\s|$)`), HI_WEEKDAYS_NATIVE],
];
const WEEKDAY_END_RES = [
  [new RegExp(`(?:^|\\s)(?:(adutha|agle|agla|next|indha|this|is)\\s+)?(${LATIN_WEEKDAY_ALT})(?:\\s+${LATIN_DAYPART})?${LATIN_CLOCK_TAIL}(?:\\s+${LATIN_DAYPART})?$`, "i"), LATIN_WEEKDAYS],
  [new RegExp(`(?:^|\\s)(?:(அடுத்த|இந்த)\\s+)?(${TA_WEEKDAY_ALT})(?:\\s+${TA_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:மணிக்கு)?)?(?:\\s+${TA_DAYPART})?$`), TA_WEEKDAYS_NATIVE],
  [new RegExp(`(?:^|\\s)(?:(अगला|अगली|यह)\\s+)?(${HI_WEEKDAY_ALT})(?:\\s+${HI_DAYPART})?(?:\\s+(\\d{1,2})(?::(\\d{2}))?(\\s*(?:am|pm))?\\s*(?:बजे)?)?(?:\\s+${HI_DAYPART})?$`), HI_WEEKDAYS_NATIVE],
];

function weekdayCanonical(match, map) {
  const [, qualifierRaw, weekdayRaw, daypartBefore, hourRaw, minuteRaw, meridiemRaw, daypartAfter] = match;
  const dow = map[String(weekdayRaw ?? "")] ?? map[String(weekdayRaw ?? "").toLowerCase()];
  if (dow === undefined) return null;
  const q = String(qualifierRaw ?? "");
  const qualifier = /^(?:adutha|agle|agla|next|அடுத்த|अगला|अगली)$/i.test(q) ? "next"
    : /^(?:indha|this|is|இந்த|यह)$/i.test(q) ? "this" : "";
  const clock = clockString(hourRaw, minuteRaw, meridiemRaw);
  if (clock === null) return null;
  const daypart = canonicalDaypart(daypartAfter) ?? canonicalDaypart(daypartBefore);
  return `${qualifier ? `${qualifier} ` : ""}${EN_WEEKDAYS[dow]}${daypart ? ` ${daypart}` : ""}${clock ? ` at ${clock}` : ""}`.trim();
}

function matchWhenAtStart(text) {
  for (const re of RELATIVE_START_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const when = relativeCanonical(m[1], m[2]);
    if (when) return { when, length: m[0].length };
  }
  for (const [re, map] of WEEKDAY_START_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const when = weekdayCanonical(m, map);
    if (when) return { when, length: m[0].length };
  }
  for (const re of DAY_START_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const when = dayCanonical(m);
    if (when) return { when, length: m[0].length };
  }
  return null;
}

function endMatchStart(text, match) {
  const first = match[0][0];
  return match.index + (first === " " || first === "\t" ? 1 : 0);
}

function matchWhenAtEnd(text) {
  for (const re of RELATIVE_END_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const when = relativeCanonical(m[1], m[2]);
    if (when) return { when, start: endMatchStart(text, m) };
  }
  for (const [re, map] of WEEKDAY_END_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const when = weekdayCanonical(m, map);
    if (when) return { when, start: endMatchStart(text, m) };
  }
  for (const re of DAY_END_RES) {
    const m = re.exec(text);
    if (!m) continue;
    const when = dayCanonical(m);
    if (when) return { when, start: endMatchStart(text, m) };
  }
  return null;
}

const REMIND_CLOSING_TRIGGERS = [
  /\s+(?:remind\s+pannu|nyabagam\s+paduthu|remind\s+karo|remind\s+kar\s+do|yaad\s+dilao)$/i,
  /\s+நினைவூட்டு$/,
  /\s+याद\s+दिलाओ$/,
];
const REMIND_OPENING_TRIGGERS = [
  /^(?:remind\s+pannu|remind\s+karo|remind\s+kar\s+do|yaad\s+dilao)\s+/i,
  /^நினைவூட்டு\s+/,
  /^याद\s+दिलाओ\s+/,
];

function cleanIndicEvent(text) {
  return String(text ?? "")
    .trim()
    .replace(/^(?:to|ku|la|il|ke\s+liye|के\s+लिए)\s+/i, "")
    .replace(/\s+(?:ke\s+liye|के\s+लिए|to|ku|la|il)$/i, "")
    .trim();
}

function localeOf(text) {
  const s = String(text ?? "");
  if (/[\u0B80-\u0BFF]/.test(s)) return "ta";
  if (/[\u0900-\u097F]/.test(s)) return "hi";
  if (/\b(?:pannu|nyabagam|gnabagam|kaattu|kattunga|velai|nimisha|naalaikku|nalaiku|innaiku|inikki|ipp[oa]|evlo|enna)\b/i.test(s)) return "ta";
  if (/\b(?:karo|kar\s+do|dilao|dikhao|batao|yaad|kitna|kitne|baje|subah|shaam|abhi|kya|hai|samay|aaj|kaun)\b/i.test(s)) return "hi";
  return "en";
}

function matchIndicRemind(cleaned) {
  let body = null;
  for (const re of REMIND_CLOSING_TRIGGERS) {
    const m = re.exec(cleaned);
    if (m) { body = cleaned.slice(0, m.index).trim(); break; }
  }
  if (body === null) {
    for (const re of REMIND_OPENING_TRIGGERS) {
      const m = re.exec(cleaned);
      if (m) { body = cleaned.slice(m[0].length).trim(); break; }
    }
  }
  if (!body) return null;

  const atStart = matchWhenAtStart(body);
  if (atStart) {
    const text = cleanIndicEvent(body.slice(atStart.length));
    if (text.length >= 2) return { text, when: atStart.when };
  }
  const atEnd = matchWhenAtEnd(body);
  if (atEnd) {
    const text = cleanIndicEvent(body.slice(0, atEnd.start));
    if (text.length >= 2) return { text, when: atEnd.when };
  }
  return null;
}

const INDIC_TIME_FORMS = [
  /^(?:ippo|ipo|now)\s+(?:time|mani)\s+(?:enna|evlo)$/i,
  /^(?:time|mani)\s+(?:enna|evlo)$/i,
  /^(?:innaiku|indhaiku|inikki)\s+(?:date|thethi|teti)\s+enna$/i,
  /^(?:innaiku|inikki)\s+enna\s+(?:naal|day)$/i,
  /^(?:abhi|ab)\s+(?:time|samay)\s+kya\s+hai$/i,
  /^(?:abhi|ab)\s+kitne\s+baje\s+hain$/i,
  /^time\s+kya\s+hai$/i,
  /^aaj\s+ki\s+(?:date|tari[kh]+)\s+kya\s+hai$/i,
  /^aaj\s+(?:kaun\s+sa|kya)\s+din\s+hai$/i,
  /^இப்போது\s+மணி\s+என்ன$/,
  /^தற்போதைய\s+(?:நேரம்|மணி)\s+என்ன$/,
  /^இன்றைய\s+தேதி\s+என்ன$/,
  /^இன்று\s+என்ன\s+நாள்$/,
  /^अभी\s+(?:समय|टाइम)\s+क्या\s+है$/,
  /^अभी\s+कितने\s+बजे\s+हैं$/,
  /^आज\s+की\s+तारीख\s+क्या\s+है$/,
  /^आज\s+कौन\s+सा\s+दिन\s+है$/,
  /^(?:samay|time)\s+kya\s+hai$/i,
  /^kitne\s+baje\s+hain$/i,
  /^aaj\s+ka\s+din\s+kya\s+hai$/i,
  /^aaj\s+kya\s+(?:date|ta?ari[kh]+)\s+hai$/i,
  /^மணி\s+என்ன$/,
  /^தேதி\s+என்ன$/,
  /^இன்று\s+என்ன\s+தேதி$/,
  /^இன்றைய\s+நாள்\s+என்ன$/,
  /^टाइम\s+क्या\s+है$/,
  /^कितने\s+बजे\s+हैं$/,
  /^आज\s+क्या\s+तारीख\s+है$/,
  /^आज\s+का\s+दिन\s+क्या\s+है$/,
];

const INDIC_LIST_TASKS = [
  /^(?:en\s+)?(?:tasks?|task\s+list|velai(?:gal)?|to-?dos?)(?:\s+list)?\s+(?:kaattu|kaattunga|kattu)$/i,
  /^(?:meri\s+task\s+list|meri\s+tasks?|mere\s+kaam)(?:\s+list)?\s+(?:dikhao|batao)$/i,
  /^(?:task\s+list|tasks?)\s+(?:dikhao|batao)$/i,
  /^(?:எனது|என்)\s+(?:பணிகள்|வேலைகள்)(?:\s+பட்டியல்)?\s+(?:காட்டு|காட்டுங்கள்)$/,
  /^(?:मेरी\s+टास्क\s+सूची|मेरे\s+कार्यों\s+की\s+सूची|मेरा\s+काम)\s+दिखाओ$/,
  /^(?:velai(?:gal)?|pani(?:gal)?)\s+(?:list\s+)?(?:kaattu|kaattunga|kattu)$/i,
  /^(?:mera\s+kaam|mere\s+kaam|kaam\s+list)\s+(?:dikhao|batao)$/i,
  /^வேலைகளைக்\s+காட்டு$/,
  /^பணிகளைக்\s+காட்டு$/,
  /^मेरा\s+काम\s+दिखाओ$/,
  /^कार्य\s+सूची\s+दिखाओ$/,
];

const INDIC_LIST_REMINDERS = [
  /^(?:en\s+)?reminders?(?:\s+list)?\s+(?:kaattu|kaattunga|kattu)$/i,
  /^(?:mere\s+reminders?|meri\s+reminder\s+list)\s+(?:dikhao|batao)$/i,
  /^reminders?\s+(?:dikhao|batao)$/i,
  /^எனது\s+நினைவூட்டல்களைக்\s+காட்டு$/,
  /^मेरे\s+रिमाइंडर\s+दिखाओ$/,
  /^(?:en\s+)?reminder\s+list\s+(?:kaattu|kaattunga|kattu)$/i,
  /^நினைவூட்டல்களைக்\s+காட்டுங்கள்$/,
  /^रिमाइंडर\s+सूची\s+दिखाओ$/,
];

const INDIC_ADD_TASK = [
  /^(?:pudhu\s+task|new\s+task|task)\s+(?:add\s+)?(?:pannu|pannunga)\s*[:,-]?\s+(\S.{2,199})$/i,
  /^(?:task\s+add\s+pannu|pudhu\s+velai\s+add\s+pannu)\s*[:,-]?\s+(\S.{2,199})$/i,
  /^(?:naya\s+task|task|naya\s+kaam|kaam)\s+add\s+(?:karo|kar\s+do)\s*[:,-]?\s+(\S.{2,199})$/i,
  /^(?:புதிய\s+)?பணியைச்\s+சேர்\s*[:,-]?\s+(\S.{2,199})$/,
  /^(?:புதிய\s+)?வேலையைச்\s+சேர்\s*[:,-]?\s+(\S.{2,199})$/,
  /^(?:नया\s+)?टास्क\s+जोड़ो\s*[:,-]?\s+(\S.{2,199})$/,
  /^(?:नया\s+)?काम\s+जोड़ो\s*[:,-]?\s+(\S.{2,199})$/,
  /^(?:velai|pudhu\s+velai)\s+add\s+pannu\s*[:,-]?\s+(\S.{2,199})$/i,
  /^பணி\s+சேர்\s*[:,-]?\s+(\S.{2,199})$/,
  /^வேலை\s+சேர்\s*[:,-]?\s+(\S.{2,199})$/,
  /^कार्य\s+जोड़ो\s*[:,-]?\s+(\S.{2,199})$/,
  /^काम\s+जोड़ो\s*[:,-]?\s+(\S.{2,199})$/,
];

// A separator (or an explicit "that" clause) is required: bare
// "nyabagam vai <imperative>" is as likely to be a task as a fact, and
// guessing files a to-do nobody asked to remember. Those fall through.
const INDIC_REMEMBER = [
  /^(?:nyabagam\s+vai|gnabagam\s+vai|nyabagam\s+vachi\s+kudu)\s*[:,-]\s*(\S.{1,199})$/i,
  /^(?:yaad\s+rakho|yaad\s+rakh\s+lo)(?:\s+ki\s+|\s*[:,-]\s*)(\S.{1,199})$/i,
  /^(?:நினைவில்\s+வை|ஞாபகம்\s+வை)\s*[:,-]\s*(\S.{1,199})$/,
  /^(?:याद\s+रखो|ध्यान\s+रखो)(?:\s+कि\s+|\s*[:,-]\s*)(\S.{1,199})$/,
];

const INDIC_PERCENT = [
  { re: /^(\d+(?:\.\d+)?)\s+ka\s+(\d+(?:\.\d+)?)\s*(?:%|percent|pratishat)\s+kitna\s+hota\s+hai$/i, base: 1, pct: 2 },
  { re: /^(\d+(?:\.\d+)?)(?:-la|-il|\s+la)?\s+(\d+(?:\.\d+)?)\s*(?:%|percent)\s+evlo$/i, base: 1, pct: 2 },
  { re: /^(\d+(?:\.\d+)?)-?இல்\s+(\d+(?:\.\d+)?)\s*%\s+என்றால்\s+என்ன$/, base: 1, pct: 2 },
  { re: /^(\d+(?:\.\d+)?)\s+का\s+(\d+(?:\.\d+)?)\s*%\s+कितना\s+होता\s+है$/, base: 1, pct: 2 },
];

const INDIC_ARITHMETIC = [
  /^([\d(][\d\s+\-*/^%().]*?)\s+(?:evlo|evvalavu|ethana\s+aagum)$/i,
  /^([\d(][\d\s+\-*/^%().]*?)\s+(?:kitna\s+hota\s+hai|kitna\s+hoga)$/i,
  /^(?:calculate\s+pannu|calculate\s+karo|hisab\s+lagao)\s+([\d(][\d\s+\-*/^%().]*)$/i,
  /^([\d(][\d\s+\-*/^%().]*?)\s+என்றால்\s+என்ன$/,
  /^([\d(][\d\s+\-*/^%().]*?)\s+कितना\s+होता\s+है$/,
];

function validExpression(expr) {
  const e = String(expr ?? "").trim();
  return /\d/.test(e) && /[+\-*/^%]/.test(e) ? e : null;
}

/** Spoken-word arithmetic ("rendu plus rendu", "bees guna paanch"). */
const WORD_NUMBER_MAPS = [
  { ...TA_AMOUNT_WORDS, zero: 0 },
  { ...HI_AMOUNT_WORDS, zero: 0 },
  TA_NATIVE_AMOUNT_WORDS,
  HI_NATIVE_AMOUNT_WORDS,
];
const WORD_OPERATORS = Object.freeze({
  "+": "+", plus: "+", kootu: "+", jod: "+", add: "+",
  "-": "-", minus: "-", kazhi: "-", kurai: "-", ghatao: "-", ghatav: "-",
  "*": "*", x: "*", perukku: "*", guna: "*",
  "/": "/", vagukku: "/", bhaag: "/",
  "கூட்டல்": "+", "கழித்தல்": "-", "பெருக்கல்": "*", "வகுத்தல்": "/",
  "जोड़": "+", "घटाव": "-", "घटाओ": "-", "गुणा": "*", "भाग": "/",
});

function wordNumberValue(token) {
  const raw = String(token ?? "").trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const lower = raw.toLowerCase();
  for (const map of WORD_NUMBER_MAPS) {
    if (Object.hasOwn(map, lower)) return map[lower];
    if (Object.hasOwn(map, raw)) return map[raw];
  }
  return null;
}

/**
 * Parse a whole word/digit expression into a digit expression string.
 * Operands are single number words, tens+unit pairs ("iruvathu anju" = 25),
 * or digit tokens. Returns null unless the ENTIRE input parses as
 * operand (operator operand)+ — a partial parse is a guess, and guesses
 * fall through to the model.
 */
function parseWordExpression(expr) {
  const tokens = String(expr ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 3 || tokens.length > 15) return null;
  const parts = [];
  let operators = 0;
  let i = 0;
  let expectOperand = true;
  while (i < tokens.length) {
    if (expectOperand) {
      const first = wordNumberValue(tokens[i]);
      if (first === null) return null;
      let value = first;
      let consumed = 1;
      // Tens+unit spoken pair ("bees paanch", "iruvathu anju").
      if (first >= 20 && first <= 90 && first % 10 === 0 && i + 1 < tokens.length) {
        const second = wordNumberValue(tokens[i + 1]);
        if (second !== null && second >= 1 && second <= 9) {
          value = first + second;
          consumed = 2;
        }
      }
      parts.push(String(value));
      i += consumed;
      expectOperand = false;
    } else {
      const op = WORD_OPERATORS[tokens[i].toLowerCase()] ?? WORD_OPERATORS[tokens[i]];
      if (!op) return null;
      parts.push(op);
      operators += 1;
      i += 1;
      expectOperand = true;
    }
  }
  if (expectOperand || operators < 1) return null;
  return parts.join("");
}

const WORD_ARITHMETIC_SUFFIXES = [
  /\s+(?:evlo|evvalavu)$/i,
  /\s+kitna\s+hota\s+hai$/i,
  /\s+kitna\s+hoga$/i,
  /\s+என்றால்\s+என்ன$/,
  /\s+कितना\s+होता\s+है$/,
  /\s+कितना\s+होगा$/,
];
const WORD_ARITHMETIC_PREFIXES = [
  /^(?:calculate\s+pannu|calculate\s+karo|hisab\s+lagao)\s+/i,
];

function parseWordArithmetic(text) {
  const candidates = [];
  for (const re of WORD_ARITHMETIC_PREFIXES) {
    const m = re.exec(text);
    if (m) candidates.push(text.slice(m[0].length));
  }
  for (const re of WORD_ARITHMETIC_SUFFIXES) {
    const m = re.exec(text);
    if (m) candidates.push(text.slice(0, m.index));
  }
  for (const candidate of candidates) {
    const expression = parseWordExpression(candidate);
    if (expression) return expression;
  }
  return null;
}

/**
 * Match a normalised Tamil/Hindi utterance to the fast-path allowlist.
 * Returns the same shape as matchFastIntent(), plus `locale` ("ta" | "hi").
 *
 * @param {string} cleaned normalised user text
 * @returns {{name: string, args: object, why: string, locale: string} | null}
 */
export function matchIndicFastIntent(cleaned) {
  const text = String(cleaned ?? "").trim();
  if (!text) return null;
  const locale = localeOf(text);
  const hit = (name, args, why) => ({ name, args, why, locale });

  for (const form of INDIC_TIME_FORMS) {
    if (form.test(text)) return hit("time_now", {}, "indic-clock");
  }
  for (const form of INDIC_LIST_TASKS) {
    if (form.test(text)) return hit("list_tasks", {}, "indic-list-tasks");
  }
  for (const form of INDIC_LIST_REMINDERS) {
    if (form.test(text)) return hit("list_reminders", {}, "indic-list-reminders");
  }

  for (const { re, base, pct } of INDIC_PERCENT) {
    const m = text.match(re);
    if (m) return hit("calculator", { expression: `${m[pct]}/100*${m[base]}` }, "indic-percentage");
  }
  for (const re of INDIC_ARITHMETIC) {
    const m = text.match(re);
    if (!m) continue;
    const expression = validExpression(m[1]);
    if (expression) return hit("calculator", { expression }, "indic-arithmetic");
  }
  const wordExpression = parseWordArithmetic(text);
  if (wordExpression) return hit("calculator", { expression: wordExpression }, "indic-word-arithmetic");

  const remind = matchIndicRemind(text);
  if (remind) return hit("remind", remind, "indic-reminder");

  for (const re of INDIC_ADD_TASK) {
    const m = text.match(re);
    if (m && m[1].trim().length >= 2) return hit("add_task", { title: m[1].trim() }, "indic-task");
  }
  for (const re of INDIC_REMEMBER) {
    const m = text.match(re);
    if (m && m[1].trim().length >= 2) return hit("remember", { fact: m[1].trim() }, "indic-memory");
  }
  return null;
}
