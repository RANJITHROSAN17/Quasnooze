# Brain providers — local first, any cloud by key

Quasnooze speaks to models through two transports: Ollama's native API
(local) and the OpenAI-compatible chat-completions API. A **preset** names
an endpoint, the environment variable that holds its key, and a starter
model, so switching brains is one line — never code.

```bash
quasnooze providers          # what exists, what each needs, what is configured (never prints a key)
quasnooze providers --json
```

## Local — no key, no account, nothing leaves the machine

| `LLM_PROVIDER` | Endpoint (default) | Notes |
|---|---|---|
| `ollama` *(default)* | `http://127.0.0.1:11434` | Native Ollama provider. `OLLAMA_MODEL` picks the model. |
| `lmstudio` | `http://127.0.0.1:1234/v1` | LM Studio local server; key placeholder built in. |
| `llamacpp` | `http://127.0.0.1:8080/v1` | `llama-server`; key placeholder built in. |
| `vllm` | `http://127.0.0.1:8000/v1` | Self-hosted serving; override with `OPENAI_BASE_URL`. |
| `mock` | — | Canned brain for demos/tests. No model at all. |

## Cloud — bring your own key, history leaves the machine

| `LLM_PROVIDER` | Key variable | Starter model |
|---|---|---|
| `openai` | `OPENAI_API_KEY` | `gpt-4o-mini` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-4-5` (via Anthropic's OpenAI-compatible endpoint — Anthropic documents this layer for testing/comparison, not as its production API; see [their docs](https://docs.anthropic.com/en/api/openai-sdk)) |
| `gemini` | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | `gemini-2.5-flash` (via Google's OpenAI-compatible endpoint) |
| `groq` | `GROQ_API_KEY` | `llama-3.3-70b-versatile` |
| `openrouter` | `OPENROUTER_API_KEY` | `openai/gpt-4o-mini` |
| `mistral` | `MISTRAL_API_KEY` | `mistral-small-latest` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` |
| `together` | `TOGETHER_API_KEY` | `meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| `xai` | `XAI_API_KEY` | `grok-4-fast` |

```env
# .env — one preset, its key, done
LLM_PROVIDER=groq
GROQ_API_KEY=gsk_…
```

### OpenRouter attribution

OpenRouter ranks apps by token usage, but only attributed usage counts:
a request without an `HTTP-Referer` header shows up as "Unknown" and is
never listed. So whenever the configured endpoint host is
`openrouter.ai` — the `openrouter` preset, or a custom
`OPENAI_BASE_URL` pointing there — Quasnooze sends OpenRouter's
[app attribution headers](https://openrouter.ai/docs/app-attribution)
on every chat request (and the doctor's `/models` probe):

- `HTTP-Referer: https://ranjithrosan17.github.io/Quasnooze/` — the app identity
- `X-OpenRouter-Title: Quasnooze`
- `X-OpenRouter-Categories: personal-agent,cli-agent`

```env
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-…
# OPENROUTER_MODEL=openai/gpt-4o-mini   # optional; any provider-prefixed model works
```

The first attributed request creates Quasnooze's public app page
([openrouter.ai/apps?url=…](https://openrouter.ai/apps?url=https%3A%2F%2Franjithrosan17.github.io%2FQuasnooze%2F)),
and real usage from every user choosing this preset is what moves it up
the [personal-agent rankings](https://openrouter.ai/apps/category/productivity/personal-agent).
The headers carry no prompt content and nothing beyond the normal
`Authorization` header; no attribution headers are ever sent to any
other provider.

## Images and vision models

For local image turns, set `VISION_MODEL` to an installed, vision-capable Ollama
model. Quasnooze resolves it for the image turn only; it does not change the
active `/model` selection or rewrite `.env`.

```env
VISION_MODEL=llava:7b
```

The configured vision route requires `OLLAMA_URL` to use a loopback address, and
a local image turn disables all provider fallback, including `LLM_FALLBACK=openai`.
If no local vision model is configured, Quasnooze checks whether the active Ollama
model reports the `vision` capability; if it cannot verify that, it explains how to
configure `VISION_MODEL` and does not send the image. An explicitly selected cloud
preset can receive images through its configured endpoint; the UI reports that
choice before the request.

## Rules that do not bend

- **Overrides win.** `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`
  (and `<PRESET>_MODEL`, e.g. `GROQ_MODEL`) always beat preset defaults.
- **Unknown names fall back to local Ollama** — a typo can never silently
  route your history to a cloud.
- **Cloud is opt-in per preset.** Selecting a cloud preset is the explicit
  decision to send conversation history to that provider, under its terms.
- **Runtime switching stays safe:** `/model openai/<name>` uses whichever
  compatible endpoint is configured; it cannot invent a new destination.
- Anthropic/Gemini native-only features (extended thinking, prompt
  caching) are not exposed by the compatible transport. Tool calling is.

## Troubleshooting

Start with the first failing check. Replace `<model>` with the exact name and tag you set in `OLLAMA_MODEL`.

| Symptom | Likely cause | Fix | Confirm with |
|---|---|---|---|
| Connection refused at `127.0.0.1:11434` | Ollama is stopped | Start the Ollama app or run `ollama serve` in another terminal. | `curl http://127.0.0.1:11434/api/tags` |
| Model “is not installed in Ollama” | The selected tag is missing | Run `ollama pull <model>` or set `OLLAMA_MODEL` to an installed tag. | `ollama list` |
| Cloud preset returns 401 or 403 | Missing, invalid or unauthorized key | Set the preset's key variable from the cloud table above (for example, `GROQ_API_KEY` for Groq). Check account access if 403 persists. Never paste a key into an issue. | `quasnooze providers` checks configuration only, not provider authorization. |
| Local Ollama starts instead of the requested preset | An unknown `LLM_PROVIDER` intentionally falls back to Ollama | Set `LLM_PROVIDER` to an exact preset ID from the tables above and restart Quasnooze. | `quasnooze providers --json` |
| `quasnooze doctor` reports an unreachable brain | The configured endpoint or model is unavailable | Read the first failing check. For local Ollama, match `OLLAMA_URL` to the running server and `OLLAMA_MODEL` to an installed tag. | From the checkout, run `npm run doctor`. |

Do not disable TLS verification or add a proxy to make a local model work. Correct the endpoint or model instead.
