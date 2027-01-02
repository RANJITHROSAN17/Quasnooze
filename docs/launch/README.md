# Launch kit — Quasnooze AI Trust Challenge

Ready-to-use materials for the public launch of the [AI Trust Challenge](https://ranjithrosan17.github.io/Quasnooze/challenge/).
Everything here is original writing for Quasnooze. **Nothing in this folder posts,
submits, or announces anything by itself** — a human reviews, adapts to each
channel's current rules, and publishes.

| File | What it is |
|---|---|
| [`show-hn.md`](show-hn.md) | Show HN submission draft (title, URL, first comment). |
| [`blog-flagship.md`](blog-flagship.md) | The DEV/Hashnode article: "Your AI Agent Said It Saved Your File. How Do You Know It Actually Did?" |
| [`community-posts.md`](community-posts.md) | Reddit (r/LocalLLaMA, r/opensource, r/SideProject), LinkedIn, X thread, Product Hunt, and GitHub Discussion drafts, plus answers to common questions. |
| [`verify-library.md`](verify-library.md) | Feasibility assessment for extracting `verify-core` as `@quasynvo/verify`. |

## The one idea

> Your AI said "Done." Can it prove it?

The challenge turns Quasnooze's existing read-back verification playground into a
short game: judge simulated agent actions against independent evidence, get
graded instantly by the real engine, share your score. No install, account, or
API key — and no stored answers: every verdict is computed live by
`verifyWithAdapter` from `src/verify-core.js`.

## Seven-day launch calendar

| Day | Action | Objective |
|---|---|---|
| 1 | This PR merges; Pages redeploys (`site/**` push). Post the GitHub Discussion announcement. Capture baseline numbers (below) **before** posting anywhere. | Initial discovery |
| 2 | Publish the flagship article on DEV. Pin a comment with the challenge link. | Developer traffic |
| 3 | Share in r/LocalLLaMA and r/opensource **only where the subreddit's current rules allow project posts** (check the sidebar/wiki first; use the drafts in `community-posts.md`). | Feedback |
| 4 | Show HN submission (weekday morning US Pacific traditionally works best; follow HN's current guidelines). | Technical audience |
| 5 | Publish a short failure-demonstration post (challenge F03-style scenario walkthrough) wherever day 3–4 traction appeared. | Shareability |
| 6 | Introduce beginner-friendly contribution tasks: add a validated challenge scenario, improve an explanation, accessibility pass. File them as issues with acceptance criteria. | Contributions |
| 7 | Publish a results/lessons post: what the traffic looked like, what broke, what ships next. Honest numbers only. | Credibility |

Stagger deliberately: one channel per day beats everything at once, and each
wave's feedback can improve the next post.

## Thirty-day organic growth plan

- **Weeks 1–2:** Launch waves above; reply to every comment the same day; fix
  challenge bugs players find; collect scenario suggestions and add the best as
  new `VERIFICATION_CASES` (they become challenge cards automatically).
- **Week 3:** Republish the flagship article adapted for Hashnode; pitch the
  challenge to niche newsletters (see targets below) with the one-paragraph
  teaser in `community-posts.md`; submit Awesome-list PRs where the list's
  criteria fit (local-first AI, AI agents verification/safety categories).
- **Week 4:** Publish a follow-up engineering post ("what 1,000 challenge runs
  taught us about how people misjudge evidence" — only with real numbers from
  GitHub Traffic/referrers, no invented retention claims). Decide on the
  `@quasynvo/verify` extraction based on demand signals (issues asking for the
  verifier as a library).

## Measurement (honest baselines)

Capture these **before** day 1 posts, from authorized views only:
[Insights → Traffic](https://github.com/Quasynvo/Quasnooze/graphs/traffic)
(unique visitors, views, clones, referring sites), star count, and release
download counts.

| Metric | Baseline (pre-launch) | +24h | +72h | +7d | +14d | +30d |
|---|---|---|---|---|---|---|
| Unique visitors | | | | | | |
| Repo views / clones | | | | | | |
| New stars | | | | | | |
| Release downloads | | | | | | |
| External contributors | | | | | | |
| Meaningful issues/discussions | | | | | | |

Distinguish reach (views/referrers), engagement (stars, comments), adoption
(clones, downloads, installs), and retention (returning contributors). Do not
claim causation from timing alone, and do not add trackers to the site to chase
finer-grained numbers — aggregate GitHub traffic data is enough.

Internal targets worth aiming at (not forecasts): 100 visitors day 1;
1,000 by day 7; 50 stars by day 7; first external contributor scenario by
day 30.

## Maintainer-only GitHub configuration (not done by the PR)

Repository metadata is a human decision; run these after reviewing the copy:

```bash
gh repo edit Quasynvo/Quasnooze \
  --homepage "https://ranjithrosan17.github.io/Quasnooze/challenge/" \
  --description "Local-first AI desktop assistant that verifies its actions. Voice control, private AI, desktop automation and evidence-based execution with Ollama." \
  --add-topic ai-assistant --add-topic ai-agents --add-topic local-ai \
  --add-topic local-first --add-topic ollama --add-topic voice-assistant \
  --add-topic desktop-automation --add-topic ai-reliability \
  --add-topic tool-calling --add-topic computer-use --add-topic privacy \
  --add-topic windows --add-topic javascript --add-topic typescript
```

All topics listed describe shipped capabilities. (Deliberately not
`github-stars-growth` — people browsing that topic are not looking for an AI
assistant.)

Then, in the web UI (no API for this): **Settings → General → Social
preview → Edit** and upload `assets/social-preview-challenge.png`
(1280×640, rendered by `scripts/render-challenge-social.cjs`). The
challenge page's own `og:image` (`site/challenge/og-image.png`, 1200×630)
is already wired in `site/challenge/index.html`. `CONTRIBUTING.md` at the
repo root is auto-surfaced by GitHub in the About sidebar — no action
needed beyond keeping the README link to it.

## Demo video (storyboard; recording is a maintainer step)

A 12–20 second captioned clip, recorded from the real interfaces — never
fabricated footage. The deterministic path already exists:
`scripts/verify-demo.js` drives scripted browser previews.

| Time | Shot |
|---|---|
| 0–3s | Ask the assistant to save meeting notes to `notes.txt`. |
| 3–6s | The (simulated) tool reports success. |
| 6–10s | Independent read-back checks the workspace: file missing. |
| 10–14s | Verdict reveal: **CONTRADICTED**, with the evidence line. |
| 14–18s | A clean verified write: **VERIFIED** with matching read-back. |
| 18–20s | End card: "Take the AI Trust Challenge" + URL. |

On-screen caption throughout: *"Simulated failure scenario — real Quasnooze verifier."*
Export MP4 for the README/socials plus a still frame as the reduced-motion
fallback. The 1280×640 challenge social preview already exists
(`assets/social-preview-challenge.png`; regenerate any time with
`node scripts/render-challenge-social.cjs`).

Recording the challenge itself is deterministic: `scripts/check-challenge-ui.cjs`
plays full seeded decks in Chromium, saves screenshots to
`QUASNOOZE_CHALLENGE_SCREENSHOT_DIR`, and can record a demo session
(`recordVideo` context) — capture that as the clip above, then derive an
optimized GIF (keep it small enough for the README, e.g. 720p, ~12 fps,
palette-optimized):

```bash
ffmpeg -i demo.webm -vf "fps=12,scale=720:-1:flags=lanczos,palettegen" palette.png
ffmpeg -i demo.webm -i palette.png -lavfi "fps=12,scale=720:-1:flags=lanczos [x]; [x][1:v] paletteuse" demo.gif
```

## Awesome-list and newsletter targets (verify criteria before submitting)

- Awesome lists: local-first AI, Ollama ecosystem, AI agents safety/verification
  categories — submit only where Quasnooze plainly fits the list's stated rules.
- Newsletters/communities: local-LLM and open-source model roundups that accept
  project submissions; daily.dev squad submission once the article is live.

Each submission should lead with the challenge link (no install, no account) and one
honest limitation (Windows desktop is engineering preview; the web challenge is
simulated evidence judged by the real engine).
