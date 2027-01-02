# Keyboard shortcuts

This page lists the keyboard shortcuts implemented in the browser panel and the Windows voice host. Shortcuts are not customisable today, except the hold-to-talk modifier and toggle mode in the Windows companion's Settings.

| Context | Keys | Action |
|---|---|---|
| Browser panel (global, including when an input is focused) | `Ctrl+K` / `Cmd+K` | Open or focus the command palette (`public/app-shell.js`). |
| Browser panel (command palette filter input focused) | `ArrowDown` | Move selection to the next command (`public/app-shell.js`). |
| Browser panel (command palette filter input focused) | `ArrowUp` | Move selection to the previous command (`public/app-shell.js`). |
| Browser panel (command palette filter input focused) | `Enter` | Run the selected command while focus is in `#qzPaletteInput` (`public/app-shell.js`). |
| Browser panel (command palette) | `Escape` | Close the command palette and restore focus to the previously focused element (`public/app-shell.js`). |
| Browser chat composer (input focused) | `Enter` | Submit the message; on `/cosmic.html`, an empty composer interrupts a running turn (`public/index.html`, `public/cosmic.js`, `public/voice-chat.js`). |
| Browser chat composer (input focused) | `Shift+Enter` | Insert a newline without submitting (`public/index.html`, `public/cosmic.js`, `public/voice-chat.js`). |
| Browser command deck (command input focused) | `Enter` | Submit the instruction in `#command`; background polling does not steal focus from the input (`public/desktop.html`, `public/desktop.js`). |
| Browser panel (navigation menu) | `Escape` | Close an open navigation dropdown when no `<dialog>` is open and return focus to the menu button (`public/app-shell.js`). |
| Browser panel (drawer, sidebar, or inline reminder edit) | `Escape` | Cancel inline reminder editing in its inputs, or close an open drawer or sidebar when no `<dialog>` is open (`public/index.html`). |
| Browser panel (onboarding tour) | `Escape` | Dismiss the onboarding tour; `ArrowLeft` and `ArrowRight` move between steps (`public/tour.js`). |
| Browser modal dialogs (`nativeDialog`, `modelDialog`, `keyDialog`) | `Escape` | Close the open `<dialog>` without submitting and restore focus to the opener (`public/desktop.js`, `public/desktop.html`). |
| Approval prompt (command deck) | `Escape` | Deny the **focused** approval inside `#permission`; pressing `Escape` elsewhere does not deny. Disabled when a modal dialog (`nativeDialog`, `modelDialog`, or `keyDialog`) is open or controls are disabled. Never starts listening, muting, or navigation (`public/desktop.js`). |
| Command deck (native HTML button controls) | `Enter` on **Talk locally** | Activate **Talk locally** (`public/desktop.html`, `public/desktop.js`, `docs/DESKTOP-ACCESSIBILITY.md`). |
| Command deck (native HTML button controls) | `Space` on **Mute** | Activate **Mute** (`public/desktop.html`, `public/desktop.js`, `docs/DESKTOP-ACCESSIBILITY.md`). |
| Windows voice host (global) | `Ctrl+Alt+P` | Summon the native Windows chat window (`desktop/Companion.cs`). |
| Windows voice host (global) | `Ctrl+Alt+D` | Trigger direct dictation without focusing the companion window (`desktop/Companion.cs`). |
| Windows voice host (hold-to-talk dictation) | `Esc` | Cancel mid-hold without pasting or keeping audio (`desktop/Companion.cs`). |
| Windows voice host (native input focus) | `Enter` | Submit in the widget input or native chat input; `Shift+Enter` inserts a newline in native chat (`desktop/Companion.cs`). |
| Windows voice host (native chat and settings windows) | `Escape` | Hide the native chat window, or hide the native settings window when its dropdown pickers are closed (`desktop/Companion.cs`). |

## Notes

- Browser and native Windows contexts are separate: `Ctrl+Alt+P` and `Ctrl+Alt+D` are registered as native Windows hotkeys in `desktop/Companion.cs` and are not browser shortcuts.
- On the command deck (`public/desktop.js`), `Escape` inside `#permission` never starts listening, muting, or navigation.
- On Windows, hold-to-talk dictation defaults to **Right Alt** (changeable to Left Alt, Right Ctrl, Left Ctrl, or Off in Settings), and `Esc` cancels mid-hold; see [the guide](GUIDE.md#voice-on-your-phone).
