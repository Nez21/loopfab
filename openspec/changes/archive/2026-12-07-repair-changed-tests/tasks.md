# Tasks

## 1. Build station

- [x] 1.1 Return `tests-changed` with every changed existing test from intake when no other gated path exists. Verify with build station tests that a lockfile or fixed-folder change still ends as `gate-changed` even with test changes beside it.
- [x] 1.2 Repair `tests-changed` candidates in the same session within `maxRepairs`, record `testRepairs`, and end as `gate-changed` without budget. Verify a repaired candidate is checked and published, the prompt names the paths, the budget is shared with check repairs, and a resumed run keeps the count.

## 2. Wrap up

- [x] 2.1 Update the build station AGENTS.md and the CHANGELOG, run `pnpm check` and validate the change.
