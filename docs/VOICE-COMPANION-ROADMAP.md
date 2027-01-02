# Quasnooze — Next-Generation Native Voice Companion Progress

Durable implementation tracker for transforming Quasnooze into a background-running, voice-first personal AI companion (`PRODUCT A`) while keeping the GitHub Pages site (`PRODUCT B`) strictly as showcase, docs, and distribution.

**Overall product maturity:** `ENGINEERING_PREVIEW` (`productionReady: false`)  
**Updated:** 2026-12-29  
**Physical Windows microphone validation:** `not run` (every real-mic percentage withheld)

## Phase & Capability Matrix

| Phase | Area | Status | Existing Evidence / Gaps |
|---|---|---|---|
| **0** | Repository audit & baseline | `VERIFIED` | `1676/1676` tests (`171` files on `main` `d1460e3` after PR `#391`), `docs/CAPABILITIES.json` (`36` caps: `32` have, `3` partial, `1` missing), `47` open issues audited. |
| **1** | Reliability, privacy & portability | `PARTIALLY_VERIFIED` | Muted-on-start, explicit consent dialog, zero-upload telemetry (`willSend: false`), non-widening policy (`src/control/team-policy.js`). Physical cloud-byte comparison (`#357`) pending. |
| **2** | Native background lifecycle & tray (Windows) | `PARTIALLY_VERIFIED` | `desktop/Companion.cs` + `desktop/startup.ps1` + `Ctrl+Alt+P` global hotkey + single-instance + tray. Extended 8h stability & sleep/resume hardware checks pending. |
| **3** | Local wake-word & **one-shot commands** | `PARTIALLY_VERIFIED` | Upgraded `LoadWakeGrammars()` + `ParseWakeUtterance()` + `IsVoiceControlApprovalAttempt()` + **custom wake phrase with live reload** (`ValidateWakePhrase`, `SetWakePhrase`, `"set-wake"` IPC, `"Set wake phrase..."` tray dialog) in `desktop/Companion.cs` (merged in PR `#391`) and pluggable wake/STT/TTS provider contract (`src/voice/providers.js`). Setup & probe guide documented in **`docs/VOICE-PROVIDERS.md`**. Optional `openWakeWord`/`sherpa-onnx` sidecar binaries & real-mic false-accept/hr validation still pending (`docs/VOICE-HARDWARE-V1.md`). |
| **4** | Real-time audio processing & barge-in | `PARTIALLY_VERIFIED` | `SpeechSessionGate` cancel/release watchdog, bounded FFT/RMS & semantic endpointing (`public/audio-input.js`), **focus-preserving Direct Dictation hotkey (`Ctrl+Alt+D`, reusing `QuasnoozeTyping` password-field refusal & zero Enter)**, and pluggable local STT/TTS contract (`src/voice/providers.js` + `GET /api/voice/providers` + `docs/VOICE-PROVIDERS.md`: `whisper-cpp`, `faster-whisper`, `sherpa-onnx`, `piper`, `kokoro` — loopback-only, zero cloud egress). WebRTC AEC/RNNoise/Silero VAD sidecar wiring still pending. |
| **5** | Continuous conversation & neural TTS | `PARTIALLY_VERIFIED` | Follow-up flag in `desktop/Companion.cs`, local `System.Speech` synthesis (bounded, no SSML), plus **`splitSpeechSentences()`** streaming chunker & Piper/Kokoro loopback adapter contracts in `src/voice/providers.js`. Live local Piper/Kokoro sidecar runtime check pending. |
| **6** | Adaptive reasoning & local model routing | `PARTIALLY_VERIFIED` | Tier 1 deterministic fast path (`4.3 ms` median, `31/31`, `0/28` neg), Tier 2/3 Ollama (`src/model-choice.js`), Tier 4 opt-in cloud (`src/cloud-escalation.js`), **plus `#365` adaptive turn budgets (`computeAdaptiveBudget` in `src/hardware-profile.js`, `resolveTurnBudget` in `src/budget.js`, exposed via `/api/health` and `/api/hardware-profile`, preserving `8192` default `numCtx` unless `PINCH_NUM_CTX` overrides it).** |
| **7** | Personal memory & proactive assistance | `PARTIALLY_VERIFIED` | Local store, reminders, tasks, undo journal, plus **`set timer for <N> <unit>` fast-path** (`src/desktop.js`) synced to a **pinned Signal Ribbon countdown chip** (`desktop/PulseBar.cs`). Provenance UI & opt-in morning briefing with quiet hours planned. |
| **8** | Visual intelligence & desktop control | `PARTIALLY_VERIFIED` | `desktop/ScreenOcr.cs` + UI Automation (`describe_screen`, `ocr_screen`, `click_element`, `click_ocr_element`), media/volume (`QuasnoozeAudio`), app allowlist. Issue `#364` local OCR follow-ups open. |
| **9** | Document intelligence & verified recovery | `VERIFIED` | Local RAG (`Recall@1 0.93`, `Recall@5 1.00`, `MRR@5 1.00`), read-back verifier (`20/20` faults caught, `0` silent wrong-successes), SHA-256 undo journal, **plus `#367` structured recovery plans wired into `src/workflows.js` (`exec.recoveryPlan`, `exec.recoverySummary`), `validateRecoveryAction()`, `formatRecoverySummary()`, and `POST /api/recovery-plan/validate`.** |
| **10** | Desktop UI & interaction modes | `PARTIALLY_VERIFIED` | Native companion + **original Quasnooze Signal Ribbon HUD (`desktop/PulseBar.cs`)** (Obsidian `#08090B` floating top-center capsule, `WS_EX_NOACTIVATE`/`WS_EX_TOOLWINDOW` zero focus steal, Resonant Aperture + live 9-bar mic waveform, `0%` idle CPU, inline Stop/Allow/Deny/Deck chips, `RibbonLogic.SelfTest()`) + `public/cosmic.html` + Fluid Motion visualizer (`#voiceCanvas` / `voice-engine.svg`). |
| **11** | Multilingual & Indic languages | `PARTIALLY_VERIFIED` | Deterministic EN/TA/HI text fast path + Tanglish/Hinglish + corpus intake (`#385`) + **`SUPPORTED_VOICE_LANGUAGES` (`en`, `en-IN`, `hi`, `hi-Latn`, `ta`, `ta-Latn`, `te`, `kn`, `ml`)** in `src/voice/providers.js` mapped to `whisper-cpp`/`faster-whisper`/`sherpa-onnx`/`piper`/`kokoro`. Native Indic model bundles (`#366`) pending. |
| **12** | Cross-platform hosts & continuity | `NOT_STARTED` | Issue `#348` (macOS & Linux native voice hosts) and `#369` (encrypted LAN continuity) open. |
| **13** | Packaging & distribution | `PARTIALLY_VERIFIED` | `quasnooze` v1.0.0+ published on npm via OIDC (`#388`). The `release.yml` `windows-assets` job builds the installer EXE, portable zip, `SHA256SUMS.txt` and `build-manifest.json`, and verifies them with `sha256sum -c` before upload; live assets were backfilled onto `v1.0.0` on 2027-01-01 (run [53172251653](https://github.com/Quasynvo/Quasnooze/actions/runs/53172251653)). Windows installer remains unsigned alpha; clean-machine install/upgrade/uninstall testing is still tracked in `#454`. |
| **14** | Public product website (`site/`) | `VERIFIED` | Quasnooze Control Room deployed (`#389`) + TDZ/subpage CSS/mobile nav/community hydration fixes, `"Hey Quasnooze"` voice showcase & interactive **Signal Ribbon** preview in PR `#390`. |
| **15** | Physical hardware acceptance & GA review | `BLOCKED_EXTERNAL` | Requires real Windows microphone, quiet & noisy room spoken trials, and 1-hour ambient wake watch (`npm run desktop:voice-hardware`, `npm run speech:hardware`). |

## Safety Invariants (Non-Negotiable)

- Microphone starts **muted** on launch; persistent listening requires explicit consent.
- Wake phrase **never authenticates** a user or approves sensitive writes, deletes, or outbound messages.
- `IsVoiceControlApprovalAttempt()` rejects bare spoken confirmation words (`yes`, `allow`, `approve`, `confirm`, `allow once`, etc.) in one-shot wake mode.
- No silent cloud fallback for recognition or synthesis.
- Physical hardware results remain `withheld` until recorded on real hardware.

## Related Open Issues (Not Duplicated)

- Voice & cross-platform: `#344`, `#348`, `#354`, `#355`, `#366`
- Performance, memory & OCR: `#364`, `#365`, `#367`, `#368`, `#369`
- Privacy & evaluation: `#341`, `#343`, `#345`, `#347`, `#349`, `#350`, `#357`
