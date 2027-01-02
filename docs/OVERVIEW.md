# Overview — detail moved from the README

This page holds the fuller detail that used to sit in `README.md`. The README
keeps the short version; nothing here is new — same commands, same warnings,
same links (paths adjusted for this folder).

## Run from a source checkout

```bash
git clone https://github.com/Quasynvo/Quasnooze.git
cd Quasnooze
npm install
npm run demo
```

Open [http://localhost:7777](http://localhost:7777). The demo uses a mock brain, so no model or API key is required. **Demo mode disables the panel key: keep it on localhost and do not expose it to a network.**

To run the verification proof without starting the panel:

```bash
node scripts/verify-demo.js
```

## Connect a real local model

With [Ollama](https://ollama.com/) installed and running, choose a model and configure the assistant:

```bash
ollama pull qwen3:4b
npm run setup
npm run doctor
npm start
```

Open [http://localhost:7777](http://localhost:7777). The default provider is Ollama; another local server or an explicitly selected cloud preset can be configured in [Setup and providers](PROVIDERS.md). A cloud preset sends conversation history to that provider.

For npm users, run `quasnooze setup`, `quasnooze doctor`, and `quasnooze` instead of the npm scripts. Native Windows voice is available through `quasnooze desktop` (or `npm run desktop` from a checkout); see [Voice and microphone setup](#voice-and-microphone-setup) below.

## Verification detail

The [verifier lab](https://ranjithrosan17.github.io/Quasnooze/demo/verify.html) demonstrates the three verdicts (Verified, Contradicted, Unverified). The standalone [MCP verifier](VERIFIED-EXECUTION.md) can also be used by another MCP-compatible client:

```json
{
  "mcpServers": {
    "quasnooze-verifier": {
      "command": "quasnooze",
      "args": ["verify-mcp"]
    }
  }
}
```

Verification is not a sandbox: tools run with your privileges, and approval remains your control. See [action previews](ACTION-PREVIEWS.md) for how previews are classified and bounded.

## Privacy detail

| Area | Boundary |
|---|---|
| **Default model and storage** | Local Ollama and local state are the default path. No cloud model or messaging channel is enabled implicitly. |
| **Cloud and external integrations** | Cloud providers, web tools, browser speech, and messaging channels have separate opt-in boundaries; their providers' terms apply. |
| **Microphone** | Native Windows speech starts muted and uses local System.Speech. Browser speech is separate and may involve the browser vendor. |
| **Telemetry** | Quasnooze writes local operational metadata. Its telemetry preview is allowlist-only with `willSend: false`; there is no remote telemetry upload. |
| **Encryption at rest** | Personal state is plaintext by default. Optional AES-256-GCM encryption is available with `QUASNOOZE_ENCRYPT_AT_REST=on`; follow [.env.example](../.env.example) for key handling and migration. |

State locations, backups, retention, and export behavior are documented in [User state](USER-STATE.md) and [Retention](RETENTION.md). Tools are not an OS sandbox. For vulnerability reports, use the [private security policy](../SECURITY.md).

## Voice and microphone setup

The animation in the README is a silent scripted preview, not a recording of live speech. The [motion and accessibility contract](VISUALIZER.md) explains what the visualizer does and does not represent.

### Native Windows speech (preview)

The native companion requires Windows with PowerShell 5.1, .NET Framework 4.8, WinForms/System.Speech, and a compatible English desktop speech recognizer.

- It starts **muted**. Choose **Talk locally** or explicitly enable **Hey Quasnooze**, then wait for **LISTENING**.
- **Mute** releases recognition. **Stop voice** stops speech; it does not cancel a running tool.
- Recognition and synthesis use local Windows speech services, with no silent cloud fallback. Browser microphone features are separate.

Read [Windows setup](DESKTOP.md) and [voice privacy](VOICE.md) before enabling it.

### Hardware acceptance

Physical-microphone acceptance is currently **not run**, every number withheld until a real machine records a session.

The separate [hardware report](VOICE-HARDWARE-V1.md) covers quiet and noisy rooms, wake-word ambient audio, mute/release, and accessibility checks. Any condition spoken fewer than 8 times reports `withheld`, never a percentage. Hardware numbers are quoted next to synthetic ones, never instead of them.

```powershell
npm run desktop:voice-hardware -- --room quiet
npm run desktop:voice-hardware -- --room kitchen-noise --wake 60
npm run speech:hardware
```

The last command scores an existing capture; it does not open a microphone by itself.

## CLI quick reference

From a checkout, use `node bin/quasnooze.js <command>`; after installation, use `quasnooze <command>`. Run `quasnooze --help` for the complete list.

| Command | Purpose |
|---|---|
| `quasnooze` / `quasnooze start` | Start the local web panel and configured channels. |
| `quasnooze demo` | Start the panel with a mock brain. |
| `quasnooze verify` / `quasnooze verify-mcp` | Run the fault-injection proof / start the stdio MCP verifier. |
| `quasnooze chat` / `quasnooze ask "…"` | Terminal chat / one-shot question. |
| `quasnooze setup` / `quasnooze doctor` / `quasnooze health` | Guided setup / configuration checks / readiness report. |
| `quasnooze providers` / `quasnooze tools` | Inspect model presets / inspect the read-only tool inventory. |
| `quasnooze export` / `quasnooze cost` | Export personal data / estimate recorded token cost locally. |
| `quasnooze storage` / `quasnooze retention-plan` | Inspect local state / preview retention metadata without deleting data. |
| `quasnooze audit` / `quasnooze support-bundle` | Run adversarial checks / preview a diagnostic bundle without uploading it. |
| `quasnooze desktop` | Start the native Windows voice host and tray widget. |

Advanced commands including `sync-bundle`, `migrate-state`, `service`, `supervise`, `skills`, `scout`, and `capabilities` are also available; see `--help` and the [command-line guide](GUIDE.md#command-line).

## Benchmark notes

The full guarded table lives in the README and [Results](RESULTS.md); both are checked by `npm run bench:check`. These are repository harness results with sample sizes and reproduction commands, not universal model, hardware, or production benchmarks.

The conversation bench uses a mock model for its pipeline tests; it does not measure model intelligence. Speech scores use synthetic text hypotheses, not physical microphone recordings. Numbers and names are the weakest measured speech condition, so confirm times, amounts, and names carefully. The 4.3 ms figure is the median of the deterministic fast path only — never speech latency.
