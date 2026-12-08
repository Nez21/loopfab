## 1. CLI

- [x] 1.1 `--feedback <file>` on `loopfab build`: read and validate the file, round discovery, base from `loopfab/build/<id>`, revision build in namespace `build-feedback-<n>`, rerun hint. Verify with unit tests: new round publishes on the branch head with the feedback prompt; finished round starts the next; unfinished round continues; changed feedback, missing branch, blank and oversized feedback are refused.
- [x] 1.2 `loopfab status <id>` shows feedback rounds. Verify with a unit test.

## 2. Wrap-up

- [x] 2.1 `apps/cli/AGENTS.md`, CHANGELOG, `pnpm check`, validate.
