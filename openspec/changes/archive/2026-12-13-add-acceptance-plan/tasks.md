## 1. Spec port

- [x] 1.1 Add `SpecScenario`, `SpecScenarios` and `Spec.scenarios` to `@loopfab/contracts`, and give the spec fakes a `scenarios` member. Verify with `pnpm nx run-many -t typecheck`.
- [x] 1.2 Implement `scenarios(id)` in the OpenSpec adapter with tests on recorded `openspec show` output (ADDED, MODIFIED, REMOVED, RENAMED, unknown change, unreadable output). Verify with `pnpm nx test @loopfab/spec-egm-openspec`.

## 2. Acceptance plan

- [x] 2.1 Create `@loopfab/verify` with `scenarioToken` and `planAcceptance`, tests and `AGENTS.md`. Verify with `pnpm nx test @loopfab/verify`.

## 3. Wrap-up

- [x] 3.1 Update the adapter `AGENTS.md`, run `pnpm check` and `openspec validate add-acceptance-plan --strict`.
