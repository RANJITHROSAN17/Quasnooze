# Architecture

Quasnooze is a voice-driven desktop automation assistant with three operating
modes. This document describes the core architecture.

## Overview

```
User voice → [Parser] → [Bridge] → [Companion] → Windows OS
                ↑
            [Privacy Screen]
```

### Operating Modes

| Mode | Name | LLM | Use Case |
|---|---|---|---|
| A | Computer Control | None | Deterministic desktop commands |
| B | Local AI | Local Ollama | Offline Q&A |
| C | Connected AI | Cloud provider | Cloud Q&A |

## Core Modules

### Parser (`src/hands-free.js`)

The parser is the heart of Mode A. It converts natural-language utterances into
structured actions using closed regex grammars, alias maps, and deterministic
heuristics. No language model is involved.

**Key design principles:**
- Closed grammar: only known command shapes are accepted
- Privacy screen: sensitive content is blocked before parsing
- Deterministic: same input always produces same output
- Escalation: ambiguous/compound requests route to the agent lane

**Command resolution order:**
1. UI-phrase exceptions (address bar, colon macro triggers)
2. Privacy screen
3. Special modes (work mode, teach mode, assistant, language)
4. Launch/focus handlers
5. Window verbs, mouse, keyboard, media
6. File, display, connectivity, power, screenshot
7. Multi-step macros
8. Knowledge engine, Teach Me, resident assistant
9. Premium UI/UX
10. Multilingual
11. Generic agent escalation

### Bridge (`src/desktop.js`)

Translates parsed actions into OS requests sent to the native companion over
a local bridge. Handles confirmation flow, timeout, and error recovery.

### Companion (`desktop/Companion.cs`)

Native Windows process (C#) that executes OS requests:
- Window management (focus, minimise, maximise, restore, close)
- Mouse (click, move, drag, swipe)
- Keyboard (SendInput-based)
- Clipboard (read/write)
- File operations (create, delete, rename, move)
- Media controls
- Display, connectivity, power
- Screenshots
- Visual numbered overlay
- Teach Me guidance
- Resident assistant (tray, chat, summon)

### Knowledge Engine (`src/knowledge-engine.js`)

Local knowledge store with three tiers: personal, project, public. BM25
keyword retrieval (no model needed) with optional dense embedding reranking
when a local model is installed.

### Retrieval (`src/retrieval.js`)

Hybrid retrieval engine: BM25 + dense embedding + cross-encoder reranking.
Used by the knowledge engine for grounded answers.

### Local AI (`src/local-answers.js`)

Local Q&A via Ollama. Multi-model draft synthesis for robustness. No cloud
egress. Used in Mode B.

### Brain (`src/brain.js`)

Provider registry: ollama, openai, anthropic, gemini, mock, cli. Used in
Mode C for cloud Q&A.

### Macros (`src/macros.js`)

Owner-written, data-only voice shortcuts. The model may select a macro by
name, but never supplies or rewrites step arguments. Each expanded step
goes through normal policy, verification, and approval.

## Privacy & Security

- Privacy screen blocks credentials, keys, tokens before parsing
- All data stored locally in `data/` — no cloud storage
- Destructive actions require native confirmation dialogs
- Permission checks are never bypassed
- No telemetry in any mode

## Testing

- 2166+ tests across 210+ test files
- Zero-LLM suite verifies Mode A commands never require AI
- Parser regression tests for all command categories
- Baseline: 2158 pass / 0 fail / 8 skipped
