## Why

Every review runs the same machinery whatever its size: a grouping turn at four files, two rounds per group, a filter turn per group with findings. A 30-line fix costs three to four turns, and a 40-file change gets the same two rounds per group as a 5-file one. Kilo, Anthropic's research system and our own runs agree that the effort should follow the size and risk of the change, chosen by explicit rules because agents judge effort badly.

This change picks an effort tier on the host before any agent runs. It is the first half of the review leader design; the leader's plan and judge turns build on the Led and Large tiers in a later change.

## What Changes

- The review plan picks one tier from the reviewed files: `none`, `solo`, `solo+`, `led` or `large`, from changed lines, file count and areas touched.
- Risk signals raise the tier by one, at most to `led`: existing tests changed, a spec change that spans two or more areas, or a file matching `review.sensitive` globs.
- `solo` reviews every file in one group with one round and no filter turn. `solo+` reviews every file in one group with the configured rounds and the filter. `led` reviews as today. `large` reviews as today with one round per group.
- `review.effort: auto | solo | led` in `.loopfab/config.yaml` and `--effort` on `loopfab review` force the tier; `auto` is the default.
- `loopfab review --preview` prints the tier, the numbers it came from and the signals; `loopfab review` prints the tier with the outcome.
- A rerun with a different tier starts a new review.

## Capabilities

### Modified Capabilities

- `stations/review`: effort tiers, grouping and rounds per tier.
- `cli/review`: `--effort`, `review.effort`, `review.sensitive`, tier in preview and output.

## Impact

- `packages/stations/review`: new `effort.ts`; `planReview` takes the effort settings and the spec change; the record keeps the tier.
- `apps/cli`: config keys, flag, preview and output lines; `examples/full/.loopfab/config.yaml`.
- Workflow review steps use the configured effort.
