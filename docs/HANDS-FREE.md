# Native computer commands for Windows — experimental

Use the Windows resident companion. Enable **Computer only** in the native window for this session before speaking. It starts unchecked each launch. This routes normal native chat and voice input into a limited local command set. Other interfaces, the separate dictation shortcut and existing integrations keep their own policies. Leave cloud integrations disabled for private work.

Enable local wake if desired. Say the configured wake phrase and wait for listening before speaking a command. Without the checkbox, the prefix “Computer” selects this route for recognized commands, with the existing “computer status” shortcut preserved. A misheard prefix may reach normal chat, so use the checkbox. Opening, switching and help also work from the native command input.

| Example | What to expect |
| --- | --- |

| Computer help | Local usage hint |

| Computer open Paint | Request launch by approved app name only |

| Computer switch to Notepad | Require one matching process or exact window title |

| Computer close Notepad / minimise Chrome / restore Paint | Act on the one matching window by process or exact title |

| Computer close this window / minimise this window | Act on the foreground window |

| Computer show running apps | Speak the open windows (process and title, capped list) |

| Computer scroll down / scroll down 3 times | Scroll the focused control or a supported parent, repeated a bounded number of times with verification after |

| Computer type Project meeting tomorrow | Type into the focused field — verified insert when empty, keystrokes when not. Password fields refused. No Enter key |

| Computer open Notepad and type Project meeting tomorrow | One breath, no AI: launch, wait for that app's window, capture its focused field, confirm, type, verify. “Switch to … and type …” does the same from an open window |

| Computer press enter / press control s / press page up | Send the key (with optional ctrl/alt/shift/win modifiers, repeatable: “press tab 3 times”) after an on-screen confirmation. Credential fields refused |

| Computer select all / undo / redo / copy / cut / paste / save | One-word shortcuts for the matching Ctrl+key press |

| Computer go back / refresh / new tab / close tab / focus address bar / show desktop / snap left / full screen | Browser and window shortcuts (Alt+arrows, F5, Ctrl+T/W/L, Win+D, Win+arrows, F11) |

| Computer search the web for Mysuru weather | Preview a Google search in the default browser |

| Computer volume up / volume down / mute / set volume to 50 / play or pause / next track | The same bounded media verbs the agent lane uses, driven straight from voice; the companion reports the resulting level. No model involved |

| Computer lock / sleep / hibernate / restart / shutdown / cancel shutdown | Power actions. Lock is instant; sleep and hibernate ask on screen first; restart and shutdown are scheduled 60 seconds out so "cancel shutdown" always has time to stop them. The AI lane still refuses shutdown for model-initiated calls |

| Computer show battery / how much battery is left | Battery percentage and charging state, plus CPU load, free RAM and uptime, read live from the companion |

| Computer take a screenshot | Save a PNG of the primary screen to Pictures\Quasnooze and speak the path. The image stays on this machine; only the path is spoken back |

| Computer show numbers / click 6 / click Save | Numbers are spoken for the clickable controls in the accessibility tree; the companion re-validates the exact element (handle, runtime id, name, rectangle) before clicking, so a changed screen fails closed instead of clicking the wrong thing |

| Computer move mouse left / move mouse to the center / double click / right click | Bounded relative mouse moves and clicks at the cursor, confirmed on screen against the foreground app |

Use voice while the intended external control has focus for scrolling and drafting. The assistant cannot pick arbitrary controls. Some modern apps and browser controls use separate processes or lack Windows UI Automation support. These can be refused. Repeated window matches require a more specific match. Apps beyond the built-in list require existing owner configuration in %APPDATA%\Quasnooze\apps.json. No executable paths or arguments are accepted by these commands.

## Privacy and approval

No new model, cloud speech service, clipboard reader or HTTP endpoint. Screenshots are captured on this machine only (Pictures\Quasnooze); the image never leaves the companion, only its file path is spoken back. The local recognizer sends commands over the resident child pipe. The parser emits only a single bounded operation, plus the one bounded two-phase composite above (open-and-type), which runs under the same one-use request. The companion checks a one-use request identifier and expiry. It checks the focused field again after confirmation. Approval is a native Yes/No prompt with No selected by default. Answer manually within 45 seconds. Voice alone cannot approve. If a result is uncertain, inspect the destination before repeating.

Do not dictate secrets. Pattern filters cannot identify all personal information. Apps supply their own accessibility metadata and may sync or transmit inserted text immediately. Google and the browser receive approved searches. Launching an app may activate its own network behavior. Use disposable data during testing.

## Windows acceptance checks still required

1. Build and run the repository's Windows companion compile and contract tests, then launch the patched checkout with npm run desktop. Confirm the checkbox fits at 100% and 150% scale.
2. Select Computer only. With no AI provider running, wake the assistant and open Paint, switch windows, and try an unsupported request. Verify no normal chat turn is recorded. Repeat with the microphone disconnected using typed commands.
3. In a disposable native app, focus an empty accessible single-line field. Decline a draft, then approve a new one. Verify exact content, no submission, and unchanged clipboard. Repeat with a populated field and a password field using harmless sample words. Both must remain unchanged.
4. Change focus, close the target, or wait past 45 seconds during approval. Confirm no insertion on expired or changed targets. Verify scrolling in a supported pane. Check duplicate window matches fail closed.
5. Decline a harmless search and verify no browser launch. Approve a new search and verify only the displayed query. Check stop, wake recovery, and whether the popup remains visible over other windows.
6. Disable Computer only. Verify normal assistant chat and existing explicit dictation still work. Keep this preview out of releases until native checks pass.

## Optional local AI answers

Open **AI settings** in native chat or use the bottom row of the resident window. Choose **Use local AI**. The dropdown defaults to Auto. Refresh queries Ollama at 127.0.0.1:11434. No installation, download or provider switch is attempted. Only Ollama models are supported. The picker lists candidate models. Compatibility is checked on use. A missing selection never silently switches to a different model.

- Select one installed model for faster Q&A. Ask by typing or speaking. Double-click a history row for the full reply. Use Stop to cancel.
- Auto tries four sequential drafts with different instructions, cycling through up to four eligible models in name order. It asks the last successful model to combine the replies. Up to five generations can take longer than a direct answer. The overall timeout is four minutes. If synthesis fails, the first completed draft is explicitly labeled. This is not a measured quality ranking or independent fact-check.
- Each question stands alone. Only the current question and drafts go to the local service. A trusted local Ollama installation is required. Avoid secrets. Replies can be spoken and shown in history. No tools are granted to the answering models.
- Use the Computer prefix to control apps while AI is on. Turning local AI off selects Computer only. Unchecking Computer only restores the existing configured assistant, which may use other providers. Settings are session-only. Other Quasnooze interfaces are unaffected.

Before shipping, run the Windows tests above plus a real Ollama test with one and multiple installed models. Verify refresh, missing models, Stop, spoken and typed answers, complete reply view, no model-driven actions, and disabling AI.
