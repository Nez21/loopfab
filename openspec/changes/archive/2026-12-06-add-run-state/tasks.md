# Tasks

## 1. Contract

- [x] 1.1 Add `RunState`, `RunStatus`, `StoredRun`, `RunConflict` and `RunStateError` to `@loopfab/contracts`, and an in-memory `RunState` to `./testing`. Verify with contract tests for create, update, conflict and list.

## 2. Git ref adapter

- [x] 2.1 Add `@loopfab/state-gitref` with `makeGitRunState(repository)`. Verify with tests on temporary repositories: round trip, history, checkpoint ref set and deleted, conflicts, invalid ids and paths, and that hooks do not run.
- [x] 2.2 Run `openspec validate add-run-state --strict` and `pnpm check`.
