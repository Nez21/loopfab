# @loopfab/archive

Archives a built spec change with no agent. The spec port's `archive(id)` gives the command, the change folder and the path prefixes it may change; the station runs the command in a fresh offline VM on a clone of the build commit, checks the result, and moves the build branch from the build commit to the archive commit with compare-and-swap.

- Depends on `@loopfab/attempt`, `@loopfab/contracts`, `@loopfab/sandbox` and `effect` only (`type:station`).
- Outcomes: `archived`, `skipped` (the build commit has no change folder), `archive-failed` (command exit or timeout, with its output), `invalid-candidate` (no change, a path outside the prefixes, the folder left in place, or a bad tree mode) and `branch-conflict`.
- There is no run record: a rerun repeats the step.
- Tests run against `makeSandboxFake` and a real git repository; the OpenSpec command itself is covered by the adapter smoke and the CLI smoke.
