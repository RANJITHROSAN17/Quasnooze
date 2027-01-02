# Demo recording script — timed execution sheet

The shot list and rules live in [DEMO-SHOTLIST.md](../DEMO-SHOTLIST.md);
this sheet is the minute-by-minute execution aid for the take itself
(issue #497). One continuous take for Clip A; Clip B is a separate,
clearly-labelled scripted-faults segment. Nothing here may be faked:
if the app does not produce the beat, re-record honestly.

## Before REC

```text
Terminal 1:  npm install -g quasnooze   (or fresh checkout)
Terminal 1:  quasnooze verify        → expect "20/20 correct · 0 silent wrong-successes"
App:         quasnooze               (local Ollama model pulled, or deterministic demo path)
Workspace:   empty throwaway folder `demo-recording/` — no personal files
Screen:      720p+, notifications off, full-screen app, big font, pointer visible
```

## Clip A — the live flow (target 30–45 s, one take)

| t | Action on screen | On-screen caption (lower third) | Voiceover (optional) |
|---|---|---|---|
| 0:00 | App idle in the throwaway workspace | `Quasnooze — local-first, verifies its work` | "Most assistants say done because a tool said so. This one checks." |
| 0:03 | Type the request, slow enough to read: **"Save packing.txt with Passport, charger, tickets."** | (the request itself) | — |
| 0:08 | Send. Hold while the action preview appears | `Anything that changes state needs approval first` | "Anything that changes state shows a preview and waits." |
| 0:14 | Pause on the preview: file path, content, needs-approval state readable | — | — |
| 0:18 | Click **Approve** with the pointer (never a spoken yes) | `A spoken "yes" can never approve a tool` | "I approve with a click — a spoken yes can never approve." |
| 0:24 | Result returns labelled **Verified**; hold on the label | **`Verified` — read back, agrees** | "Then it reads the file back. Verified — not just 'the tool said so.'" |
| 0:30 | Open the folder / `cat packing.txt` in a terminal | `The file is actually there` | "And there it is." |

End on the Verified label + the file listing. Do not cut between
request and result.

## Clip B — the catch (separate segment, ~10 s, labelled scripted)

| t | Action | Caption |
|---|---|---|
| 0:00 | Terminal: `quasnooze verify` | `Scripted faults, real classifier` |
| 0:03 | Output scrolls to the `2+2=5` row: expected contradicted, got contradicted ✓ | `A tool claims 2+2=5 → Contradicted` |
| 0:08 | Final line held: `20/20 correct · 0 silent wrong-successes` | `Reproduce it: quasnooze verify` |

Clip B may be spliced after Clip A only with its caption intact and at
least a one-second black/caption break between the two — never blended
to look like one live event.

## Export checklist

- [ ] GIF: `assets/demo-flow.gif`, < 2 MB, 720p or higher (MP4 link is
  acceptable instead; the repo convention is the GIF).
- [ ] Alt text on the README image says what actually happens on screen.
- [ ] Replace the scripted-preview block in `README.md`;
  caption keeps the words "recorded" only if Clip A is a genuine take,
  and Clip B stays labelled scripted wherever it appears.
- [ ] No usernames/paths with personal names, no keys, no notifications.
- [ ] Update `docs/DEMO-SHOTLIST.md` (remove TODO framing) and tick the
  acceptance boxes in issue #497.
