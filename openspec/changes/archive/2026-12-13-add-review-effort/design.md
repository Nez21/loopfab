## Context

`planReview` freezes base and head, decides each file and groups them by directory. `runReview` then asks the model to regroup four or more files, runs `rounds` independent rounds per group and one filter turn per group with findings. Nothing depends on the size of the change except the grouping.

## Goals / Non-Goals

**Goals:**

- Fewer turns for small changes, bounded turns for very large ones.
- A tier the user can see before running and can override.

**Non-Goals:**

- The leader's plan, briefs, lenses and judge turn. Led and Large keep today's grouping and filter until `add-review-leader`.
- Folding conformance into the solo reviewer's prompt. Conformance stays its own turn in every tier.
- Configurable thresholds. They stay constants until real runs show they need tuning.

## Decisions

- **Inputs.** `L` is the sum of changed lines of reviewed files, `F` the number of reviewed files, `P` the number of areas. An area is the first two directory segments of a path (`packages/stations` for `packages/stations/review/src/a.ts`, `src` for `src/a.ts`, `.` for a root file). Two segments keep monorepo packages apart without a manifest lookup.
- **Tiers.** No reviewed file: `none`. `L ≤ 200`, `F ≤ 5`, `P = 1`: `solo`. `L ≤ 800`, `F ≤ 20`: `solo+`. `L ≤ 4000`, `F ≤ 80`: `led`. Otherwise `large`.
- **Signals.** `tests`: a reviewed file that existed at the base and is a test by the build station's test path rule (`__tests__/`, `test/`, `tests/`, `test_*`, `*.test.*`, `*.spec.*`, `*_test.*`, `*_spec.*`). `spec`: the spec change exists at the head and `P ≥ 2`. `sensitive`: a reviewed file matches a `review.sensitive` glob. Any signal raises `solo` to `solo+` and `solo+` to `led`, once.
- **Overrides.** `effort: solo` uses `solo` for any non-empty review. `effort: led` uses `led`, or `large` when the size says so. Signals are still listed but don't change a forced tier.
- **Per tier.** `solo` and `solo+` put every reviewed file in one group and skip the grouping turn. `solo` runs one round and records the filter as `skipped` so its findings stay. `large` runs one round per group. `solo+` and `led` use the configured rounds.
- **Spec change in the plan.** `conformance` moves from `ReviewInput` to `ReviewPlanInput`, and `planReview` checks the folder at the head once. The preview passes it too, so preview and run pick the same tier.
- **Record.** `Progress.effort` keeps the tier. A recorded review with a different tier is not the same scope and starts over; records without the field are treated as matching so old paused reviews resume.
- **Thresholds.** Constants in `effort.ts`, documented in `examples/full`.

## Risks / Trade-offs

- A single solo round misses what a second round would find → solo only covers changes of at most 200 lines in one area, and any risk signal moves it to `solo+`.
- One `solo+` group of up to 20 files is larger than today's 10-file cap → it is bounded at 800 lines, today's per-group line limit.
- `large` drops to one round → the leader change adds cross-shard lenses for this tier.
