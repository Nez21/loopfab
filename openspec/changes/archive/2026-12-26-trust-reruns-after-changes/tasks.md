# Tasks

## 1. Build after clarify

- [x] 1.1 Replace `BuildInput.revision` with `replaces` in `packages/stations/build` and its callers; build tests on real Git cover an earlier build replaced, a branch moved meanwhile, a missing branch and an unchanged first build
- [x] 1.2 Pass the workflow's latest build commit for build steps without `feedback`; a workflow test runs `clarify` → `build` with the real build station on a real repository and fails without the fix, and another covers a branch from outside the workflow

## 2. Tests that stop loading

- [x] 2.1 Report failing cases without a token in the earlier tests' run as regressions; tests cover a file that does not load, two cases with one name, a case without a name, a planned token still ignored, and the case in the build's feedback
- [x] 2.2 Fail scenarios that lose their case on a frozen rerun; tests cover a file that does not load after a repair, a scenario that never had a case, and a `not-testable` scenario
- [x] 2.3 Keep the published commit when the plan changes; tests cover a quota pause after a new plan, and a conflict after which the next run does not reuse the dropped tests

## 3. Finish

- [x] 3.1 Run a real test file that fails on import through the configured runners (`node --test` and Vitest) and confirm that the JUnit they write gives a regression
- [x] 3.2 Update `packages/stations/verify/AGENTS.md`, `apps/cli/AGENTS.md` and `CHANGELOG.md`; `pnpm check` exits 0
