# Tasks

## 1. CLI status details

- [x] 1.1 Update `apps/cli/src/__tests__/command.test.ts` beside the existing status tests. Replace its ID-plus-stage refusal assertion with regression coverage for the selected detail output and both missing-run diagnostics. Cover all five stage renderers and a workflow with a stored child record. Confirm the new coverage fails before the fix.
- [x] 1.2 Route ID-plus-stage calls through the selected detail path in `apps/cli/src/command.ts` and `apps/cli/src/status.ts`. Share stage detail formatting with the full ID view and report the distinct exit 1 diagnostics. From `apps/cli`, run `pnpm exec vitest run src/__tests__/command.test.ts` and confirm the status tests pass.
- [x] 1.3 Add an entry under `## Unreleased` in `CHANGELOG.md` describing stage selection by work item ID.

## 2. Repository checks

- [x] 2.1 Run `pnpm check` and report the result. The old acceptance test for the ID-plus-stage refusal is expected to fail until Verify retires it. Record that result if it occurs.
