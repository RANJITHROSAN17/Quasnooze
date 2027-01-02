# Show HN submission draft

**Title**

> Show HN: Quasnooze AI Trust Challenge – catch an AI falsely reporting success

**URL**

> https://ranjithrosan17.github.io/Quasnooze/challenge/

**First comment (post immediately after submitting, in your own voice)**

Hi HN, I build Quasnooze, a local-first AI desktop assistant. The idea behind
this challenge came from a pattern I kept seeing in agent tooling: the tool says
"success", the model says "Done", and nobody checks.

So Quasnooze verifies actions by reading the result back independently — file
bytes and hashes, store records, recomputed answers — and its replies carry a
verdict: VERIFIED, CONTRADICTED, or UNVERIFIED when no trustworthy read-back
exists.

The Trust Challenge turns that verifier into a small game. You get a simulated
agent action and its claim ("Created report.txt"), plus the independent
read-back evidence ("ENOENT — file missing on disk"), and you call the verdict.
Your answer is graded by the actual engine running in your browser — the deck
stores no answers, and every scenario is one of the 24 fault-injection cases
our conformance suite runs.

No install, account, or API key. The same verifier core also ships in the repo
as a zero-dependency module if you want to poke at it:
`src/verify-core.js` (`verifyWithAdapter` + per-action read-back evaluators).

I'd genuinely value feedback from people building agents: which failure modes
am I missing? Wrong-recipient sends? Partial batch operations? Race conditions
between write and read-back? The scenario pool is data — good counterexamples
become new cases automatically.

Limitations, honestly: the scenarios are simulated snapshots (by design — no
one's files are touched), and the Windows desktop app is still an engineering
preview. Happy to answer questions about the read-back model, the fail-closed
UNVERIFIED cases, or why we refuse to let a reply say "done" without evidence.

---

## Posting notes (do not publish this section)

- Submit on a weekday morning Pacific; avoid Fridays/weekends.
- Reply to every substantive comment the same day; concede good counterexamples
  and add the best ones as issues/cases.
- Do not ask for upvotes anywhere; do not submit twice.
- If traction comes, update the day-7 lessons post with real traffic numbers
  from GitHub Insights (see `README.md` in this folder).
