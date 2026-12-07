## 1. Build station

- [x] 1.1 Drop test protection and the test-repair turn; return `changedTests` from intake and carry them on the outcome. Verify with build tests for modified, deleted and renamed tests publishing.
- [x] 1.2 Keep every fetched candidate at `refs/loopfab/candidates/build/<id>/<commit>` and record `candidates` in `progress.json`. Verify with tests for gate-changed, check-failed and resumed runs.

## 2. Review and CLI

- [x] 2.1 Add the changed-tests line to the review prompt. Verify with a station test on the prompt.
- [x] 2.2 Print changed tests and the kept candidate in build output and status. Verify with CLI tests.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, run `pnpm check`, validate and archive.
