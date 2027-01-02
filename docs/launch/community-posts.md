# Community post drafts

Ready-to-adapt drafts for launch week. **Before posting anywhere, re-read that
community's current rules** (self-promotion, AI-content, and link policies
change often). Lead with the challenge experience — it is genuinely fun to play — then the engineering idea. Never post the same text verbatim to
multiple communities on the same day.

---

## Reddit — r/LocalLLaMA

**Title:** I turned my AI assistant's verification layer into a challenge: can you catch it falsely reporting success?

**Body:**

I build Quasnooze, a local-first desktop assistant (Ollama by default). One
thing frustrated me early on: agents reporting "Done!" for actions that never
landed — a file that wasn't written, a reminder that silently failed.

So every action gets read back independently (file bytes/hashes, store
records, recomputed answers) and the reply carries a verdict: VERIFIED,
CONTRADICTED, or UNVERIFIED when no trustworthy read-back exists.

I turned the verifier's fault-injection cases into a small game — the AI Trust
Challenge. You see the agent's claim plus the independent evidence and call
the verdict; the real engine grades you in-browser. No install or account:
https://ranjithrosan17.github.io/Quasnooze/challenge/

The UNVERIFIED cases are the ones that trip people up (adapter died → no
proof → "done" isn't earned). Curious how you'd define read-back for the tools
your agents use — what's your hardest-to-verify action?

(Desktop app is Windows, engineering preview. Web challenge is simulated
evidence judged by the real engine.)

---

## Reddit — r/opensource

**Title:** Show r/opensource: a challenge built on my assistant's real verification engine

**Body:**

Maintainers here will appreciate the problem: contributors (and agents) report
work as done before it's actually done. Quasnooze, my local-first AI assistant,
fights this by reading every action result back independently and only letting
replies say "done" when the evidence agrees.

The AI Trust Challenge (https://ranjithrosan17.github.io/Quasnooze/challenge/) is
that verifier as a game: judge simulated claims against read-back evidence,
graded live by the shipped engine. The scenario pool is the project's own
fault-injection suite — and it's open data. If you can break the verifier with
a scenario it's missing, that's a ready-made good first issue.

MIT licensed, no CLA, contributions welcome — especially new validated
scenarios and accessibility improvements to the challenge page itself.

---

## Reddit — r/SideProject

**Title:** I turned my project's core feature into a tiny game so people get it by playing it

**Body:**

Side project lesson learned the hard way: explaining "independent read-back
verification" takes a paragraph; playing three rounds of it takes twenty
seconds.

The feature: my local AI assistant doesn't trust its own tool results — it
reads the file/store back and only says "done" when evidence agrees. The game:
the AI Trust Challenge. Given a claim ("Created report.txt") and the
independent evidence ("ENOENT — file missing"), you call VERIFIED /
CONTRADICTED / UNVERIFIED. The real engine grades you; decks have no stored
answers.

Takes a minute, no sign-up: https://ranjithrosan17.github.io/Quasnooze/challenge/

Scored 4/5 on my first run, which was humbling. What did you score?

---

## LinkedIn (founder story)

I spent the last stretch building Quasnooze, a local-first AI assistant that
runs on your own machine. Somewhere along the way I noticed something I
couldn't unsee:

Our AI tools are very confident. "Done! Saved successfully!" — while the file
simply doesn't exist.

So I built the opposite habit into the product: never trust the claim. Every
action is read back independently — bytes, hashes, records — and the answer
comes with evidence: VERIFIED, CONTRADICTED, or honestly UNVERIFIED.

Today I'm launching that idea as the AI Trust Challenge: a short
interactive test where you judge simulated agent claims against the evidence
and the real verification engine grades you. No install, no account.

It takes a minute, and the UNVERIFIED rounds are sneakily hard:
https://ranjithrosan17.github.io/Quasnooze/challenge/

If you're building with AI agents, I'd love to hear which failure modes you'd
add. And if it resonates, a GitHub star genuinely helps other developers find
the project: https://github.com/Quasynvo/Quasnooze

---

## X launch thread

**1/** Your AI agent just said "Done!" ✍️

How do you know it's true?

I built a short challenge around the verification engine in my local-first assistant: judge the claim against independent evidence, and the real engine tells you if you were right. 🧵

https://ranjithrosan17.github.io/Quasnooze/challenge/

**2/** The setup: an agent claims "Created report.txt". The independent read-back says: ENOENT — file missing on disk.

Verified, Contradicted, or Unverified?

Most people over-trust the claim. The read-back is the only part that can't lie to you.

**3/** Quasnooze's rule for every action: the reply is built from the read-back, never from the tool's say-so.

🟢 VERIFIED — evidence agrees
🔴 CONTRADICTED — evidence disagrees; no "done"
🟡 UNVERIFIED — no trustworthy read-back; fail closed

**4/** The hardest cases aren't the lies — they're the UNVERIFIED ones. Adapter died, snapshot timed out, no read-back defined. "Probably fine" is not a verdict.

Fail closed is a design choice. Maybe the most important one in agent UX right now.

**5/** Every scenario in the challenge is a real fault-injection case from the project's conformance suite — truncation, hash mismatches, duplicates, wrong values, substring traps in numeric answers.

The deck stores no answers. Verdicts are computed live by the shipped engine.

**6/** Take the challenge (no install, no account): https://ranjithrosan17.github.io/Quasnooze/challenge/

Then tell me your score — and which failure mode your own agent needs next. 👇

Repo (MIT): https://github.com/Quasynvo/Quasnooze

---

## Product Hunt

**Tagline:** Your AI said "Done." Can it prove it?

**Description:**

Quasnooze is a local-first AI desktop assistant that verifies its own actions. Instead of trusting tool success reports, it reads every result back independently — file bytes and hashes, store records, recomputed answers — and labels each action VERIFIED, CONTRADICTED, or UNVERIFIED with evidence.

The AI Trust Challenge turns that engine into a short game: judge simulated agent claims against read-back evidence and get graded live by the real verifier. No install, account, or API key.

The assistant itself runs locally with Ollama (voice control, desktop automation, tasks/reminders/files on your machine; Windows desktop is an engineering preview). MIT licensed.

**First comment:** Built this after one too many "successfully saved!" messages for files that never existed. The challenge scenarios are the project's actual fault-injection cases — duplicates, truncations, hash mismatches, missing adapters. Would love your score and your missing failure modes!

---

## GitHub Discussion announcement (launch day)

**Title:** 🎉 The AI Trust Challenge is live

Your AI said "Done." Can it prove it?

Today we're launching the [AI Trust Challenge](https://ranjithrosan17.github.io/Quasnooze/challenge/) — a short interactive test built on Quasnooze's verification engine. Judge simulated agent actions against independent read-back evidence; the real engine grades every verdict live in your browser.

- ⚡ Quick Challenge: 5 scenarios
- 🔬 Full Challenge: 12 scenarios, trickier evidence
- 🔗 Every challenge is shareable by seeded link; every scenario by deep link
- 🧑‍💻 No install, account, API key, or tracking — answers never leave the page

Try it, post your score, and tell us which scenario fooled you. The best counterexamples become new fault-injection cases — see `docs/launch/` in the repo if you want the full launch notes, and good-first-issue labels if you'd like to contribute a scenario, an explanation improvement, or an accessibility pass.

Star-worthy? The repo is https://github.com/Quasynvo/Quasnooze — stars genuinely help other developers discover the project.

---

## Suggested responses to common questions

**"Is this real, or a quiz with baked-in answers?"**
Real engine, simulated evidence. Decks carry no verdicts — each reveal runs
`verifyWithAdapter` against a synthetic read-back snapshot, and the scenario
pool is the same fault-injection suite the conformance tests execute.

**"Why is 'permission denied' UNVERIFIED and not CONTRADICTED?"**
Because nothing executed, so there is no read-back to contradict the claim —
and the honest tool claim in that scenario is "skipped", which is accurate.
UNVERIFIED means "no trustworthy evidence either way", which is exactly right
when the gate stops the action before it starts.

**"Does the score mean the engine is good/bad?"**
No — your score is your prediction accuracy. The engine's own record (faults
caught vs. silent wrong-successes) is measured live in the verification
playground at `/demo/verify.html`, with no hardcoded totals.

**"Can I run Quasnooze without Windows?"**
The assistant's core runs anywhere Node 22+ does (web UI, CLI, local models
via Ollama). The native desktop companion is Windows-only and still an
engineering preview — the challenge needs no installation at all.

**"Is there a library version of the verifier?"**
`src/verify-core.js` is already a portable, zero-dependency module (the site
copy is generated from it). Whether it becomes a published package is under
evaluation — see `docs/launch/verify-library.md`.
