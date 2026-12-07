## 1. Port and adapter

- [x] 1.1 Add `Spec.archive(id)` to the contract and the fake. Verify with contract tests.
- [x] 1.2 Return the OpenSpec archive command and allowed paths. Verify the command against a real OpenSpec project in a VM in the adapter smoke: unfinished tasks fail, a finished change archives and validates.

## 2. Station

- [x] 2.1 Add `packages/stations/archive` with `runArchive`. Verify with fake-sandbox tests: archived, skipped, archive-failed, timed out, path outside the allowed prefixes, folder left in place, branch moved.

## 3. Workflow

- [x] 3.1 Add `{ tool: archive }` steps, their validation, the built-in archive steps, status and run output. Verify with config and runner tests: feature archives, fix skips, nothing to archive stops, archive does not count against `maxSteps`.
- [x] 3.2 Run the `feature` workflow with archive against a real model in the opt-in CLI smoke.

## 4. Wrap up

- [x] 4.1 Update AGENTS.md and CHANGELOG, validate the change and run `pnpm check`.
