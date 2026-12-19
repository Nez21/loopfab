## Why

Any review finding ends the review `findings`, and the `feature` workflow sends every such review to a fix build. In the second self-hosted feature run, three reviews in a row found only low-severity test nits, and the workflow spent its whole step budget fixing them after verify had passed three times.

## What Changes

- Review findings below a fix severity no longer make a review `findings`. A review whose findings are all below it ends `clean` and still reports them.
- New setting `review.fixSeverity` (`critical`, `high`, `medium` or `low`), default `medium`. `low` keeps the old behaviour.
- `loopfab review` and step summaries say how many findings are below the fix severity.
- **BREAKING:** a review with only low findings now ends `clean` (exit 0) by default.

## Impact

- `packages/stations/review`: `ReviewInput.fixSeverity`, outcome computation.
- `apps/cli`: config, settings, review output, workflow review step.
