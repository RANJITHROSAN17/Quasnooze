---
name: Verification failure
about: Report a situation where Quasnooze reported success incorrectly, or missed a failure it should have caught.
title: "[verify] "
labels: ["verification", "trust"]
assignees: []
---

## What happened

Describe the situation where Quasnooze reported a result that did not match
what actually happened. Be specific about what was claimed and what the world
showed.

## Expected verdict

What verdict Quasnooze should have produced (`verified`, `contradicted`, or
`unverified`), and why.

## Actual verdict

What verdict Quasnooze actually produced.

## Reproduction

The most valuable contributions are **reproducible counterexamples**. Provide
the exact steps to reproduce, ideally as a minimal scenario that can be added
to `scripts/verify-benchmark.js` or `test/verify.test.js`.

```bash
# commands to reproduce
```

If you can, include the output of:

```bash
node scripts/verify-benchmark.js --json
```

## Tool / action involved

Which tool or action was being verified (e.g. `write_file`, `calculator`,
`add_task`, a workflow, a desktop action).

## Environment

- Quasnooze version / commit:
- OS:
- Node version:
- Model provider (if any):

## Impact

What went wrong because of the wrong verdict? Did a silent wrong-success reach
the user?

## Additional context

Anything else that helps understand the failure — logs, screenshots, the file
content before and after, etc.

---

Thanks for helping make Quasnooze hold itself to the same standard it applies
to AI agents. If something was not verified, we want to know. If something
failed, we want to show it.
