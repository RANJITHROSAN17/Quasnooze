# Command Catalog

Complete reference of all deterministic voice commands supported in Mode A
(Computer Control). All commands are parsed by `src/hands-free.js` and executed
by the native Windows companion without AI involvement.

## Apps & Windows

| Utterance | Action | Value |
|---|---|---|
| open/launch/start Notepad | launch | Notepad |
| close Notepad | close_app | Notepad |
| switch to/focus Notepad | focus | Notepad |
| minimise/minimize Notepad | minimise_app | Notepad |
| restore Notepad | restore_app | Notepad |
| maximise/maximize this window | maximize_window | this |
| close this window | close_this_window | this |
| show running apps / what is open | list_windows | |
| next window / previous window | focus | next/previous window |
| hide all windows / show desktop | key | win+d |

## Mouse

| Utterance | Action | Value |
|---|---|---|
| click | mouse_click | left\|1 |
| double click | mouse_click | left\|2 |
| left click | mouse_click | left\|1 |
| right click | mouse_click | right\|1 |
| triple click | mouse_click | left\|3 |
| right double click | mouse_click | right\|2 |
| move mouse to center | mouse_move | center\|0 |
| move mouse to top left | mouse_move | 0\|0 |
| drag to left | mouse_drag | left |
| swipe left/right/up/down | mouse_swipe | direction |

## Mouse Grid & Visual Controls

| Utterance | Action | Value |
|---|---|---|
| click 1–9 | click_element | {kind: index, n} |
| number 1–9 / tap 1–9 | click_element | {kind: index, n} |
| show numbers / show labels | show_numbers | |
| number the screen / highlight | show_numbers | |
| clear numbers / hide overlay | clear_numbers | |

## Keyboard

| Utterance | Action | Value |
|---|---|---|
| press enter/tab/escape/space | key | enter/tab/escape/space |
| press ctrl+s / control shift s | key | ctrl+s / ctrl+shift+s |
| press up/down/left/right arrow | key | up/down/left/right |
| press f5 / f11 | key | f5/f11 |
| copy / cut / paste | key | ctrl+c/ctrl+x/ctrl+v |
| select all / undo / redo / save | key | ctrl+a/ctrl+z/ctrl+y/ctrl+s |

## Type & Scroll

| Utterance | Action | Value |
|---|---|---|
| type hello | type | hello |
| open Notepad and type hi | launch_type | Notepad\nhi |
| scroll up/down [N times] | scroll | up/down |

## Media

| Utterance | Action | Value |
|---|---|---|
| volume up / volume down | media | volume_up/volume_down |
| mute / unmute | media | mute/unmute |
| play / pause / stop | media | play/pause/stop |
| next track / previous track | media | media_next/media_previous |
| set volume to 50 | media | set_volume (level: 50) |

## Browser

| Utterance | Action | Value |
|---|---|---|
| search the web for X | search | X |
| open Google and search for X | search | X (browser: chrome) |
| open Chrome/Edge/Firefox and search X | search | X (browser) |
| new tab / close tab | key | ctrl+t / ctrl+w |
| next tab / previous tab | key | ctrl+tab / ctrl+shift+tab |
| refresh page / reload page | key | ctrl+r |
| go back / go forward | key | alt+left / alt+right |
| focus address bar / clear address bar | key | ctrl+l |
| bookmark this page | key | ctrl+d |

## Files

| Utterance | Action | Value |
|---|---|---|
| create a folder [called X] | create_folder | X or "New Folder" |
| delete this file / delete file X | delete_file | this or X |
| rename file [to X] | rename_file | this or X |
| move file [to X] | move_file | this or X |
| delete folder / rename folder | delete_folder/rename_folder | this |
| find file / search file | key | win+e |

## Display & Connectivity

| Utterance | Action | Value |
|---|---|---|
| increase/decrease brightness | display | brightness_up/brightness_down |
| turn on/off wifi | connectivity | wifi_on/wifi_off |
| toggle wifi | connectivity | wifi_toggle |
| turn on/off bluetooth | connectivity | bluetooth_on/bluetooth_off |
| dark theme / light theme | ui | theme_dark/theme_light |
| increase/decrease font size | ui | font_up/font_down |
| high contrast / toggle contrast | ui | contrast_on/contrast_toggle |

## Power

| Utterance | Action | Value |
|---|---|---|
| lock screen | power | lock |
| sleep / shutdown / restart | power | sleep/shutdown/restart |
| reboot / log off / force shutdown | power | restart/logoff/force_shutdown |

## Screenshots

| Utterance | Action | Value |
|---|---|---|
| take a screenshot / screenshot | screenshot | |
| capture screen | screenshot | |

## Multi-step Automation (Macros)

| Utterance | Action | Value |
|---|---|---|
| run [the] morning routine | run_macro | morning |
| run macro morning routine | run_macro | morning routine |
| macro: morning routine | run_macro | morning routine |
| run my macro | run_macro | (list) |

## Operating Modes

| Utterance | Action | Value |
|---|---|---|
| computer mode / mode a | work_mode | mode_a |
| local mode / mode b | work_mode | mode_b |
| cloud mode / mode c | work_mode | mode_c |
| what mode am I in | work_mode | status |

## Knowledge Engine

| Utterance | Action | Value |
|---|---|---|
| remember that X | remember | X |
| what do I know about X | knowledge_search | X |
| list my notes | knowledge_list | |
| forget that X | knowledge_forget | X |

## Teach Me Mode

| Utterance | Action | Value |
|---|---|---|
| teach me / start teach me | teach_me | on |
| stop teach me | teach_me | off |
| how do I open Notepad | teach_how | open Notepad |

## Resident Assistant

| Utterance | Action | Value |
|---|---|---|
| summon quasnooze | assistant | summon |
| show/hide quasnooze | assistant | show/hide |
| toggle the assistant | assistant | toggle |
| quasnooze chat/panel | assistant | panel |
| show/hide tray icon | assistant | tray_show/tray_hide |
| is quasnooze running | assistant | status |

## Multilingual

| Utterance | Action | Value |
|---|---|---|
| switch to Tamil/Hindi/Kannada/English | language | ta-IN/hi-IN/kn-IN/en |
| use Tamil / speak in Tamil | language | ta-IN |
| what language | language | status |
