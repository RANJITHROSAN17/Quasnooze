/**
 * public/ui-i18n.js — Panel UI language packs (#540).
 *
 * Distinct from src/i18n/locale-pack.js (which parses USER speech: negations,
 * number units). This module localizes the PANEL's own chrome via data-i18n
 * and data-i18n-attr attributes, keeping static HTML as the English source of
 * truth. Supports en (source + fallback), hi-IN (Hindi), and ta-IN (Tamil),
 * plus {placeholders}, Intl.PluralRules plurals, and Intl date/number helpers.
 *
 * Persistence: localStorage "quasnooze.ui-lang" caches the choice for first
 * paint; GET/POST /api/settings persists uiLocale per data dir.
 *
 * REVIEW NOTICE: All Hindi (hi-IN) and Tamil (ta-IN) UI strings below require
 * review by fluent human speakers before release. Only panel chrome is
 * translated — chat messages, assistant replies, tool output, and CLI text
 * are never translated here.
 */
(function initQuasnoozeUiI18n(root) {
  "use strict";

  const LANG_KEY = "quasnooze.ui-lang";
  const REVIEW_PENDING_LOCALES = Object.freeze(["hi-IN", "ta-IN"]);

  const PACKS = Object.freeze({
    en: Object.freeze({
      label: "English",
      strings: Object.freeze({
        "newChat": "＋ New chat",
        "send.title": "Send",
        "send.aria": "Send message",
        "mic.title": "Talk to Quasnooze",
        "mic.aria": "Talk to Quasnooze",
        "attach.title": "Attach a file, photo or PDF",
        "attach.aria": "Attach a file, photo or PDF",
        "mem.title": "Memory, tasks and status",
        "mem.aria": "Memory, tasks and status",
        "wake.title": "Listen for “Hey Quasnooze” while this page is open",
        "wake.aria": "Toggle Hey Quasnooze wake listening",
        "speak.title": "Read replies aloud with an installed local voice",
        "speak.aria": "Toggle spoken replies",
        "input.aria": "Message Quasnooze",
        "input.placeholder": "Message Quasnooze…  (or hold the mic and just talk)",
        "tour.title": "Panel tour — what everything here does",
        "tour.aria": "Show the panel tour",
        "drawer.aria": "Memory, tasks, reminders and status",
        "ownerLine": "local assistant",
        "live.connecting": "connecting…",
        "page.title": "Quasnooze — a local-first personal AI assistant",
        "brand.ownerSubtitle": "{owner}'s assistant",
        "sidebar.online": "online",
        "sidebar.offline": "server offline",
        "sidebar.memoryBtn": "🧠 memory",
        "sidebar.memoryAria": "Open memory, tasks and status",
        "sidebar.closeAria": "Close sidebar",
        "sidebar.emptySessions": "No conversations yet. Say hi.",
        "header.openSidebarAria": "Open sidebar",
        "header.sub": "local · private · yours",
        "header.startServer": "start the server: npm start",
        "header.uiLangAria": "Interface language",
        "header.uiLangTitle": "Interface language",
        "header.micLangAria": "Dictation language",
        "header.micLangTitle": "Dictation language",
        "header.speakStopTitle": "Stop reading replies aloud",
        "composer.micStreamTitle": "Talk to Quasnooze — local streaming speech (stays on this machine)",
        "composer.micWhisperTitle": "Talk to Quasnooze — local transcription (WHISPER_URL, stays on this machine)",
        "composer.micBlockedTitle": "Browser SpeechRecognition blocked by Local-only mode. Type, configure local transcription, or change Voice Calibration.",
        "composer.micSrTitle": "Talk to Quasnooze — browser SpeechRecognition (external consent, OS default mic)",
        "composer.micLocalNoSrTitle": "Talk to Quasnooze — local transcription, nothing leaves this machine",
        "composer.micStreamNoSrTitle": "Talk to Quasnooze — local streaming speech, nothing leaves this machine",
        "hint.send": "send",
        "hint.newline": "newline",
        "hint.voiceDefault": "🎙️ voice · 🔈 spoken replies",
        "hint.mic": "🎙️ mic",
        "hint.noSpeechInput": "🎙️ no speech input here",
        "hint.ttsUnsupported": "🔈 spoken replies unsupported",
        "hint.noLocalVoice": "🔈 no installed local voice",
        "hint.tapForSpoken": "🔈 tap 🔈 for spoken replies",
        "hint.localVoiceActive": "🔊 replies use a local voice",
        "hint.streamReady": "local streaming speech ready — the mic starts muted",
        "hint.noStreamBuffered": "no local stream adapter — dictation uses your configured transcription endpoint",
        "hint.noStreamTyping": "no local stream adapter — typing only; nothing is recorded",
        "hint.partialTranscript": "partial transcript — nothing is sent until you stop speaking",
        "hint.stoppedSpeaking": "stopped speaking ({ms} ms) · transcribing",
        "gate.label": "gate: {state}",
        "gate.stateOff": "off",
        "gate.stateIdle": "idle",
        "gate.stateHeard": "heard",
        "gate.stateListening": "listening",
        "gate.stateSending": "sending",
        "gate.titleOff": "The wake gate is off. Nothing is listening for a phrase.",
        "gate.titleActive": "Wake gate {state}. The phrase is a trigger, not authentication.",
        "cond.init": "Mic conditioning: applies at mic start",
        "cond.prefix": "Mic conditioning · {bits}",
        "cond.nsShort": "NS",
        "cond.agcShort": "AGC",
        "cond.echoShort": "Echo",
        "cond.on": "on",
        "cond.off": "off",
        "cond.unavailable": "unavailable",
        "cond.requested": "requested",
        "cond.hpGainOn": "HP+gain on",
        "cond.raw": "raw (no conditioning)",
        "cond.appliesAtStart": "applies at mic start",
        "cond.nsLabel": "noise suppr.",
        "cond.nsTitle": "Browser noise suppression (reported honestly when the browser has none)",
        "cond.agcLabel": "auto-gain",
        "cond.agcTitle": "Browser automatic gain control",
        "cond.echoLabel": "echo cancel",
        "cond.echoTitle": "Browser echo cancellation",
        "meter.label": "Microphone level: not capturing",
        "meter.aria": "Microphone input level",
        "wake.pill": "listening for “Hey Quasnooze”…",
        "wake.stoppedPrivacy": "Wake mode stopped because Local-only voice privacy is enabled.",
        "wake.blockedPrivacy": "Wake mode is blocked while Local-only mode is enabled (browser SpeechRecognition cannot guarantee on-device processing). Use the Windows companion for local wake detection.",
        "wake.blockedAfterConfirm": "Wake mode blocked because Local-only mode was enabled.",
        "wake.noSpeechEngineAlert": "This browser has no speech engine, so local wake gating is unavailable here.",
        "wake.phraseEmptyAlert": "That wake phrase needs at least one word.",
        "wake.confirmPrompt": "Listen for “{phrase}” while this page stays open?\n\nThe phrase only decides when to start listening. It is NOT authentication: a recording or a nearby person can trigger it, so never rely on it to keep others out.\n\n{engineNote}",
        "wake.confirmEngineSr": "The browser's own recogniser turns speech into text; on some browsers that may send audio to its vendor. Use npm run desktop on Windows for on-device recognition.",
        "wake.confirmEngineNone": "This browser has no speech engine, so local wake gating is unavailable here.",
        "wake.noSpeechEngineShort": "This browser has no speech engine.",
        "wake.micDeniedAlert": "Microphone permission is required for local wake gating.",
        "wake.hiddenRelease": "Microphone released while this page was hidden. Enable wake gating again when ready.",
        "voice.langChanged": "Dictation language: {lang}",
        "voice.noRecordAlert": "This browser cannot record audio. Type your message, or use a browser with speech input.",
        "voice.micPermissionAlert": "Microphone permission was denied. Allow it in your browser settings.",
        "voice.noSrSupportAlert": "This browser does not support speech input. Type your message instead.",
        "voice.localOnlyBlocked": "Local-only mode blocks browser SpeechRecognition (cannot guarantee on-device processing). Type instead, launch the Windows companion, or configure local transcription.",
        "voice.externalConsent": "Browser speech recognition may send microphone audio to your browser vendor. Continue?\n\nFor on-device recognition, use the Windows companion or configure WHISPER_URL.",
        "voice.noStreamConfigured": "No local streaming speech adapter is configured.",
        "voice.cannotCancelTts": "This browser cannot cancel a spoken reply, so it may talk over you.",
        "voice.micStopped": "The microphone stopped. Check the OS input device.",
        "voice.tooShort": "That was too short to send.",
        "voice.noLocalVoiceToast": "No installed local voice. Quasnooze will not use a network voice; install an OS speech voice or use the Windows companion.",
        "voice.transcriptionFailed": "Transcription failed (HTTP {status}).",
        "voice.uiLangChanged": "Interface language: {lang}",
        "voice.uiLangSaveFailed": "Could not save language setting to server.",
        "drawer.title": "🧠 Memory, Tasks & Status",
        "drawer.closeAria": "Close memory and status",
        "drawer.tabsAria": "Drawer sections",
        "drawer.tabTasks": "Tasks",
        "drawer.tabReminders": "Reminders",
        "drawer.tabMemory": "Memory",
        "drawer.tabStatus": "Status",
        "tasks.heading": "Tasks",
        "tasks.inputAria": "New task title",
        "tasks.inputPlaceholder": "Add a task…",
        "tasks.addAria": "Add task",
        "tasks.empty": "No tasks yet. Add one below.",
        "tasks.unavailable": "Tasks unavailable.",
        "tasks.groupOverdue": "Overdue",
        "tasks.groupToday": "Today",
        "tasks.groupUpcoming": "Upcoming",
        "tasks.groupCompleted": "Completed",
        "tasks.groupCancelled": "Cancelled",
        "tasks.groupCount": "{label} ({count})",
        "tasks.restoreTitle": "Restore cancelled task",
        "tasks.markIncompleteTitle": "Mark incomplete",
        "tasks.markCompleteTitle": "Mark complete",
        "tasks.reopenAria": "Reopen cancelled task: {title}",
        "tasks.incompleteAria": "Mark task incomplete: {title}",
        "tasks.completeAria": "Mark task complete: {title}",
        "tasks.cancelledSuffix": " (cancelled)",
        "tasks.dueTitle": "Due: {exact}",
        "tasks.dueAria": "{title}, due {exact}{suffix}",
        "tasks.dueAriaCancelled": ", cancelled",
        "tasks.dueAriaCompleted": ", completed",
        "tasks.deleteTitle": "Permanently delete task",
        "tasks.deleteAria": "Delete task: {title}",
        "tasks.updateFailed": "Failed to update task.",
        "tasks.deleteFailed": "Failed to delete task.",
        "tasks.enterTitleError": "Enter a task title first.",
        "tasks.createFailed": "Could not create task.",
        "tasks.duplicateSkipped": "That open task already exists — duplicate skipped.",
        "reminders.heading": "Reminders",
        "reminders.tzDefault": "Local timezone",
        "reminders.tzNote": "Times shown in your local timezone: {tz}",
        "reminders.inputAria": "New reminder text",
        "reminders.inputPlaceholder": "Remind me to…",
        "reminders.atAria": "Reminder date and time",
        "reminders.addAria": "Add reminder",
        "reminders.empty": "No pending reminders.",
        "reminders.unavailable": "Reminders unavailable.",
        "reminders.exactTitle": "Exact time: {exact}",
        "reminders.exactAria": "{text}, {label} ({exact})",
        "reminders.editTitle": "Edit reminder",
        "reminders.editAria": "Edit reminder: {text}",
        "reminders.updatedTextAria": "Updated reminder text",
        "reminders.updatedAtAria": "Updated reminder date and time",
        "reminders.saveBtn": "Save",
        "reminders.saveAria": "Save reminder edit",
        "reminders.cancelBtn": "Cancel",
        "reminders.cancelAria": "Cancel reminder edit",
        "reminders.emptyTextError": "Reminder text cannot be empty.",
        "reminders.invalidDateError": "Pick a valid future date and time.",
        "reminders.updateFailed": "Failed to update reminder.",
        "reminders.removeTitle": "Remove reminder",
        "reminders.removeAria": "Remove reminder: {text}",
        "reminders.removeFailed": "Failed to remove reminder.",
        "reminders.enterTextError": "Enter reminder text first.",
        "reminders.createFailed": "Could not create reminder.",
        "reminders.duplicateSkipped": "That reminder already exists for the same minute — duplicate skipped.",
        "time.overdueBy": "Overdue by {ago}",
        "time.minutes": Object.freeze({"one":"{count} min","other":"{count} min"}),
        "time.hours": Object.freeze({"one":"{count} hour","other":"{count} hours"}),
        "time.days": Object.freeze({"one":"{count} day","other":"{count} days"}),
        "time.todayAt": "Today at {time}",
        "time.tomorrowAt": "Tomorrow at {time}",
        "time.weekdayAt": "{weekday}, {time}",
        "time.dateAt": "{date} at {time}",
        "memory.heading": "Remembered facts",
        "memory.inputAria": "New fact to remember",
        "memory.inputPlaceholder": "Something I should remember…",
        "memory.saveAria": "Save fact",
        "memory.empty": "Nothing yet. Tell Quasnooze what matters.",
        "memory.editTitle": "edit",
        "memory.editAria": "Edit fact",
        "memory.correctedAria": "Corrected fact text",
        "memory.saveBtn": "Save",
        "memory.saveCorrectedAria": "Save corrected fact",
        "memory.emptyFactError": "Fact cannot be empty.",
        "memory.updateFailed": "Failed to update fact.",
        "memory.forgetTitle": "forget",
        "memory.forgetAria": "Forget fact",
        "memory.forgetFailed": "Failed to forget fact.",
        "memory.rememberFailed": "Failed to remember fact.",
        "memory.source": "Source: {source}",
        "memory.sourceNotRecorded": "Source not recorded",
        "memory.saved": "Saved: {date}",
        "status.heading": "System status",
        "status.brain": "Brain",
        "status.memory": "Memory",
        "status.facts": Object.freeze({"one":"{count} fact","other":"{count} facts"}),
        "status.workspace": "Workspace",
        "status.channels": "Channels",
        "status.webOnly": "web only",
        "status.uptime": "Uptime",
        "status.uptimeMin": "{count} min",
        "cost.heading": "Cost",
        "cost.free": "free",
        "cost.unknownModel": "unknown model",
        "cost.overCap": "⚠️ daily spend cap reached — {spent} of {limit} used today. Priced requests are refused until tomorrow; local models keep answering.",
        "cost.today": "Today: {spent} of the {limit} daily cap (worst-case pricing).",
        "cost.colModel": "model",
        "cost.colTokens": "tokens",
        "cost.colLatency": "latency",
        "cost.colWouldCost": "would have cost",
        "cost.msValue": "{ms} ms",
        "cost.empty": "No turns recorded yet.",
        "cost.unavailable": "Cost view unavailable — is the server running?",
        "privacy.heading": "Privacy",
        "privacy.beforeData": "Everything here is stored in",
        "privacy.afterData": "on the machine running Quasnooze — conversations, memory and tasks. No analytics, no cloud, no exceptions, unless you set an OpenAI-compatible provider in",
        "privacy.denyWord": "Deny",
        "privacy.afterDeny": "any permission prompt you are not sure about; Quasnooze cannot touch files or run commands without it.",
        "msg.copy": "Copy",
        "msg.copied": "Copied",
        "msg.selectText": "Select text",
        "msg.copyAria": "Copy assistant reply",
        "msg.freshSession": "Fresh session, same orbit. What are we building?",
        "msg.lostThread": "…I lost the thread there. Try again?",
        "msg.serverError": "⚠️ Could not reach Quasnooze's server: {message}",
        "msg.welcome": "**Quasnooze is ready — running privately on this machine.**\n\nI can help with your tasks, reminders, local documents, folder organization, and automated workflows. Pick a starter below or ask in your own words.",
        "msg.startersAria": "Suggested prompts",
        "starter.priorities": "Show my priorities for today.",
        "starter.compare": "Compare two project documents.",
        "starter.organize": "Organize an approved folder.",
        "starter.report": "Create a weekly report.",
        "starter.remind": "Remind me tomorrow at 10 AM.",
        "approval.destructiveAria": "Confirm destructive action",
        "approval.confirmAria": "Confirm proposed action",
        "approval.destructiveLead": "Destructive action — Quasnooze wants to ",
        "approval.lead": "Quasnooze wants to ",
        "approval.unknownAction": "Unknown action",
        "approval.tail": ". Allow?",
        "approval.destructiveHint": "This cannot be undone automatically. Declining keeps everything intact.",
        "approval.hint": "Declining makes no changes to your files, tasks, or workflows.",
        "approval.confirmDelete": "Confirm delete",
        "approval.allow": "Allow",
        "approval.deny": "Deny",
        "attach.imageCount": Object.freeze({"one":"{count} image","other":"{count} images"}),
        "attach.charCount": Object.freeze({"one":"{count} char","other":"{count} chars"}),
        "attach.noText": "no text",
        "attach.removeTitle": "Remove",
        "attach.maxFiles": "Up to 8 files at once",
        "attach.failed": "could not attach {name}",
        "step.interrupted": "interrupted",
        "step.interruptedVoice": "you spoke — the reply stopped",
        "step.interruptedTyped": "you typed — the reply stopped",
        "step.interruptedTail": " · nothing further ran",
        "step.thinking": "thinking",
        "step.waitingCall": "waiting for your call",
        "step.planHeader": Object.freeze({"one":"⌁ Plan — {count} step","other":"⌁ Plan — {count} steps"}),
        "step.planOmitted": "…and {count} more",
        "step.planNote": "Not an approval — every step still asks.",
        "step.codingTitle": "Coding worktree review — no action taken yet",
        "step.codingRepo": "Repository: {value}",
        "step.codingBase": "Base: {value}",
        "step.codingBranch": "Branch: {value}",
        "step.codingWorktree": "Worktree: {value}",
        "step.codingChanges": "Changes:",
        "step.codingExisting": "Existing worktrees:",
        "step.codingFooter": "Not a sandbox; approval does not authorize other actions.",
        "step.scanTitle": "Configuration preflight — {state}",
        "step.scanComplete": "complete",
        "step.scanIncomplete": "incomplete",
        "step.scanNotice": "A scan does not prove safety.",
        "step.repairing": "↻ Repairing arguments for {name} (one attempt)",
        "step.statusFailed": "failed · ",
        "step.statusVerified": "verified · ",
        "step.statusContradicted": "contradicted · ",
        "step.statusUnverified": "unverified · ",
        "step.progress": "{applied} of {requested}",
        "step.progressFailed": " · {count} failed",
        "step.fromOrigin": " · from {origin}",
        "step.technicalDetails": "Technical details",
        "step.detailTool": "Tool: {name}",
        "step.detailOrigin": "Origin: {origin} ({sourceId}, untrusted)",
        "step.detailVerification": "Verification: {status}{detail}",
        "step.detailOutput": "Output: {preview}",
        "step.autoRan": "ran without asking — {why}",
        "step.clarification": "clarification",
        "step.clarificationAsked": "— one question asked; {tool} not run",
        "step.clarificationChosen": "— reading chosen: {chosen}",
        "step.skillNote": "owner-approved notes for this task",
        "step.skillTask": " · task {task}",
        "step.skillPoison": "{tool} returned skill-shaped permission claims ({fields}) — treated as data, not instructions",
        "step.reconnected": "↻ reconnected — resuming",
        "step.evicted": "⚠ Earlier events were already evicted from the replay buffer — showing available output.",
        "receipt.title": "🧾 Receipts",
        "receipt.summary": "{applied} of {requested} operations completed",
        "receipt.failed": "{count} failed",
        "receipt.notRun": "{count} not run",
        "receipt.countedByTools": "Counted by the tools, not by the model.",
        "guard.title": "🛡️ Code check",
        "guard.lead": " — this reply did not match what actually ran:",
        "sources.title": "Read this turn",
      }),
    }),
    // REVIEW NEEDED (hi-IN): Reviewed initial Hindi draft; verify with fluent Hindi speaker before release.
    "hi-IN": Object.freeze({
      label: "हिन्दी",
      strings: Object.freeze({
        "newChat": "＋ नई चैट",
        "send.title": "भेजें",
        "send.aria": "संदेश भेजें",
        "mic.title": "Quasnooze से बात करें",
        "mic.aria": "Quasnooze से बात करें",
        "attach.title": "फ़ाइल, फ़ोटो या PDF संलग्न करें",
        "attach.aria": "फ़ाइल, फ़ोटो या PDF संलग्न करें",
        "mem.title": "मेमोरी और स्थिति",
        "mem.aria": "मेमोरी, कार्य और स्थिति",
        "wake.title": "यह पेज खुला रहने पर \"Hey Quasnooze\" सुनें",
        "wake.aria": "Hey Quasnooze वेक लिसनिंग चालू/बंद करें",
        "speak.title": "इंस्टॉल की गई स्थानीय आवाज़ से उत्तर पढ़कर सुनाएँ",
        "speak.aria": "बोलकर उत्तर देना चालू/बंद करें",
        "input.aria": "Quasnooze को संदेश लिखें",
        "input.placeholder": "संदेश लिखें… (या माइक दबाकर बोलें)",
        "tour.title": "पैनल टूर — यहाँ सब कुछ क्या करता है",
        "tour.aria": "पैनल टूर दिखाएँ",
        "drawer.aria": "मेमोरी, कार्य, रिमाइंडर और स्थिति",
        "ownerLine": "स्थानीय सहायक",
        "live.connecting": "कनेक्ट हो रहा है…",
        "page.title": "Quasnooze — आपका स्थानीय-प्रथम निजी AI सहायक",
        "brand.ownerSubtitle": "{owner} का सहायक",
        "sidebar.online": "ऑनलाइन",
        "sidebar.offline": "सर्वर ऑफ़लाइन",
        "sidebar.memoryBtn": "🧠 मेमोरी",
        "sidebar.memoryAria": "मेमोरी, कार्य और स्थिति खोलें",
        "sidebar.closeAria": "साइडबार बंद करें",
        "sidebar.emptySessions": "अभी कोई बातचीत नहीं है। नमस्ते कहें।",
        "header.openSidebarAria": "साइडबार खोलें",
        "header.sub": "स्थानीय · निजी · आपका",
        "header.startServer": "सर्वर शुरू करें: npm start",
        "header.uiLangAria": "इंटरफ़ेस भाषा",
        "header.uiLangTitle": "इंटरफ़ेस भाषा",
        "header.micLangAria": "डिक्टेशन भाषा",
        "header.micLangTitle": "डिक्टेशन भाषा",
        "header.speakStopTitle": "उत्तर पढ़ना बंद करें",
        "composer.micStreamTitle": "Quasnooze से बात करें — स्थानीय स्ट्रीमिंग आवाज़ (इसी मशीन पर रहती है)",
        "composer.micWhisperTitle": "Quasnooze से बात करें — स्थानीय ट्रांसक्रिप्शन (WHISPER_URL, इसी मशीन पर रहता है)",
        "composer.micBlockedTitle": "लोकल-ओनली मोड के कारण ब्राउज़र SpeechRecognition बंद है। टाइप करें, स्थानीय ट्रांसक्रिप्शन सेट करें या वॉयस कैलिब्रेशन बदलें।",
        "composer.micSrTitle": "Quasnooze से बात करें — ब्राउज़र SpeechRecognition (बाहरी सहमति, OS डिफ़ॉल्ट माइक)",
        "composer.micLocalNoSrTitle": "Quasnooze से बात करें — स्थानीय ट्रांसक्रिप्शन, कुछ भी इस मशीन से बाहर नहीं जाता",
        "composer.micStreamNoSrTitle": "Quasnooze से बात करें — स्थानीय स्ट्रीमिंग आवाज़, कुछ भी इस मशीन से बाहर नहीं जाता",
        "hint.send": "भेजें",
        "hint.newline": "नई पंक्ति",
        "hint.voiceDefault": "🎙️ आवाज़ · 🔈 बोले गए उत्तर",
        "hint.mic": "🎙️ माइक",
        "hint.noSpeechInput": "🎙️ यहाँ वॉइस इनपुट उपलब्ध नहीं है",
        "hint.ttsUnsupported": "🔈 वॉइस आउटपुट समर्थित नहीं है",
        "hint.noLocalVoice": "🔈 कोई स्थानीय आवाज़ इंस्टॉल नहीं है",
        "hint.tapForSpoken": "🔈 उत्तर सुनने के लिए 🔈 दबाएँ",
        "hint.localVoiceActive": "🔊 उत्तर स्थानीय आवाज़ में बोले जाएँगे",
        "hint.streamReady": "स्थानीय स्ट्रीमिंग आवाज़ तैयार है — माइक म्यूट से शुरू होता है",
        "hint.noStreamBuffered": "कोई स्थानीय स्ट्रीम एडाप्टर नहीं — डिक्टेशन आपके कॉन्फ़िगर किए गए ट्रांसक्रिप्शन एंडपॉइंट का उपयोग करेगा",
        "hint.noStreamTyping": "कोई स्थानीय स्ट्रीम एडाप्टर नहीं — केवल टाइपिंग; कुछ भी रिकॉर्ड नहीं होगा",
        "hint.partialTranscript": "आंशिक ट्रांसक्रिप्ट — बोलना बंद करने से पहले कुछ भेजा नहीं जाएगा",
        "hint.stoppedSpeaking": "बोलना बंद हुआ ({ms} ms) · ट्रांसक्राइब हो रहा है",
        "gate.label": "गेट: {state}",
        "gate.stateOff": "बंद",
        "gate.stateIdle": "निष्क्रिय",
        "gate.stateHeard": "सुना",
        "gate.stateListening": "सुन रहा है",
        "gate.stateSending": "भेज रहा है",
        "gate.titleOff": "वेक गेट बंद है। किसी वाक्यांश के लिए कुछ भी सुना नहीं जा रहा है।",
        "gate.titleActive": "वेक गेट: {state}। यह वाक्यांश केवल ट्रिगर है, प्रमाणीकरण नहीं।",
        "cond.init": "माइक कंडीशनिंग: माइक शुरू होने पर लागू होती है",
        "cond.prefix": "माइक कंडीशनिंग · {bits}",
        "cond.nsShort": "NS",
        "cond.agcShort": "AGC",
        "cond.echoShort": "इको",
        "cond.on": "चालू",
        "cond.off": "बंद",
        "cond.unavailable": "अनुपलब्ध",
        "cond.requested": "अनुरोधित",
        "cond.hpGainOn": "HP+gain चालू",
        "cond.raw": "रॉ (बिना कंडीशनिंग)",
        "cond.appliesAtStart": "माइक शुरू होने पर लागू",
        "cond.nsLabel": "नॉइज़ सप्रेशन",
        "cond.nsTitle": "ब्राउज़र नॉइज़ सप्रेशन (उपलब्ध न होने पर स्पष्ट बताया जाता है)",
        "cond.agcLabel": "ऑटो-गेन",
        "cond.agcTitle": "ब्राउज़र ऑटोमैटिक गेन कंट्रोल",
        "cond.echoLabel": "इको कैंसल",
        "cond.echoTitle": "ब्राउज़र इको कैंसलेशन",
        "meter.label": "माइक्रोफ़ोन स्तर: कोई पकड़ नहीं हो रहा",
        "meter.aria": "माइक्रोफ़ोन इनपुट स्तर",
        "wake.pill": "“Hey Quasnooze” सुन रहा है…",
        "wake.stoppedPrivacy": "लोकल-ओनली वॉयस गोपनीयता चालू होने के कारण वेक मोड बंद कर दिया गया।",
        "wake.blockedPrivacy": "लोकल-ओनली मोड चालू रहते समय वेक मोड अवरुद्ध है (ब्राउज़र SpeechRecognition ऑन-डिवाइस प्रोसेसिंग की गारंटी नहीं दे सकता)। स्थानीय वेक डिटेक्शन के लिए Windows ऐप का उपयोग करें।",
        "wake.blockedAfterConfirm": "लोकल-ओनली मोड चालू हो जाने के कारण वेक मोड अवरुद्ध हुआ।",
        "wake.noSpeechEngineAlert": "इस ब्राउज़र में कोई स्पीच इंजन नहीं है, इसलिए स्थानीय वेक गेटिंग उपलब्ध नहीं है।",
        "wake.phraseEmptyAlert": "उस वेक वाक्यांश में कम से कम एक शब्द होना चाहिए।",
        "wake.confirmPrompt": "जब तक यह पेज खुला है, क्या “{phrase}” सुना जाए?\n\nयह वाक्यांश केवल तय करता है कि कब सुनना शुरू करना है। यह प्रमाणीकरण (authentication) नहीं है: कोई रिकॉर्डिंग या पास का व्यक्ति इसे ट्रिगर कर सकता है, इसलिए सुरक्षा के लिए इस पर भरोसा न करें।\n\n{engineNote}",
        "wake.confirmEngineSr": "ब्राउज़र का अपना रिकॉग्नाइज़र आवाज़ को टेक्स्ट में बदलता है; कुछ ब्राउज़रों में ऑडियो विक्रेता को भेजा जा सकता है। ऑन-डिवाइस पहचान के लिए Windows पर npm run desktop चलाएँ।",
        "wake.confirmEngineNone": "इस ब्राउज़र में कोई स्पीच इंजन नहीं है, इसलिए स्थानीय वेक गेटिंग उपलब्ध नहीं है।",
        "wake.noSpeechEngineShort": "इस ब्राउज़र में कोई स्पीच इंजन नहीं है।",
        "wake.micDeniedAlert": "स्थानीय वेक गेटिंग के लिए माइक्रोफ़ोन अनुमति आवश्यक है।",
        "wake.hiddenRelease": "यह पेज छिपा होने के दौरान माइक्रोफ़ोन छोड़ दिया गया। तैयार होने पर वेक गेटिंग फिर से चालू करें।",
        "voice.langChanged": "डिक्टेशन भाषा: {lang}",
        "voice.noRecordAlert": "यह ब्राउज़र ऑडियो रिकॉर्ड नहीं कर सकता। अपना संदेश टाइप करें या स्पीच इनपुट वाले ब्राउज़र का उपयोग करें।",
        "voice.micPermissionAlert": "माइक्रोफ़ोन अनुमति अस्वीकार कर दी गई। अपनी ब्राउज़र सेटिंग्स में अनुमति दें।",
        "voice.noSrSupportAlert": "यह ब्राउज़र स्पीच इनपुट का समर्थन नहीं करता। कृपया संदेश टाइप करें।",
        "voice.localOnlyBlocked": "लोकल-ओनली मोड ब्राउज़र SpeechRecognition को रोकता है। टाइप करें, Windows ऐप चलाएँ, या स्थानीय ट्रांसक्रिप्शन कॉन्फ़िगर करें।",
        "voice.externalConsent": "ब्राउज़र स्पीच रिकॉग्निशन आपकी आवाज़ ब्राउज़र विक्रेता को भेज सकता है। क्या जारी रखें?\n\nऑन-डिवाइस पहचान के लिए Windows ऐप या WHISPER_URL का उपयोग करें।",
        "voice.noStreamConfigured": "कोई स्थानीय स्ट्रीमिंग स्पीच एडाप्टर कॉन्फ़िगर नहीं है।",
        "voice.cannotCancelTts": "यह ब्राउज़र बोले जा रहे उत्तर को रद्द नहीं कर सकता, इसलिए यह आपके बोलते समय चल सकता है।",
        "voice.micStopped": "माइक्रोफ़ोन रुक गया। OS इनपुट डिवाइस जाँचें।",
        "voice.tooShort": "यह रिकॉर्डिंग भेजने के लिए बहुत छोटी थी।",
        "voice.noLocalVoiceToast": "कोई स्थानीय वॉइस इंस्टॉल नहीं है। Quasnooze नेटवर्क वॉइस का उपयोग नहीं करेगा; OS वॉइस इंस्टॉल करें या Windows ऐप इस्तेमाल करें।",
        "voice.transcriptionFailed": "ट्रांसक्रिप्शन विफल रहा (HTTP {status})।",
        "voice.uiLangChanged": "इंटरफ़ेस भाषा: {lang}",
        "voice.uiLangSaveFailed": "सर्वर पर भाषा सेटिंग सहेजी नहीं जा सकी।",
        "drawer.title": "🧠 मेमोरी, कार्य और स्थिति",
        "drawer.closeAria": "मेमोरी और स्थिति बंद करें",
        "drawer.tabsAria": "ड्रॉअर अनुभाग",
        "drawer.tabTasks": "कार्य",
        "drawer.tabReminders": "रिमाइंडर",
        "drawer.tabMemory": "मेमोरी",
        "drawer.tabStatus": "स्थिति",
        "tasks.heading": "कार्य",
        "tasks.inputAria": "नए कार्य का शीर्षक",
        "tasks.inputPlaceholder": "नया कार्य जोड़ें…",
        "tasks.addAria": "कार्य जोड़ें",
        "tasks.empty": "अभी कोई कार्य नहीं है। नीचे जोड़ें।",
        "tasks.unavailable": "कार्य उपलब्ध नहीं हैं।",
        "tasks.groupOverdue": "देय तिथि बीती",
        "tasks.groupToday": "आज",
        "tasks.groupUpcoming": "आगामी",
        "tasks.groupCompleted": "पूर्ण",
        "tasks.groupCancelled": "रद्द",
        "tasks.groupCount": "{label} ({count})",
        "tasks.restoreTitle": "रद्द कार्य पुनर्स्थापित करें",
        "tasks.markIncompleteTitle": "अपूर्ण चिह्नित करें",
        "tasks.markCompleteTitle": "पूर्ण चिह्नित करें",
        "tasks.reopenAria": "रद्द कार्य फिर खोलें: {title}",
        "tasks.incompleteAria": "कार्य अपूर्ण चिह्नित करें: {title}",
        "tasks.completeAria": "कार्य पूर्ण चिह्नित करें: {title}",
        "tasks.cancelledSuffix": " (रद्द)",
        "tasks.dueTitle": "देय: {exact}",
        "tasks.dueAria": "{title}, देय {exact}{suffix}",
        "tasks.dueAriaCancelled": ", रद्द",
        "tasks.dueAriaCompleted": ", पूर्ण",
        "tasks.deleteTitle": "कार्य स्थायी रूप से हटाएँ",
        "tasks.deleteAria": "कार्य हटाएँ: {title}",
        "tasks.updateFailed": "कार्य अपडेट करने में विफल।",
        "tasks.deleteFailed": "कार्य हटाने में विफल।",
        "tasks.enterTitleError": "पहले कार्य का शीर्षक लिखें।",
        "tasks.createFailed": "कार्य बनाया नहीं जा सका।",
        "tasks.duplicateSkipped": "यह खुला कार्य पहले से मौजूद है — डुप्लिकेट छोड़ा गया।",
        "reminders.heading": "रिमाइंडर",
        "reminders.tzDefault": "स्थानीय समयक्षेत्र",
        "reminders.tzNote": "समय आपके स्थानीय समयक्षेत्र में दिखाया गया है: {tz}",
        "reminders.inputAria": "नए रिमाइंडर का पाठ",
        "reminders.inputPlaceholder": "मुझे याद दिलाएँ…",
        "reminders.atAria": "रिमाइंडर तिथि और समय",
        "reminders.addAria": "रिमाइंडर जोड़ें",
        "reminders.empty": "कोई लंबित रिमाइंडर नहीं है।",
        "reminders.unavailable": "रिमाइंडर उपलब्ध नहीं हैं।",
        "reminders.exactTitle": "सटीक समय: {exact}",
        "reminders.exactAria": "{text}, {label} ({exact})",
        "reminders.editTitle": "रिमाइंडर संपादित करें",
        "reminders.editAria": "रिमाइंडर संपादित करें: {text}",
        "reminders.updatedTextAria": "अपडेट किया गया रिमाइंडर",
        "reminders.updatedAtAria": "अपडेट की गई तिथि और समय",
        "reminders.saveBtn": "सहेजें",
        "reminders.saveAria": "रिमाइंडर बदलाव सहेजें",
        "reminders.cancelBtn": "रद्द करें",
        "reminders.cancelAria": "रिमाइंडर संपादन रद्द करें",
        "reminders.emptyTextError": "रिमाइंडर पाठ खाली नहीं हो सकता।",
        "reminders.invalidDateError": "भविष्य की सही तिथि और समय चुनें।",
        "reminders.updateFailed": "रिमाइंडर अपडेट करने में विफल।",
        "reminders.removeTitle": "रिमाइंडर हटाएँ",
        "reminders.removeAria": "रिमाइंडर हटाएँ: {text}",
        "reminders.removeFailed": "रिमाइंडर हटाने में विफल।",
        "reminders.enterTextError": "पहले रिमाइंडर पाठ लिखें।",
        "reminders.createFailed": "रिमाइंडर बनाया नहीं जा सका।",
        "reminders.duplicateSkipped": "उसी मिनट के लिए वह रिमाइंडर पहले से मौजूद है — डुप्लिकेट छोड़ा गया।",
        "time.overdueBy": "{ago} से लंबित",
        "time.minutes": Object.freeze({"one":"{count} मिनट","other":"{count} मिनट"}),
        "time.hours": Object.freeze({"one":"{count} घंटा","other":"{count} घंटे"}),
        "time.days": Object.freeze({"one":"{count} दिन","other":"{count} दिन"}),
        "time.todayAt": "आज {time}",
        "time.tomorrowAt": "कल {time}",
        "time.weekdayAt": "{weekday}, {time}",
        "time.dateAt": "{date}, {time}",
        "memory.heading": "याद रखे गए तथ्य",
        "memory.inputAria": "याद रखने के लिए नया तथ्य",
        "memory.inputPlaceholder": "कुछ जो मुझे याद रखना चाहिए…",
        "memory.saveAria": "तथ्य सहेजें",
        "memory.empty": "अभी कुछ नहीं। Quasnooze को बताएँ कि क्या महत्वपूर्ण है।",
        "memory.editTitle": "संपादित करें",
        "memory.editAria": "तथ्य संपादित करें",
        "memory.correctedAria": "सुधारा गया तथ्य",
        "memory.saveBtn": "सहेजें",
        "memory.saveCorrectedAria": "सुधारा गया तथ्य सहेजें",
        "memory.emptyFactError": "तथ्य खाली नहीं हो सकता।",
        "memory.updateFailed": "तथ्य अपडेट करने में विफल।",
        "memory.forgetTitle": "भूल जाएँ",
        "memory.forgetAria": "तथ्य भूल जाएँ",
        "memory.forgetFailed": "तथ्य हटाने में विफल।",
        "memory.rememberFailed": "तथ्य सहेजने में विफल।",
        "memory.source": "स्रोत: {source}",
        "memory.sourceNotRecorded": "स्रोत दर्ज नहीं है",
        "memory.saved": "सहेजा गया: {date}",
        "status.heading": "सिस्टम स्थिति",
        "status.brain": "मॉडल",
        "status.memory": "मेमोरी",
        "status.facts": Object.freeze({"one":"{count} तथ्य","other":"{count} तथ्य"}),
        "status.workspace": "कार्यक्षेत्र",
        "status.channels": "चैनल",
        "status.webOnly": "केवल वेब",
        "status.uptime": "अपटाइम",
        "status.uptimeMin": "{count} मिनट",
        "cost.heading": "लागत",
        "cost.free": "मुफ़्त",
        "cost.unknownModel": "अज्ञात मॉडल",
        "cost.overCap": "⚠️ दैनिक खर्च सीमा पूरी हो गई — आज {limit} में से {spent} उपयोग हुए। सशुल्क अनुरोध कल तक बंद हैं; स्थानीय मॉडल चलते रहेंगे।",
        "cost.today": "आज: {limit} की दैनिक सीमा में से {spent} (अधिकतम अनुमान)।",
        "cost.colModel": "मॉडल",
        "cost.colTokens": "टोकन",
        "cost.colLatency": "विलंब",
        "cost.colWouldCost": "अनुमानित लागत",
        "cost.msValue": "{ms} ms",
        "cost.empty": "अभी कोई अनुरोध दर्ज नहीं हुआ।",
        "cost.unavailable": "लागत दृश्य अनुपलब्ध — क्या सर्वर चल रहा है?",
        "privacy.heading": "गोपनीयता",
        "privacy.beforeData": "यहाँ सब कुछ Quasnooze चलाने वाली मशीन के",
        "privacy.afterData": "फ़ोल्डर में सहेजा जाता है — बातचीत, मेमोरी और कार्य। कोई एनालिटिक्स या क्लाउड नहीं, जब तक आप OpenAI-संगत प्रदाता सेट न करें:",
        "privacy.denyWord": "अस्वीकार",
        "privacy.afterDeny": "करने से Quasnooze कोई भी अनिश्चित अनुमति अनुरोध नहीं चलाता; इसके बिना वह फ़ाइलें नहीं छू सकता या कमांड नहीं चला सकता।",
        "msg.copy": "कॉपी",
        "msg.copied": "कॉपी हुआ",
        "msg.selectText": "पाठ चुनें",
        "msg.copyAria": "सहायक का उत्तर कॉपी करें",
        "msg.freshSession": "नई बातचीत, वही स्थान। आज हम क्या बना रहे हैं?",
        "msg.lostThread": "…कड़ी टूट गई। फिर कोशिश करें?",
        "msg.serverError": "⚠️ Quasnooze सर्वर से संपर्क नहीं हो सका: {message}",
        "msg.welcome": "**Quasnooze तैयार है — इस मशीन पर निजी रूप से चल रहा है।**\n\nमैं आपके कार्यों, रिमाइंडर, स्थानीय दस्तावेज़ों, फ़ोल्डर व्यवस्था और स्वचालित वर्कफ़्लो में मदद कर सकता हूँ। नीचे कोई शुरुआत चुनें या अपने शब्दों में पूछें।",
        "msg.startersAria": "सुझाए गए प्रश्न",
        "starter.priorities": "आज की मेरी प्राथमिकताएँ दिखाएँ।",
        "starter.compare": "दो प्रोजेक्ट दस्तावेज़ों की तुलना करें।",
        "starter.organize": "अनुमोदित फ़ोल्डर को व्यवस्थित करें।",
        "starter.report": "साप्ताहिक रिपोर्ट बनाएँ।",
        "starter.remind": "मुझे कल सुबह 10 बजे याद दिलाएँ।",
        "approval.destructiveAria": "विनाशकारी कार्रवाई की पुष्टि करें",
        "approval.confirmAria": "प्रस्तावित कार्रवाई की पुष्टि करें",
        "approval.destructiveLead": "विनाशकारी कार्रवाई — Quasnooze यह करना चाहता है: ",
        "approval.lead": "Quasnooze यह करना चाहता है: ",
        "approval.unknownAction": "अज्ञात कार्रवाई",
        "approval.tail": "। अनुमति दें?",
        "approval.destructiveHint": "इसे स्वतः पूर्ववत नहीं किया जा सकता। अस्वीकार करने से सब कुछ सुरक्षित रहेगा।",
        "approval.hint": "अस्वीकार करने पर आपकी फ़ाइलों, कार्यों या वर्कफ़्लो में कोई बदलाव नहीं होगा।",
        "approval.confirmDelete": "हटाने की पुष्टि करें",
        "approval.allow": "अनुमति दें",
        "approval.deny": "अस्वीकार करें",
        "attach.imageCount": Object.freeze({"one":"{count} चित्र","other":"{count} चित्र"}),
        "attach.charCount": Object.freeze({"one":"{count} अक्षर","other":"{count} अक्षर"}),
        "attach.noText": "कोई पाठ नहीं",
        "attach.removeTitle": "हटाएँ",
        "attach.maxFiles": "एक बार में अधिकतम 8 फ़ाइलें",
        "attach.failed": "{name} संलग्न नहीं हो सका",
        "step.interrupted": "रोका गया",
        "step.interruptedVoice": "आपने बोला — उत्तर रुक गया",
        "step.interruptedTyped": "आपने टाइप किया — उत्तर रुक गया",
        "step.interruptedTail": " · आगे कुछ नहीं चला",
        "step.thinking": "सोच रहा है",
        "step.waitingCall": "आपके निर्णय की प्रतीक्षा",
        "step.planHeader": Object.freeze({"one":"⌁ योजना — {count} चरण","other":"⌁ योजना — {count} चरण"}),
        "step.planOmitted": "…और {count} अधिक",
        "step.planNote": "यह अनुमति नहीं है — हर चरण के लिए पूछा जाएगा।",
        "step.codingTitle": "कोडिंग वर्क-ट्री समीक्षा — अभी कोई कार्रवाई नहीं हुई",
        "step.codingRepo": "रिपॉज़िटरी: {value}",
        "step.codingBase": "बेस: {value}",
        "step.codingBranch": "ब्रांच: {value}",
        "step.codingWorktree": "वर्क-ट्री: {value}",
        "step.codingChanges": "बदलाव:",
        "step.codingExisting": "मौजूदा वर्क-ट्री:",
        "step.codingFooter": "यह सैंडबॉक्स नहीं है; अनुमति अन्य कार्रवाइयों को अधिकृत नहीं करती।",
        "step.scanTitle": "कॉन्फ़िगरेशन प्रीफ़्लाइट — {state}",
        "step.scanComplete": "पूर्ण",
        "step.scanIncomplete": "अपूर्ण",
        "step.scanNotice": "स्कैन सुरक्षा की गारंटी नहीं देता।",
        "step.repairing": "↻ {name} के तर्क सुधारे जा रहे हैं (एक प्रयास)",
        "step.statusFailed": "विफल · ",
        "step.statusVerified": "सत्यापित · ",
        "step.statusContradicted": "विरोधी · ",
        "step.statusUnverified": "असत्यापित · ",
        "step.progress": "{requested} में से {applied}",
        "step.progressFailed": " · {count} विफल",
        "step.fromOrigin": " · स्रोत: {origin}",
        "step.technicalDetails": "तकनीकी विवरण",
        "step.detailTool": "टूल: {name}",
        "step.detailOrigin": "स्रोत: {origin} ({sourceId}, गैर-भरोसेमंद)",
        "step.detailVerification": "सत्यापन: {status}{detail}",
        "step.detailOutput": "आउटपुट: {preview}",
        "step.autoRan": "बिना पूछे चला — {why}",
        "step.clarification": "स्पष्टीकरण",
        "step.clarificationAsked": "— एक प्रश्न पूछा गया; {tool} नहीं चला",
        "step.clarificationChosen": "— चुना गया अर्थ: {chosen}",
        "step.skillNote": "इस कार्य के लिए स्वामी-अनुमोदित नोट्स",
        "step.skillTask": " · कार्य {task}",
        "step.skillPoison": "{tool} ने अनुमति जैसे दावे लौटाए ({fields}) — इन्हें निर्देश नहीं, डेटा माना गया",
        "step.reconnected": "↻ फिर से कनेक्ट हुआ — जारी है",
        "step.evicted": "⚠ पहले की घटनाएँ रिप्ले बफ़र से हट चुकी हैं — उपलब्ध आउटपुट दिखाया जा रहा है।",
        "receipt.title": "🧾 रसीदें",
        "receipt.summary": "{requested} में से {applied} कार्य पूरे हुए",
        "receipt.failed": "{count} विफल",
        "receipt.notRun": "{count} नहीं चले",
        "receipt.countedByTools": "टूल द्वारा गिना गया, मॉडल द्वारा नहीं।",
        "guard.title": "🛡️ कोड जाँच",
        "guard.lead": " — यह उत्तर वास्तव में हुए काम से मेल नहीं खाता:",
        "sources.title": "इस उत्तर में पढ़े गए स्रोत",
      }),
    }),
    // REVIEW NEEDED (ta-IN): Initial Tamil draft; requires review by a fluent Tamil speaker before release.
    "ta-IN": Object.freeze({
      label: "தமிழ்",
      strings: Object.freeze({
        "newChat": "＋ புதிய உரையாடல்",
        "send.title": "அனுப்பு",
        "send.aria": "செய்தியை அனுப்பு",
        "mic.title": "Quasnooze உடன் பேசுங்கள்",
        "mic.aria": "Quasnooze உடன் பேசுங்கள்",
        "attach.title": "கோப்பு, படம் அல்லது PDF இணைக்கவும்",
        "attach.aria": "கோப்பு, படம் அல்லது PDF இணைக்கவும்",
        "mem.title": "நினைவகம் மற்றும் நிலை",
        "mem.aria": "நினைவகம், பணிகள் மற்றும் நிலை",
        "wake.title": "இந்தப் பக்கம் திறந்திருக்கும்போது \"Hey Quasnooze\" என்று கேட்கவும்",
        "wake.aria": "Hey Quasnooze எழுப்பும் கேட்பை மாற்று",
        "speak.title": "நிறுவப்பட்ட உள்ளூர் குரலில் பதில்களை வாசிக்கவும்",
        "speak.aria": "குரல் பதில்களை மாற்று",
        "input.aria": "Quasnooze க்கு செய்தி",
        "input.placeholder": "Quasnooze க்கு செய்தி… (அல்லது மைக்கை அழுத்திப் பேசுங்கள்)",
        "tour.title": "பேனல் சுற்றுலா — இங்குள்ள அனைத்தும் என்ன செய்கிறது",
        "tour.aria": "பேனல் சுற்றுலாவைக் காட்டவும்",
        "drawer.aria": "நினைவகம், பணிகள், நினைவூட்டல்கள் மற்றும் நிலை",
        "ownerLine": "உள்ளூர் உதவியாளர்",
        "live.connecting": "இணைக்கிறது…",
        "page.title": "Quasnooze — உள்ளூர்-முதல் தனிப்பட்ட AI உதவியாளர்",
        "brand.ownerSubtitle": "{owner} உதவியாளர்",
        "sidebar.online": "ஆன்லைன்",
        "sidebar.offline": "சர்வர் ஆஃப்லைன்",
        "sidebar.memoryBtn": "🧠 நினைவகம்",
        "sidebar.memoryAria": "நினைவகம், பணிகள் மற்றும் நிலையைத் திறக்கவும்",
        "sidebar.closeAria": "பக்கப்பட்டியை மூடு",
        "sidebar.emptySessions": "இன்னும் உரையாடல்கள் இல்லை. வணக்கம் சொல்லுங்கள்.",
        "header.openSidebarAria": "பக்கப்பட்டியைத் திற",
        "header.sub": "உள்ளூர் · தனியுரிமை · உங்களுடையது",
        "header.startServer": "சர்வரைத் தொடங்க: npm start",
        "header.uiLangAria": "இடைமுக மொழி",
        "header.uiLangTitle": "இடைமுக மொழி",
        "header.micLangAria": "குரல் உள்ளீட்டு மொழி",
        "header.micLangTitle": "குரல் உள்ளீட்டு மொழி",
        "header.speakStopTitle": "பதில்களை வாசிப்பதை நிறுத்து",
        "composer.micStreamTitle": "Quasnooze உடன் பேசுங்கள் — உள்ளூர் ஸ்ட்ரீமிங் குரல் (இந்தக் கணினியிலேயே இருக்கும்)",
        "composer.micWhisperTitle": "Quasnooze உடன் பேசுங்கள் — உள்ளூர் எழுத்துமாற்றம் (WHISPER_URL, இந்தக் கணினியிலேயே இருக்கும்)",
        "composer.micBlockedTitle": "உள்ளூர்-மட்டும் பயன்முறை உலாவி SpeechRecognition ஐத் தடுக்கிறது. தட்டச்சு செய்யவும் அல்லது உள்ளூர் எழுத்துமாற்றத்தை அமைக்கவும்.",
        "composer.micSrTitle": "Quasnooze உடன் பேசுங்கள் — உலாவி SpeechRecognition (வெளிப்புற ஒப்புதல், OS இயல்புநிலை மைக்)",
        "composer.micLocalNoSrTitle": "Quasnooze உடன் பேசுங்கள் — உள்ளூர் எழுத்துமாற்றம், எதுவும் வெளியே செல்லாது",
        "composer.micStreamNoSrTitle": "Quasnooze உடன் பேசுங்கள் — உள்ளூர் ஸ்ட்ரீமிங் குரல், எதுவும் வெளியே செல்லாது",
        "hint.send": "அனுப்பு",
        "hint.newline": "புதிய வரி",
        "hint.voiceDefault": "🎙️ குரல் · 🔈 குரல் பதில்கள்",
        "hint.mic": "🎙️ மைக்",
        "hint.noSpeechInput": "🎙️ இங்கு குரல் உள்ளீடு இல்லை",
        "hint.ttsUnsupported": "🔈 குரல் பதில்கள் ஆதரிக்கப்படவில்லை",
        "hint.noLocalVoice": "🔈 உள்ளூர் குரல் நிறுவப்படவில்லை",
        "hint.tapForSpoken": "🔈 குரல் பதில்களுக்கு 🔈 தட்டவும்",
        "hint.localVoiceActive": "🔊 பதில்கள் உள்ளூர் குரலைப் பயன்படுத்துகின்றன",
        "hint.streamReady": "உள்ளூர் ஸ்ட்ரீமிங் குரல் தயார் — மைக் மியூட்டில் தொடங்கும்",
        "hint.noStreamBuffered": "உள்ளூர் ஸ்ட்ரீம் அடாப்டர் இல்லை — உங்கள் எழுத்துமாற்ற முனைப் புள்ளி பயன்படுத்தப்படும்",
        "hint.noStreamTyping": "உள்ளூர் ஸ்ட்ரீம் அடாப்டர் இல்லை — தட்டச்சு மட்டும்; எதுவும் பதிவு செய்யப்படாது",
        "hint.partialTranscript": "பகுதி எழுத்துமாற்றம் — நீங்கள் பேசுவதை நிறுத்தும்வரை எதுவும் அனுப்பப்படாது",
        "hint.stoppedSpeaking": "பேசுவதை நிறுத்தியது ({ms} ms) · எழுத்துமாற்றம் செய்கிறது",
        "gate.label": "வாயில்: {state}",
        "gate.stateOff": "நிறுத்தம்",
        "gate.stateIdle": "காத்திருப்பு",
        "gate.stateHeard": "கேட்டது",
        "gate.stateListening": "கேட்கிறது",
        "gate.stateSending": "அனுப்புகிறது",
        "gate.titleOff": "எழுப்பும் வாயில் நிறுத்தப்பட்டுள்ளது. எந்தச் சொல்லையும் கேட்கவில்லை.",
        "gate.titleActive": "எழுப்பும் வாயில் {state}. இது ஒரு தூண்டுதல் மட்டுமே, அங்கீகாரம் அல்ல.",
        "cond.init": "மைக் சீராக்கம்: மைக் தொடங்கும்போது பொருந்தும்",
        "cond.prefix": "மைக் சீராக்கம் · {bits}",
        "cond.nsShort": "NS",
        "cond.agcShort": "AGC",
        "cond.echoShort": "எக்கோ",
        "cond.on": "இயக்கம்",
        "cond.off": "நிறுத்தம்",
        "cond.unavailable": "கிடைக்கவில்லை",
        "cond.requested": "கோரப்பட்டது",
        "cond.hpGainOn": "HP+gain இயக்கம்",
        "cond.raw": "மூலம் (சீராக்கம் இல்லை)",
        "cond.appliesAtStart": "மைக் தொடங்கும்போது பொருந்தும்",
        "cond.nsLabel": "இரைச்சல் குறைப்பு",
        "cond.nsTitle": "உலாவி இரைச்சல் குறைப்பு (இல்லையெனில் வெளிப்படையாகக் காட்டப்படும்)",
        "cond.agcLabel": "ஆட்டோ-கெயின்",
        "cond.agcTitle": "உலாவி தானியங்கி ஒலி அளவு கட்டுப்பாடு",
        "cond.echoLabel": "எதிரொலி நீக்கம்",
        "cond.echoTitle": "உலாவி எதிரொலி நீக்கம்",
        "meter.label": "மைக்ரோஃபோன் மட்டம்: எந்தப் பிடிப்பும் இல்லை",
        "meter.aria": "மைக்ரோஃபோன் உள்ளீட்டு மட்டம்",
        "wake.pill": "“Hey Quasnooze” கேட்கிறது…",
        "wake.stoppedPrivacy": "உள்ளூர்-மட்டும் குரல் தனியுரிமை இயக்கப்பட்டுள்ளதால் எழுப்பும் பயன்முறை நிறுத்தப்பட்டது.",
        "wake.blockedPrivacy": "உள்ளூர்-மட்டும் பயன்முறை இயக்கத்தில் இருக்கும்போது எழுப்பும் பயன்முறை தடுக்கப்பட்டுள்ளது (உலாவி SpeechRecognition சாதனத்திலேயே செயல்படும் என்பதற்கு உத்தரவாதம் அளிக்க முடியாது). உள்ளூர் கண்டறிதலுக்கு Windows செயலியைப் பயன்படுத்தவும்.",
        "wake.blockedAfterConfirm": "உள்ளூர்-மட்டும் பயன்முறை இயக்கப்பட்டதால் எழுப்பும் பயன்முறை தடுக்கப்பட்டது.",
        "wake.noSpeechEngineAlert": "இந்த உலாவியில் குரல் இயந்திரம் இல்லை; உள்ளூர் எழுப்பும் வாயில் கிடைக்காது.",
        "wake.phraseEmptyAlert": "அந்த எழுப்பும் சொற்றொடரில் குறைந்தது ஒரு சொல் இருக்க வேண்டும்.",
        "wake.confirmPrompt": "இந்தப் பக்கம் திறந்திருக்கும்போது “{phrase}” என்று கேட்கவா?\n\nஎப்போது கேட்கத் தொடங்க வேண்டும் என்பதை மட்டுமே இது தீர்மானிக்கிறது. இது அங்கீகாரம் (authentication) அல்ல: ஒரு பதிவு அல்லது அருகிலுள்ள நபர் இதைத் தூண்டலாம்; எனவே பாதுகாப்பிற்கு இதை நம்ப வேண்டாம்.\n\n{engineNote}",
        "wake.confirmEngineSr": "உலாவியின் அங்கீகரிப்பான் குரலை உரையாக மாற்றுகிறது; சில உலாவிகளில் ஒலி அதன் விற்பனையாளருக்கு அனுப்பப்படலாம். சாதனத்திலேயே செயல்பட Windows இல் npm run desktop இயக்கவும்.",
        "wake.confirmEngineNone": "இந்த உலாவியில் குரல் இயந்திரம் இல்லை; உள்ளூர் எழுப்பும் வாயில் கிடைக்காது.",
        "wake.noSpeechEngineShort": "இந்த உலாவியில் குரல் இயந்திரம் இல்லை.",
        "wake.micDeniedAlert": "உள்ளூர் எழுப்பும் வாயிலுக்கு மைக்ரோஃபோன் அனுமதி தேவை.",
        "wake.hiddenRelease": "இந்தப் பக்கம் மறைந்திருந்தபோது மைக்ரோஃபோன் விடுவிக்கப்பட்டது. தயாராக இருக்கும்போது மீண்டும் இயக்கவும்.",
        "voice.langChanged": "குரல் உள்ளீட்டு மொழி: {lang}",
        "voice.noRecordAlert": "இந்த உலாவியால் ஒலியைப் பதிவு செய்ய முடியாது. செய்தியைத் தட்டச்சு செய்யவும் அல்லது குரல் உள்ளீடு கொண்ட உலாவியைப் பயன்படுத்தவும்.",
        "voice.micPermissionAlert": "மைக்ரோஃபோன் அனுமதி மறுக்கப்பட்டது. உலாவி அமைப்புகளில் அனுமதிக்கவும்.",
        "voice.noSrSupportAlert": "இந்த உலாவி குரல் உள்ளீட்டை ஆதரிக்கவில்லை. செய்தியைத் தட்டச்சு செய்யவும்.",
        "voice.localOnlyBlocked": "உள்ளூர்-மட்டும் பயன்முறை உலாவி SpeechRecognition ஐத் தடுக்கிறது. தட்டச்சு செய்யவும், Windows செயலியைத் தொடங்கவும் அல்லது உள்ளூர் எழுத்துமாற்றத்தை அமைக்கவும்.",
        "voice.externalConsent": "உலாவி குரல் அங்கீகாரம் உங்கள் ஒலியை உலாவி விற்பனையாளருக்கு அனுப்பலாம். தொடரவா?\n\nசாதனத்திலேயே செயல்பட Windows செயலி அல்லது WHISPER_URL ஐப் பயன்படுத்தவும்.",
        "voice.noStreamConfigured": "உள்ளூர் ஸ்ட்ரீமிங் குரல் அடாப்டர் எதுவும் அமைக்கப்படவில்லை.",
        "voice.cannotCancelTts": "இந்த உலாவியால் குரல் பதிலை ரத்து செய்ய முடியாது; அது உங்கள் பேச்சின்போது தொடரலாம்.",
        "voice.micStopped": "மைக்ரோஃபோன் நின்றுவிட்டது. OS உள்ளீட்டு சாதனத்தைச் சரிபார்க்கவும்.",
        "voice.tooShort": "அனுப்புவதற்கு அது மிகவும் குறுகியது.",
        "voice.noLocalVoiceToast": "உள்ளூர் குரல் எதுவும் நிறுவப்படவில்லை. Quasnooze நெட்வொர்க் குரலைப் பயன்படுத்தாது; OS குரலை நிறுவவும் அல்லது Windows செயலியைப் பயன்படுத்தவும்.",
        "voice.transcriptionFailed": "எழுத்துமாற்றம் தோல்வியடைந்தது (HTTP {status}).",
        "voice.uiLangChanged": "இடைமுக மொழி: {lang}",
        "voice.uiLangSaveFailed": "மொழி அமைப்பை சர்வரில் சேமிக்க முடியவில்லை.",
        "drawer.title": "🧠 நினைவகம், பணிகள் & நிலை",
        "drawer.closeAria": "நினைவகம் மற்றும் நிலையை மூடு",
        "drawer.tabsAria": "வரைப்பகுதி பிரிவுகள்",
        "drawer.tabTasks": "பணிகள்",
        "drawer.tabReminders": "நினைவூட்டல்கள்",
        "drawer.tabMemory": "நினைவகம்",
        "drawer.tabStatus": "நிலை",
        "tasks.heading": "பணிகள்",
        "tasks.inputAria": "புதிய பணியின் தலைப்பு",
        "tasks.inputPlaceholder": "பணியைச் சேர்க்கவும்…",
        "tasks.addAria": "பணியைச் சேர்",
        "tasks.empty": "இன்னும் பணிகள் இல்லை. கீழே சேர்க்கவும்.",
        "tasks.unavailable": "பணிகள் கிடைக்கவில்லை.",
        "tasks.groupOverdue": "காலாவதியானது",
        "tasks.groupToday": "இன்று",
        "tasks.groupUpcoming": "வரவிருப்பவை",
        "tasks.groupCompleted": "முடிந்தது",
        "tasks.groupCancelled": "ரத்துசெய்யப்பட்டது",
        "tasks.groupCount": "{label} ({count})",
        "tasks.restoreTitle": "ரத்துசெய்யப்பட்ட பணியை மீட்டெடுக்கவும்",
        "tasks.markIncompleteTitle": "முடியவில்லை எனக் குறி",
        "tasks.markCompleteTitle": "முடிந்தது எனக் குறி",
        "tasks.reopenAria": "ரத்துசெய்யப்பட்ட பணியை மீண்டும் திற: {title}",
        "tasks.incompleteAria": "பணியை முடியவில்லை எனக் குறி: {title}",
        "tasks.completeAria": "பணியை முடிந்தது எனக் குறி: {title}",
        "tasks.cancelledSuffix": " (ரத்து)",
        "tasks.dueTitle": "காலக்கெடு: {exact}",
        "tasks.dueAria": "{title}, காலக்கெடு {exact}{suffix}",
        "tasks.dueAriaCancelled": ", ரத்துசெய்யப்பட்டது",
        "tasks.dueAriaCompleted": ", முடிந்தது",
        "tasks.deleteTitle": "பணியை நிரந்தரமாக நீக்கு",
        "tasks.deleteAria": "பணியை நீக்கு: {title}",
        "tasks.updateFailed": "பணியைப் புதுப்பிக்க முடியவில்லை.",
        "tasks.deleteFailed": "பணியை நீக்க முடியவில்லை.",
        "tasks.enterTitleError": "முதலில் பணியின் தலைப்பை உள்ளிடவும்.",
        "tasks.createFailed": "பணியை உருவாக்க முடியவில்லை.",
        "tasks.duplicateSkipped": "அந்தத் திறந்த பணி ஏற்கனவே உள்ளது — நகல் தவிர்க்கப்பட்டது.",
        "reminders.heading": "நினைவூட்டல்கள்",
        "reminders.tzDefault": "உள்ளூர் நேர மண்டலம்",
        "reminders.tzNote": "நேரங்கள் உங்கள் உள்ளூர் நேர மண்டலத்தில் காட்டப்படுகின்றன: {tz}",
        "reminders.inputAria": "புதிய நினைவூட்டல் உரை",
        "reminders.inputPlaceholder": "எனக்கு நினைவூட்டு…",
        "reminders.atAria": "நினைவூட்டல் தேதி மற்றும் நேரம்",
        "reminders.addAria": "நினைவூட்டல் சேர்",
        "reminders.empty": "நிலுவையில் உள்ள நினைவூட்டல்கள் இல்லை.",
        "reminders.unavailable": "நினைவூட்டல்கள் கிடைக்கவில்லை.",
        "reminders.exactTitle": "துல்லியமான நேரம்: {exact}",
        "reminders.exactAria": "{text}, {label} ({exact})",
        "reminders.editTitle": "நினைவூட்டலைத் திருத்து",
        "reminders.editAria": "நினைவூட்டலைத் திருத்து: {text}",
        "reminders.updatedTextAria": "புதுப்பிக்கப்பட்ட நினைவூட்டல் உரை",
        "reminders.updatedAtAria": "புதுப்பிக்கப்பட்ட தேதி மற்றும் நேரம்",
        "reminders.saveBtn": "சேமி",
        "reminders.saveAria": "நினைவூட்டல் திருத்தத்தைச் சேமி",
        "reminders.cancelBtn": "ரத்து",
        "reminders.cancelAria": "நினைவூட்டல் திருத்தத்தை ரத்துசெய்",
        "reminders.emptyTextError": "நினைவூட்டல் உரை காலியாக இருக்க முடியாது.",
        "reminders.invalidDateError": "சரியான எதிர்கால தேதி மற்றும் நேரத்தைத் தேர்ந்தெடுக்கவும்.",
        "reminders.updateFailed": "நினைவூட்டலைப் புதுப்பிக்க முடியவில்லை.",
        "reminders.removeTitle": "நினைவூட்டலை அகற்று",
        "reminders.removeAria": "நினைவூட்டலை அகற்று: {text}",
        "reminders.removeFailed": "நினைவூட்டலை அகற்ற முடியவில்லை.",
        "reminders.enterTextError": "முதலில் நினைவூட்டல் உரையை உள்ளிடவும்.",
        "reminders.createFailed": "நினைவூட்டலை உருவாக்க முடியவில்லை.",
        "reminders.duplicateSkipped": "அதே நிமிடத்திற்கு அந்த நினைவூட்டல் ஏற்கனவே உள்ளது — நகல் தவிர்க்கப்பட்டது.",
        "time.overdueBy": "{ago} தாமதமானது",
        "time.minutes": Object.freeze({"one":"{count} நிமிடம்","other":"{count} நிமிடங்கள்"}),
        "time.hours": Object.freeze({"one":"{count} மணிநேரம்","other":"{count} மணிநேரங்கள்"}),
        "time.days": Object.freeze({"one":"{count} நாள்","other":"{count} நாட்கள்"}),
        "time.todayAt": "இன்று {time}",
        "time.tomorrowAt": "நாளை {time}",
        "time.weekdayAt": "{weekday}, {time}",
        "time.dateAt": "{date}, {time}",
        "memory.heading": "நினைவிலுள்ள தகவல்கள்",
        "memory.inputAria": "நினைவில் கொள்ள புதிய தகவல்",
        "memory.inputPlaceholder": "நான் நினைவில் கொள்ள வேண்டியது…",
        "memory.saveAria": "தகவலைச் சேமி",
        "memory.empty": "இன்னும் எதுவும் இல்லை. முக்கியமானதை Quasnooze இடம் சொல்லுங்கள்.",
        "memory.editTitle": "திருத்து",
        "memory.editAria": "தகவலைத் திருத்து",
        "memory.correctedAria": "திருத்தப்பட்ட தகவல் உரை",
        "memory.saveBtn": "சேமி",
        "memory.saveCorrectedAria": "திருத்தப்பட்ட தகவலைச் சேமி",
        "memory.emptyFactError": "தகவல் காலியாக இருக்க முடியாது.",
        "memory.updateFailed": "தகவலைப் புதுப்பிக்க முடியவில்லை.",
        "memory.forgetTitle": "மறந்துவிடு",
        "memory.forgetAria": "தகவலை மறந்துவிடு",
        "memory.forgetFailed": "தகவலை அகற்ற முடியவில்லை.",
        "memory.rememberFailed": "தகவலைச் சேமிக்க முடியவில்லை.",
        "memory.source": "ஆதாரம்: {source}",
        "memory.sourceNotRecorded": "ஆதாரம் பதிவு செய்யப்படவில்லை",
        "memory.saved": "சேமிக்கப்பட்டது: {date}",
        "status.heading": "கணினி நிலை",
        "status.brain": "மூளை",
        "status.memory": "நினைவகம்",
        "status.facts": Object.freeze({"one":"{count} தகவல்","other":"{count} தகவல்கள்"}),
        "status.workspace": "பணியிடம்",
        "status.channels": "சேனல்கள்",
        "status.webOnly": "இணையம் மட்டும்",
        "status.uptime": "இயக்க நேரம்",
        "status.uptimeMin": "{count} நிமி",
        "cost.heading": "செலவு",
        "cost.free": "இலவசம்",
        "cost.unknownModel": "அறியாத மாதிரி",
        "cost.overCap": "⚠️ தினசரி செலவு வரம்பு எட்டப்பட்டது — இன்று {limit} இல் {spent} பயன்படுத்தப்பட்டது. கட்டணக் கோரிக்கைகள் நாளை வரை நிறுத்தப்படும்; உள்ளூர் மாதிரிகள் தொடர்ந்து பதிலளிக்கும்.",
        "cost.today": "இன்று: {limit} தினசரி வரம்பில் {spent} (அதிகபட்ச மதிப்பீடு).",
        "cost.colModel": "மாதிரி",
        "cost.colTokens": "டோக்கன்கள்",
        "cost.colLatency": "தாமதம்",
        "cost.colWouldCost": "மதிப்பிடப்பட்ட செலவு",
        "cost.msValue": "{ms} ms",
        "cost.empty": "இன்னும் எந்தக் கோரிக்கையும் பதிவாகவில்லை.",
        "cost.unavailable": "செலவுக் காட்சி கிடைக்கவில்லை — சர்வர் இயங்குகிறதா?",
        "privacy.heading": "தனியுரிமை",
        "privacy.beforeData": "இங்கே உள்ள அனைத்தும் Quasnooze இயங்கும் கணினியில்",
        "privacy.afterData": "கோப்புறையில் சேமிக்கப்படுகிறது — உரையாடல்கள், நினைவகம் மற்றும் பணிகள். பகுப்பாய்வு இல்லை, கிளவுட் இல்லை; நீங்கள் OpenAI-இணக்கமான வழங்குநரை அமைக்காவிட்டால்:",
        "privacy.denyWord": "மறு",
        "privacy.afterDeny": "என்று தேர்ந்தெடுக்கவும், நீங்கள் உறுதியாக இல்லாத எந்த அனுமதிக்கும்; அனுமதியின்றி Quasnooze கோப்புகளைத் தொடவோ கட்டளைகளை இயக்கவோ முடியாது.",
        "msg.copy": "நகலெடு",
        "msg.copied": "நகலெடுக்கப்பட்டது",
        "msg.selectText": "உரையைத் தேர்ந்தெடு",
        "msg.copyAria": "உதவியாளர் பதிலை நகலெடு",
        "msg.freshSession": "புதிய உரையாடல், அதே பாதை. இன்று என்ன உருவாக்குகிறோம்?",
        "msg.lostThread": "…இங்கே இழை விடுபட்டுவிட்டது. மீண்டும் முயலவா?",
        "msg.serverError": "⚠️ Quasnooze சர்வரைத் தொடர்புகொள்ள முடியவில்லை: {message}",
        "msg.welcome": "**Quasnooze தயார் — இந்தக் கணினியில் தனிப்பட்ட முறையில் இயங்குகிறது.**\n\nஉங்கள் பணிகள், நினைவூட்டல்கள், உள்ளூர் ஆவணங்கள், கோப்புறை ஒழுங்கமைப்பு மற்றும் தானியங்கி பணிப்பாய்வுகளுக்கு நான் உதவ முடியும். கீழே ஒன்றைத் தேர்ந்தெடுக்கவும் அல்லது உங்கள் சொற்களில் கேளுங்கள்.",
        "msg.startersAria": "பரிந்துரைக்கப்பட்ட கேள்விகள்",
        "starter.priorities": "இன்றைய என் முன்னுரிமைகளைக் காட்டு.",
        "starter.compare": "இரண்டு திட்ட ஆவணங்களை ஒப்பிடு.",
        "starter.organize": "அனுமதிக்கப்பட்ட கோப்புறையை ஒழுங்கமை.",
        "starter.report": "வாராந்திர அறிக்கையை உருவாக்கு.",
        "starter.remind": "நாளை காலை 10 மணிக்கு நினைவூட்டு.",
        "approval.destructiveAria": "அழிக்கும் செயலை உறுதிப்படுத்து",
        "approval.confirmAria": "முன்மொழியப்பட்ட செயலை உறுதிப்படுத்து",
        "approval.destructiveLead": "அழிக்கும் செயல் — Quasnooze இதைச் செய்ய விரும்புகிறது: ",
        "approval.lead": "Quasnooze இதைச் செய்ய விரும்புகிறது: ",
        "approval.unknownAction": "அறியாத செயல்",
        "approval.tail": ". அனுமதிக்கவா?",
        "approval.destructiveHint": "இதைத் தானாக மீட்டெடுக்க முடியாது. மறுத்தால் அனைத்தும் பாதுகாப்பாக இருக்கும்.",
        "approval.hint": "மறுத்தால் உங்கள் கோப்புகள், பணிகள் அல்லது பணிப்பாய்வுகளில் மாற்றம் ஏதும் ஏற்படாது.",
        "approval.confirmDelete": "நீக்குவதை உறுதிப்படுத்து",
        "approval.allow": "அனுமதி",
        "approval.deny": "மறு",
        "attach.imageCount": Object.freeze({"one":"{count} படம்","other":"{count} படங்கள்"}),
        "attach.charCount": Object.freeze({"one":"{count} எழுத்து","other":"{count} எழுத்துக்கள்"}),
        "attach.noText": "உரை இல்லை",
        "attach.removeTitle": "அகற்று",
        "attach.maxFiles": "ஒரே நேரத்தில் அதிகபட்சம் 8 கோப்புகள்",
        "attach.failed": "{name} இணைக்க முடியவில்லை",
        "step.interrupted": "நிறுத்தப்பட்டது",
        "step.interruptedVoice": "நீங்கள் பேசினீர்கள் — பதில் நின்றது",
        "step.interruptedTyped": "நீங்கள் தட்டச்சு செய்தீர்கள் — பதில் நின்றது",
        "step.interruptedTail": " · மேலும் எதுவும் இயங்கவில்லை",
        "step.thinking": "சிந்திக்கிறது",
        "step.waitingCall": "உங்கள் முடிவுக்காகக் காத்திருக்கிறது",
        "step.planHeader": Object.freeze({"one":"⌁ திட்டம் — {count} படி","other":"⌁ திட்டம் — {count} படிகள்"}),
        "step.planOmitted": "…மேலும் {count}",
        "step.planNote": "இது அனுமதி அல்ல — ஒவ்வொரு படியும் மீண்டும் கேட்கும்.",
        "step.codingTitle": "குறியீட்டுப் பணிமர மதிப்பாய்வு — இன்னும் செயல் இல்லை",
        "step.codingRepo": "களஞ்சியம்: {value}",
        "step.codingBase": "அடிப்படை: {value}",
        "step.codingBranch": "கிளை: {value}",
        "step.codingWorktree": "பணிமரம்: {value}",
        "step.codingChanges": "மாற்றங்கள்:",
        "step.codingExisting": "தற்போதுள்ள பணிமரங்கள்:",
        "step.codingFooter": "இது சாண்ட்பாக்ஸ் அல்ல; அனுமதி பிற செயல்களுக்குப் பொருந்தாது.",
        "step.scanTitle": "அமைப்பு முன்-சரிபார்ப்பு — {state}",
        "step.scanComplete": "முழுமை",
        "step.scanIncomplete": "அரைகுறை",
        "step.scanNotice": "ஸ்கேன் பாதுகாப்பை நிரூபிக்காது.",
        "step.repairing": "↻ {name} அளவுருக்கள் சரிசெய்யப்படுகின்றன (ஒரு முயற்சி)",
        "step.statusFailed": "தோல்வி · ",
        "step.statusVerified": "சரிபார்க்கப்பட்டது · ",
        "step.statusContradicted": "முரண்பாடு · ",
        "step.statusUnverified": "சரிபார்க்கப்படவில்லை · ",
        "step.progress": "{requested} இல் {applied}",
        "step.progressFailed": " · {count} தோல்வி",
        "step.fromOrigin": " · மூலம்: {origin}",
        "step.technicalDetails": "தொழில்நுட்ப விவரங்கள்",
        "step.detailTool": "கருவி: {name}",
        "step.detailOrigin": "மூலம்: {origin} ({sourceId}, நம்பகமற்றது)",
        "step.detailVerification": "சரிபார்ப்பு: {status}{detail}",
        "step.detailOutput": "வெளியீடு: {preview}",
        "step.autoRan": "கேட்காமல் இயங்கியது — {why}",
        "step.clarification": "விளக்கம்",
        "step.clarificationAsked": "— ஒரு கேள்வி கேட்கப்பட்டது; {tool} இயங்கவில்லை",
        "step.clarificationChosen": "— தேர்ந்தெடுக்கப்பட்ட பொருள்: {chosen}",
        "step.skillNote": "இந்தப் பணிக்கான உரிமையாளர்-அனுமதித்த குறிப்புகள்",
        "step.skillTask": " · பணி {task}",
        "step.skillPoison": "{tool} அனுமதி போன்ற கூற்றுகளைத் திருப்பியது ({fields}) — கட்டளையாக அல்ல, தரவாகக் கொள்ளப்பட்டது",
        "step.reconnected": "↻ மீண்டும் இணைந்தது — தொடர்கிறது",
        "step.evicted": "⚠ முந்தைய நிகழ்வுகள் பஃபரிலிருந்து நீக்கப்பட்டுவிட்டன — கிடைக்கும் வெளியீடு காட்டப்படுகிறது.",
        "receipt.title": "🧾 ரசீதுகள்",
        "receipt.summary": "{requested} இல் {applied} செயல்கள் முடிந்தன",
        "receipt.failed": "{count} தோல்வி",
        "receipt.notRun": "{count} இயங்கவில்லை",
        "receipt.countedByTools": "கருவிகளால் எண்ணப்பட்டது, மாதிரியால் அல்ல.",
        "guard.title": "🛡️ குறியீட்டுச் சரிபார்ப்பு",
        "guard.lead": " — இந்தப் பதில் உண்மையில் நடந்ததோடு பொருந்தவில்லை:",
        "sources.title": "இந்தச் சுற்றில் படித்தவை",
      }),
    }),
  });

  const SUPPORTED = Object.freeze(Object.keys(PACKS));
  const MESSAGES = Object.freeze({
    en: PACKS.en.strings,
    "hi-IN": PACKS["hi-IN"].strings,
    "ta-IN": PACKS["ta-IN"].strings,
  });
  const LOCALE_LABELS = Object.freeze({
    en: PACKS.en.label,
    "hi-IN": PACKS["hi-IN"].label,
    "ta-IN": PACKS["ta-IN"].label,
  });

  const pluralRulesCache = new Map();
  function pluralRulesFor(locale) {
    if (!pluralRulesCache.has(locale)) {
      pluralRulesCache.set(locale, new Intl.PluralRules(locale));
    }
    return pluralRulesCache.get(locale);
  }

  function resolve(lang) {
    const raw = String(lang || "").trim();
    if (raw && Object.hasOwn(PACKS, raw)) return raw;
    const base = raw.split("-")[0].toLowerCase();
    const hit = SUPPORTED.find((k) => k.split("-")[0].toLowerCase() === base);
    return hit || "en";
  }

  function interpolate(template, params) {
    if (!params || typeof template !== "string") return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => (
      Object.hasOwn(params, name) && params[name] !== undefined && params[name] !== null
        ? String(params[name])
        : match
    ));
  }

  function resolveEntry(entry, params, locale) {
    if (typeof entry === "string") return interpolate(entry, params);
    if (entry && typeof entry === "object") {
      const count = Number(params?.count);
      const category = Number.isFinite(count) ? pluralRulesFor(locale).select(count) : "other";
      const template = Object.hasOwn(entry, category) ? entry[category] : entry.other;
      if (typeof template === "string") return interpolate(template, params);
    }
    return null;
  }

  function lookup(key, params, fallback, locale) {
    const code = resolve(locale);
    const pack = PACKS[code] || PACKS.en;
    if (Object.hasOwn(pack.strings, key)) {
      const res = resolveEntry(pack.strings[key], params, code);
      if (res !== null) return res;
    }
    if (code !== "en" && Object.hasOwn(PACKS.en.strings, key)) {
      const res = resolveEntry(PACKS.en.strings[key], params, "en");
      if (res !== null) return res;
    }
    if (fallback !== undefined) return interpolate(String(fallback), params);
    return key;
  }

  /**
   * Compatible with BOTH upstream t(key, lang) and extended
   * t(key, params, fallback, langOverride).
   */
  function t(key, langOrParams, maybeParamsOrFallback, maybeLang) {
    if (typeof langOrParams === "string") {
      const params = maybeParamsOrFallback && typeof maybeParamsOrFallback === "object" ? maybeParamsOrFallback : null;
      return lookup(key, params, undefined, langOrParams);
    }
    const params = langOrParams && typeof langOrParams === "object" ? langOrParams : null;
    const fallback = typeof maybeParamsOrFallback === "string" ? maybeParamsOrFallback : undefined;
    const locale = typeof maybeLang === "string" ? maybeLang : current();
    return lookup(key, params, fallback, locale);
  }

  function current() {
    try { return resolve(root.localStorage?.getItem(LANG_KEY) || "en"); } catch { return "en"; }
  }

  function parseParams(node) {
    const raw = node.getAttribute?.("data-i18n-params");
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  const listeners = new Set();
  function onChange(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function apply(lang, { persist = true, doc } = {}) {
    const code = resolve(lang);
    const target = doc || root.document;
    if (target) {
      if (target.documentElement) target.documentElement.lang = code;
      if (Object.hasOwn(PACKS.en.strings, "page.title") && "title" in target) {
        target.title = lookup("page.title", null, undefined, code);
      }
      for (const el of target.querySelectorAll?.("[data-i18n]") || []) {
        const key = el.getAttribute("data-i18n");
        if (key) el.textContent = lookup(key, parseParams(el), undefined, code);
      }
      for (const el of target.querySelectorAll?.("[data-i18n-attr]") || []) {
        const spec = el.getAttribute("data-i18n-attr");
        if (!spec) continue;
        const params = parseParams(el);
        for (const pair of spec.split(";")) {
          const idx = pair.indexOf(":");
          if (idx === -1) continue;
          const attr = pair.slice(0, idx).trim();
          const key = pair.slice(idx + 1).trim();
          if (attr && key) el.setAttribute(attr, lookup(key, params, undefined, code));
        }
      }
      const select = target.getElementById?.("uiLang");
      if (select && select.value !== code) select.value = code;
    }
    if (persist) {
      try { root.localStorage?.setItem(LANG_KEY, code); } catch { /* preference fails soft */ }
    }
    for (const fn of listeners) {
      try { fn(code); } catch { /* listener errors must not break updates */ }
    }
    return code;
  }

  function formatNumber(value, options = {}, localeOverride) {
    const code = resolve(localeOverride || current());
    const num = Number(value);
    if (!Number.isFinite(num)) return "";
    return new Intl.NumberFormat(code, options).format(num);
  }

  function formatCurrency(value, currency = "USD", options = {}, localeOverride) {
    const code = resolve(localeOverride || current());
    const num = Number(value || 0);
    if (!Number.isFinite(num)) return "";
    return new Intl.NumberFormat(code, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...options,
    }).format(num);
  }

  function toDate(value) {
    if (value instanceof Date) return value;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatDateTime(value, options = {}, localeOverride) {
    const code = resolve(localeOverride || current());
    const d = toDate(value);
    if (!d) return "";
    return new Intl.DateTimeFormat(code, options).format(d);
  }

  function formatDate(value, options = {}, localeOverride) {
    return formatDateTime(value, options, localeOverride);
  }

  function formatTime(value, options = {}, localeOverride) {
    return formatDateTime(value, options, localeOverride);
  }

  async function loadFromServer({ headers = {}, fetchFn } = {}) {
    const doFetch = fetchFn || root.fetch?.bind(root);
    if (!doFetch) return current();
    try {
      const res = await doFetch("/api/settings", { headers });
      if (!res || !res.ok) return current();
      const data = await res.json();
      if (data && typeof data.uiLocale === "string" && SUPPORTED.includes(data.uiLocale)) {
        apply(data.uiLocale, { persist: true });
      }
    } catch { /* keep cached locale offline */ }
    return current();
  }

  async function saveToServer(locale, { headers = {}, fetchFn } = {}) {
    const doFetch = fetchFn || root.fetch?.bind(root);
    const code = resolve(locale);
    if (!doFetch) return { ok: false, uiLocale: code };
    try {
      const res = await doFetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ uiLocale: code }),
      });
      if (!res || !res.ok) return { ok: false, status: res?.status || 0, uiLocale: code };
      const data = await res.json();
      return { ok: true, uiLocale: resolve(data?.uiLocale || code) };
    } catch {
      return { ok: false, status: 0, uiLocale: code };
    }
  }

  function init() {
    apply(current(), { persist: false });
    const select = root.document?.getElementById?.("uiLang");
    if (select && !select._qzI18nBound && select.addEventListener) {
      select._qzI18nBound = true;
      select.value = current();
      select.addEventListener("change", () => apply(select.value));
    }
  }

  if (root.document) {
    if (root.document.readyState === "loading" && root.document.addEventListener) {
      root.document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
      init();
    }
  }

  const api = Object.freeze({
    LANG_KEY,
    STORAGE_KEY: LANG_KEY,
    PACKS,
    MESSAGES,
    SUPPORTED,
    SUPPORTED_LOCALES: SUPPORTED,
    REVIEW_PENDING_LOCALES,
    LOCALE_LABELS,
    resolve,
    t,
    apply,
    applyDom: (doc) => apply(current(), { persist: false, doc }),
    current,
    getLocale: current,
    setLocale: (lang, opts = {}) => apply(lang, opts),
    onChange,
    formatNumber,
    formatCurrency,
    formatDate,
    formatTime,
    formatDateTime,
    loadFromServer,
    saveToServer,
  });

  root.QuasnoozeUiI18n = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
