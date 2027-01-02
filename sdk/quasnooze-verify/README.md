# `quasnooze-verify`

Portable, zero-dependency read-back verification SDK core from [Quasnooze](https://github.com/Quasynvo/Quasnooze).
Runs identically in Node.js (>=22), browsers, and edge runtimes with zero host imports.

## Minimal Usage

```js
import { verifyWithAdapter, evaluateWriteReadBack, runVerificationSuite } from "quasnooze-verify";

const verdict = await verifyWithAdapter({
  action: "write_file",
  args: { path: "notes.md" },
  claimed: { ok: true, output: "saved" },
  adapter: () => evaluateWriteReadBack({ expected: "hello", actual: "hello" }),
});
console.log(verdict.status); // "verified"

const suite = await runVerificationSuite();
console.log(suite.faultsCaught, "/", suite.faultTotal); // 20 / 20
```

Missing, throwing, or invalid-status adapters always fail closed to `"unverified"`.
