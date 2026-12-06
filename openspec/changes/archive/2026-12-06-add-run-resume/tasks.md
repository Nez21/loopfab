# Tasks

## 1. Build station

- [x] 1.1 Record progress, checks, checkpoint and session in `RunState`, and add `loadRun`. Verify with tests for the saves of a new run, quota, repairs, finishing and conflicts.
- [x] 1.2 Resume a recorded run from its checkpoint and session. Verify with tests for resume after quota on the first turn and during a repair, a running record, a changed body or base, and a finished run.

## 2. CLI

- [x] 2.1 Continue, refuse and report runs through `@loopfab/state-gitref`, and drop the report folder. Verify with CLI tests.
- [x] 2.2 Add `loopfab status [id]`. Verify with CLI tests.
- [x] 2.3 Extend the opt-in smoke test with a quota pause followed by a resumed run, and a real repair.
- [x] 2.4 Run `openspec validate add-run-resume --strict` and `pnpm check`.
