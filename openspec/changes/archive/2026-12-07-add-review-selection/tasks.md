## 1. Station

- [x] 1.1 Add `packages/stations/review` with `planReview`: scope, changed files and selection. Verify with tests on a real git repository covering every skip reason, renames, include and exclude, and an unrelated base.
- [x] 1.2 Read and match rules from the base commit. Verify with tests: matching and exclusion, rules on the head ignored, each invalid rule refused with its path.
- [x] 1.3 Group the reviewed files. Verify with tests at the thresholds: small bundle, one group per file, directory groups cut at 10 files and 800 lines.

## 2. CLI

- [x] 2.1 Add `review` settings to the config and `loopfab review <id> --preview`. Verify with CLI tests: printed plan, no build record, no build branch, refused without `--preview`, bad rule refused.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, validate the change and run `pnpm check`.
