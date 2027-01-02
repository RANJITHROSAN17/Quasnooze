# Launch & growth execution plan (90 days)

How Quasnooze gains visibility, users, stars and watchers — based on the
public record of how comparable local-first assistants grew (launch video +
borrowed audiences + building in public + one demonstrable "magic moment",
not ads). This is the checklist version of that playbook. Paste-ready copy
for every post lives in [LAUNCH-POSTS.md](LAUNCH-POSTS.md); the long-form
Developer Series drafts live in [DISTRIBUTION-DRAFTS.md](DISTRIBUTION-DRAFTS.md).

**The one-sentence story:** *the assistant that checks its work.* Most
assistants say "done" because a tool said so. Quasnooze reads the result
back and labels it Verified / Contradicted / Unverified. The demonstrable
moment — an agent claims success, Quasnooze catches the lie (`2+2=5` →
Contradicted) — is the asset every post below leads with.

---

## Status key

| Mark | Meaning |
|---|---|
| ✅ done in repo | Shipped in this repository; nothing else needed |
| 🔒 owner | Needs the maintainer's interactive GitHub session (the automation token is scoped to this repo only: gists, third-party forks, topics, discussions and social-preview uploads all return `403 Resource not accessible by integration` — verified 2026-12-25) |
| 🔒 posting | Needs the maintainer's own social/community accounts |

---

## Phase 0 — conversion fixes (week 1)

A launch only works if a visitor who arrives can convert in 10 seconds.

- [x] ✅ **README hero** — centered Speech Bubble lockup, one-line positioning,
  and four functional badges (supersedes the earlier star-CTA layout).
- [x] ✅ **Scripted proof visible without install** — the voice-engine
  showcase GIF and the `quasnooze verify` fault-injection GIF are both in
  the README *See it in action* section, each labelled *scripted*. The browser preview
  (`https://ranjithrosan17.github.io/Quasnooze/demo/`) needs no install, model
  or microphone.
- [ ] 🔒 **Record the real demo** — one continuous take: request → action
  preview → approval → **Verified**, plus the fake-success catch. Shot
  list and rules: [DEMO-SHOTLIST.md](DEMO-SHOTLIST.md). Target length
  30–45 s; export GIF < 2 MB as `assets/demo-flow.gif`, replace the
  scripted-preview block in `README.md`. A scripted GIF is
  honest but cannot travel like a real catch moment — this is the single
  highest-leverage asset left.
- [x] ✅ **Social preview image prepared** — `assets/social-preview.png`
  (1280×640, banner centred on the badge background colour).
- [ ] 🔒 **Repo social preview** — Settings → General → Social preview →
  upload `assets/social-preview.png` (makes every future share render a card).
- [ ] 🔒 **Repo topics refresh** (Settings gear → About, or API `PUT
  /repos/Quasynvo/Quasnooze/topics`, max 20) — swap the two weakest
  current topics (`web-audio-api`, `audio-visualizer`) for the two
  high-traffic search terms this project genuinely matches:

  ```text
  ai-agent, ai-agents, ai-assistant, personal-ai-assistant, local-first,
  local-ai, local-llm, llama-cpp, ollama, llm, mcp, nodejs,
  zero-dependencies, voice-assistant, speech-recognition, telegram-bot,
  discord-bot, slack-bot, whatsapp-bot, self-hosted
  ```

- [ ] 🔒 **Seed GitHub Discussions** (already enabled; categories exist).
  Verbatim opening posts are in [LAUNCH-POSTS.md](LAUNCH-POSTS.md#appendix--discussion-seed-posts-paste-verbatim):
  one Announcement ("Welcome — start here"), one Q&A ("How to get help"),
  one Show-and-tell ("Show a verified task — or a caught lie").
- [ ] 🔒 **Publish the 10 Developer Series gists** — **deferred by owner
  decision (2026-12-25); revisit after the awesome-list submissions.** Restore bundles, then
  `scripts/publish-gists.sh` with a gist-scoped `gh` login (see
  [DISTRIBUTION-DRAFTS.md](DISTRIBUTION-DRAFTS.md)). Paste the printed
  URLs back into that file before linking them anywhere.
- [x] ✅ **Awesome-list patches prebuilt** — one-line patches + PR bodies
  for all three lists in [docs/submissions/](submissions/README.md),
  generated from fresh clones 2026-12-25 (Awesome-Ollama entry passes
  its `lint.py`, 0 errors). Note list 2's target changed:
  `royalpinto007/awesome-local-first` is gone (404); the patch targets
  the live successor `alantriesagain/awesome-local-first`.
- [ ] 🔒 **Submit the 3 awesome-list PRs**, spaced days apart, by applying
  the prebuilt patches in [docs/submissions/](submissions/README.md)
  (or the equivalent manual steps in [AWESOME-LISTS.md](AWESOME-LISTS.md)).
  Needs a token with public-repo write access.

## Phase 1 — launch week (days 1–7 after the demo recording)

Sequence matters: Hacker News first (technical audience judges the
README/demo), communities second, Product Hunt the same week while there
are results to quote. Copy for all of these is in
[LAUNCH-POSTS.md](LAUNCH-POSTS.md).

- [ ] 🔒 **Show HN** — title and body drafted. Post Tue–Thu morning
  (maintainer's timezone), then answer every comment for the first hours.
  Lead with the `quasnooze verify` numbers and the honest limitations
  paragraph — HN rewards candour and punishes marketing copy instantly.
- [ ] 🔒 **r/LocalLLaMA** — drafted. Angle: local-first, zero deps,
  Ollama-default, verifiable tool use. Follow the sub's self-promotion
  rules (relevant discussion first, no drive-by link drops).
- [ ] 🔒 **r/selfhosted** — drafted with a fit warning inside the draft:
  only post if the rules/thread context genuinely fit a single-user local
  app; a closed "does not fit" post costs more than it gains.
- [ ] 🔒 **Product Hunt launch** — tagline/description/first-comment
  drafted. Schedule it, line up day-one commenters (contributors from the
  Contributors wall are the honest first wave), reply to everything.
- [ ] 🔒 **Kick off build-in-public** — X/LinkedIn post #1 from the thread
  template in [LAUNCH-POSTS.md](LAUNCH-POSTS.md). Then one post per week:
  a shipped improvement, a caught failure, or a number someone can rerun.
  The Indian-language voice angle (Tanglish/Hinglish commands) is a
  legitimate differentiator for Indian audiences — claim only what
  [RESULTS.md](RESULTS.md) measures (synthetic utterances; physical-mic
  numbers withheld until hardware runs exist).

## Phase 2 — borrowed audiences (days 8–60)

- [ ] 🔒 **Creator seeding (3–5 small creators).** Criteria: 1k–50k
  subscribers, topics local AI / Ollama / self-hosting / Node.js; prefer
  creators whose audience can't be reached any other way. Send the DM
  template in [LAUNCH-POSTS.md](LAUNCH-POSTS.md): offer early access +
  the fault-injection clip + maintainer availability for questions.
  Disclose any perk; never pay for praise, stars or "reviews".
- [ ] 🔒 **MCP directory listings.** Submit the built-in MCP server to
  the major MCP directories *whose listing criteria you verify first*
  (each directory lists what the server actually exposes — tools,
  transports, approval model — no capability claims beyond
  [CAPABILITIES.json](CAPABILITIES.json)).
- [x] ✅ **SEO content map** — [docs/SEO-CONTENT-MAP.md](SEO-CONTENT-MAP.md)
  maps each long-tail query (#446) to its landing page or tracking issue.
- [x] ✅ **Alternatives/comparison page drafted** —
  [docs/submissions/alternatives-page-draft.md](submissions/alternatives-page-draft.md)
  (Quasnooze vs Hermes Agent vs OpenClaw; competitor cells sourced from
  their own READMEs, re-verify on publication day).
- [ ] 🔒 **Comparison/SEO pages** as their map rows graduate: every number
  links to [RESULTS.md](RESULTS.md) methods; planned features stay
  unclaimed until they ship.
- [ ] 🔒 **Weekly community ritual** — answer Discussions Q&A, greet
  first-time PR authors (the Welcome workflow greets first-timers on
  PRs/issues; check it is actually firing after the Actions-policy fix),
  ship one small release with notes (watchers subscribe for releases).

## Phase 3 — compounding (days 61–90)

- [ ] **Importer + migration guide** when issue #494 lands: a
  "Migrating from Hermes/OpenClaw-style setups" page that is genuinely
  useful (preview-first import, rollback bundle). Response protocol for
  competitor breakage: publish the helpful path once, on your own
  channels — never spam their threads/repos. (This is exactly how the
  incumbent grew; copy the helpfulness, not anything pushier.)
- [ ] **Skills catalog** when issues #476 + #368 land: the future
  `quasnooze-skills` repo (#488) becomes a discoverability surface of its
  own — every catalogue entry is a searchable page that links back.
- [ ] **Quarterly re-sweep** of the competitive set (the research that
  produced issues #471–#494): new repos, new features, dedupe against
  open issues before filing.

---

## Metrics — measure the funnel, not vanity

Update weekly (5 minutes). Repo traffic/referrers: Insights → Traffic
(14-day window — screenshot it weekly or the history is lost).

```sh
gh api repos/Quasynvo/Quasnooze --jq '{stars:.stargazers_count,watchers:.subscribers_count,forks:.forks_count}'
curl -s https://api.npmjs.org/downloads/point/last-week/quasnooze
```

| Week of | Stars | Watchers | Forks | npm installs (wk) | Top referrer | Note (what shipped/said) |
|---|---|---|---|---|---|---|
| 2026-12-__ | | | | | | baseline at plan adoption |
| | | | | | | |

Decision rules:

- **Traffic up, stars flat** → the landing page is the problem: fix the
  demo/hero, don't buy traffic.
- **Stars up, installs flat** → the ask is wrong: lead with
  `quasnooze verify` (works with no model) in the first screen.
- **Installs up, contributors flat** → the funnel after install is the
  problem: Discussions Q&A, good-first-issue hygiene, release notes.
- Optimize **stars per 1,000 visitors** and **installs per 1,000 stars**,
  never raw counts alone.

## Guardrails (non-negotiable)

- **Never** buy stars/watchers, run bots, or join engagement pods —
  GitHub removes them and it poisons every metric above.
- **Never** spam competitor repos, forums or comment sections. One
  helpful post on your own channels beats a hundred drive-bys.
- Every public number must come from [RESULTS.md](RESULTS.md) /
  `quasnooze verify` / the live registry — scripted assets are always
  labelled *scripted*; hardware numbers stay withheld until they exist.
- Every claim must survive [CAPABILITIES.json](CAPABILITIES.json)
  evidence rules: a `have` with no file behind it is a lie by this
  project's own standard.
- One entry per awesome-list PR, spaced submissions, match each list's
  format — see [AWESOME-LISTS.md](AWESOME-LISTS.md).

## Where the pieces live

| Piece | File |
|---|---|
| Paste-ready launch posts, threads, DMs, discussion seeds | [LAUNCH-POSTS.md](LAUNCH-POSTS.md) |
| Developer Series article/gist drafts (10) | [DISTRIBUTION-DRAFTS.md](DISTRIBUTION-DRAFTS.md) |
| Gist publisher (owner token) | `scripts/publish-gists.sh` |
| Awesome-list entries + PR bodies | [AWESOME-LISTS.md](AWESOME-LISTS.md) |
| Real-demo recording shot list | [DEMO-SHOTLIST.md](DEMO-SHOTLIST.md) |
| Measured numbers everything must quote | [RESULTS.md](RESULTS.md) |
| Internal growth loop (market research → proposals) | [GROWTH.md](GROWTH.md) |
