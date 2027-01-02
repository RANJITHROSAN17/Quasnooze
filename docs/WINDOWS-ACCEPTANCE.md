# Windows Acceptance

Acceptance criteria for the native Windows companion (`desktop/Companion.cs`).

## Architecture

The companion is a C# Windows Forms application that:
- Runs as a resident process with a tray icon
- Listens for OS requests from the Node.js bridge
- Executes commands using Win32 APIs and UI Automation
- Shows confirmation dialogs for destructive actions

## Supported Command Categories

### Window Management
- [x] List windows (list_windows)
- [x] Focus window (focus_window)
- [x] Minimise window (minimise_window)
- [x] Restore window (restore_window)
- [x] Close window with confirmation (close_window)
- [x] Maximise window (maximize_window)

### Mouse
- [x] Click (left/right/middle, 1-3 clicks)
- [x] Move mouse (direction, center, positions)
- [x] Drag (direction)
- [x] Swipe (4 directions)

### Keyboard
- [x] Single keys (enter, tab, escape, arrows, function keys)
- [x] Keyboard shortcuts (ctrl+s, alt+left, win+d, etc.)
- [x] Multi-key shortcuts (ctrl+shift+s)

### Clipboard
- [x] Read clipboard
- [x] Write clipboard

### Files
- [x] Create file
- [x] Create folder
- [x] Delete file (with confirmation)
- [x] Delete folder (with confirmation)
- [x] Rename file
- [x] Rename folder
- [x] Move file
- [x] Save as (filename + content)

### Media
- [x] Volume up/down
- [x] Mute/unmute
- [x] Play/pause/stop
- [x] Next/previous track
- [x] Set volume level

### Display & Connectivity
- [x] Brightness up/down (display action)
- [x] Wifi on/off/toggle
- [x] Bluetooth on/off/toggle
- [x] Fullscreen toggle
- [x] Dark mode on/off

### Power
- [x] Lock screen
- [x] Sleep
- [x] Shutdown
- [x] Restart
- [x] Force shutdown
- [x] Log off

### Screenshots
- [x] Take screenshot
- [x] Capture screen

### Visual Numbered Controls
- [x] Show numbered overlay (1-9 over clickable elements)
- [x] Clear numbered overlay
- [x] Click by number (click_element)

### Resident Assistant
- [x] Summon (keyboard shortcut)
- [x] Show/hide chat panel
- [x] Toggle panel
- [x] Tray icon show/hide
- [x] Status reporting

### Multilingual
- [x] Language switching (en, en-IN, ta-IN, hi-IN, kn-IN)

### Premium UI/UX
- [x] Theme switching (dark/light/toggle)
- [x] Font size (up/down/reset)
- [x] Animations (on/off/toggle)
- [x] High contrast (on/off/toggle)
- [x] Cursor size (big/small)
- [x] Keyboard shortcuts help
- [x] Focus/Zen mode (on/off)

## Confirmation Requirements

Destructive actions require native confirmation dialogs:
- Close window
- Delete file/folder
- Mouse click in a specific application
- Shutdown/restart

## Verification Status

All command categories above are implemented and dispatched in the companion's
`OsRequest` switch. The parser-side regression tests verify deterministic
parsing for all commands. Native verification (actual execution on Windows)
requires a Windows machine with the companion installed.
