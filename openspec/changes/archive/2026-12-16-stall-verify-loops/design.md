## Context

Verify steps in one workflow share a namespace and keep their acceptance tests, so consecutive verify steps judge the same scenarios. The workflow record keeps one entry per step, with only the outcome tag for verify.

## Decisions

- **Count fails and regressions.** Both go to the repair build as feedback, so both are what a repair should reduce. `missing`, `inconclusive` and `blocked` items aren't the builder's to fix.
- **Compare with the previous verify step only.** One repair that doesn't lower the count is the signal. Waiting for two non-improving repairs costs a full build and verify, often more than 20 minutes, for little extra certainty.
- **Only failed after failed.** A verify step after a `passed`, `blocked` or `inconclusive` one starts a new loop, for example after review findings send the change back to the build.
- **A new end, not `stop`.** `stalled` exits 4 like `stop` and `budget-exhausted`, but the record and status show why the loop ended.

## Risks

- A repair that fixes one scenario and breaks another keeps the count the same and stalls the run, even though the build changed. That's accepted: the user decides what to do next with the status in front of them.
