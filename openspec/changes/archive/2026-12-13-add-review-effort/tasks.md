## 1. Station

- [x] 1.1 Add `effort.ts`: areas, test paths, signals and tier choice. Verify with unit tests on each tier boundary, each signal, the one-step raise and both overrides.
- [x] 1.2 Plan with the tier: `planReview` takes the effort settings and `conformance`, returns `effort`, and groups solo tiers into one group. Verify with plan tests.
- [x] 1.3 Run per tier: no grouping turn in solo tiers, rounds per tier, skipped filter in solo, `effort` in the record and a new review when it changes. Verify with station tests.

## 2. CLI

- [x] 2.1 Add `review.effort`, `review.sensitive` and `--effort`, pass them to preview, review and workflow steps. Verify with config and settings tests.
- [x] 2.2 Print the tier in the preview and the review output. Verify with CLI tests.
- [x] 2.3 Document both keys in `examples/full/.loopfab/config.yaml`.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, run `pnpm check`, archive.
