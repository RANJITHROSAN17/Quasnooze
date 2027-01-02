# Computer Control (Mode A — No LLM)

Quasnooze's Computer Control mode (Mode A) provides **fully deterministic,
zero-AI command execution** for desktop automation. Every command is parsed,
validated, and executed through the native Windows companion without any
language model involvement.

## How It Works

1. **Parser** (`src/hands-free.js`): Converts natural-language utterances into
   structured actions. Uses closed regex grammars, alias maps, and deterministic
   heuristics. Ambiguous or compound requests escalate to the agent lane.

2. **Bridge** (`src/desktop.js`): Translates parsed actions into OS requests.

3. **Companion** (`desktop/Companion.cs`): Native Windows process that executes
   OS requests (window management, mouse, keyboard, clipboard, file operations,
   media, display, connectivity, power, screenshots).

## Command Categories

| Category | Examples | Actions |
|---|---|---|
| Apps | "open Notepad", "close Chrome" | launch, close_app, focus |
| Windows | "minimize this window", "maximize Notepad" | focus, minimise_app, maximise_window, close_window, restore_app |
| Mouse | "click", "double click", "drag to left" | mouse_click, mouse_move, mouse_drag, mouse_swipe |
| Keyboard | "press enter", "press up arrow" | key |
| Mouse Grid | "click 5", "number 3" | click_element (index) |
| Visual Numbers | "show numbers", "clear numbers" | show_numbers, clear_numbers |
| Type/Dictate | "type hello", "open Notepad and type hi" | type, launch_type, focus_type |
| Scroll | "scroll down", "scroll up twice" | scroll |
| Media | "volume up", "play", "pause" | media |
| Clipboard | "copy", "paste", "cut" | key (ctrl+c/v/x) |
| Browser | "new tab", "refresh page", "search the web for X" | key shortcuts, search |
| Files | "create a folder", "delete file X" | create_folder, delete_file, rename_file, move_file |
| Display | "increase brightness", "dark theme" | display, ui |
| Connectivity | "turn on wifi", "toggle bluetooth" | connectivity |
| Power | "lock screen", "shutdown", "reboot" | power |
| Screenshots | "take a screenshot", "capture screen" | screenshot |
| Multi-step | "run morning routine" | run_macro |

## Privacy

The privacy screen blocks sensitive content (credentials, keys, tokens) before
the parser processes the command. No private data is ever sent to any model or
logged.

## Verification

All commands are verified through the native companion's confirmation dialogs
for destructive actions. The zero-LLM test suite (`test/zero-llm.test.js`)
verifies that no command in Mode A requires AI involvement.
