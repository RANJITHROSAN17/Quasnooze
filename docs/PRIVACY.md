# Privacy

Quasnooze is built privacy-first. This document describes how user data is
handled in each operating mode.

## Data Locality

All user data is stored locally in the `data/` directory:
- Session history: `data/sessions/`
- Knowledge entries: `data/knowledge/entries.json`
- Reminders, macros, and settings: `data/`
- No cloud storage, no telemetry, no analytics

## Privacy Screen

The parser includes a privacy screen that blocks sensitive content before any
command is processed:

- **Credentials**: API keys, tokens, passwords, secrets
- **Sensitive phrases**: Anything matching the sensitive regex
- **Blocked commands**: "remember that the API key is in config.json"

When the privacy screen blocks input, it returns:
`"Private or unsupported input. Nothing was sent."`

## Mode A (Computer Control)

- **No LLM involved**: Commands are parsed deterministically
- **No network calls**: All execution is local
- **No data sent anywhere**: The parser, bridge, and companion all run locally
- **Destructive actions**: Require native confirmation dialogs (close window,
  delete file, shutdown, etc.)

## Mode B (Local AI)

- **Local model only**: Uses Ollama at `127.0.0.1:11434`
- **No cloud egress**: Questions are sent only to the local model
- **No data logged**: Local model interactions are not stored

## Mode C (Connected AI)

- **User-configured provider**: OpenAI, Anthropic, or Gemini
- **Questions only**: The assistant sends the question to the provider
- **No computer data**: Screen content, file paths, and command history are
  not sent to the cloud
- **User controls**: Provider and model are user-configured

## Permission Model

- Permission checks are never bypassed
- Pre-approved actions are deliberately narrow (focus, minimise, open URL)
- Destructive, shell, clipboard, and unknown actions ask on every run
- The macro system never allows the model to supply or rewrite arguments

## Verification

The zero-LLM test suite (`test/zero-llm.test.js`) verifies that:
- No Mode A command requires AI involvement
- Privacy screen blocks sensitive content
- No network calls are made in Mode A
