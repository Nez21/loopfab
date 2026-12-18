# Tasks

## 1. Filter status listings

- [x] 1.1 Add the optional stage argument and validation in `apps/cli/src/command.ts`; add executable command tests in `apps/cli/src/__tests__/command.test.ts` for invalid values naming all accepted stages and for an ID combined with the option, both exiting 2.
- [x] 1.2 Update `apps/cli/src/status.ts` to select the requested top-level stage and preserve existing formatting and order; add status fixture tests in `apps/cli/src/__tests__/resume.test.ts` and other existing stage fixtures as needed to compare all five filtered listings with the unfiltered listing and check both empty messages.
- [x] 1.3 Add a user-facing entry under `## Unreleased` in `CHANGELOG.md` and verify it describes `loopfab status --stage`.
- [x] 1.4 Run the narrow CLI tests covering the change, then run `pnpm check` and resolve any failures.
