## Context

The review station (`runReview`) reviews a base..head range of commits and records its progress per id under a stage namespace. Workflows already record each stage run under `<workflow>-<step>-<n>` and keep one `feedback` text (failed build output or an approval rejection) for the next feedback step. The build station always builds from `base` and publishes by creating `loopfab/build/<id>`.

## Goals / Non-Goals

**Goals:** review inside workflows; send findings back to the build agent; keep review from blocking a run.

**Non-Goals:** OpenSpec verify as a reviewer (its own change); routing by severity; learning rules from feedback.

## Decisions

- **Review is a stage step.** `{ stage: review, on }` uses an agent, so it counts against `maxSteps`. It can't be the start step and can't take `feedback`. Outcomes: `clean`, `findings`, `incomplete`; `quota` pauses.
- **Range.** Base is the latest published spec commit, or the workflow base when the workflow has none, so `feature` reviews the implementation, not the spec it implements. Head is the latest build or archive commit. Review rules and selection come from the config at the workflow base, and rounds come from `review.rounds` or the default.
- **Record.** The review station records under the step namespace with the work item id, the same way build and spec steps do. A bad rule fails the step with `StageFailure` (`input`, `plan-review`) carrying the reason; fixing the rule needs a new run because rules come from the base.
- **Findings feedback.** A `findings` outcome sets the workflow feedback to the branch and head followed by one line per kept finding (`- [severity category] path:start-end: message` and any suggestion). `clean` and `incomplete` leave the feedback unchanged.
- **Feedback build.** A build step with `feedback: true` needs a published build and feedback, otherwise the workflow stops with a note. It starts from the latest build commit, keeps the fixed change folder when the workflow published a spec, and appends `Address this feedback on the current build:` and the feedback to its prompt. The station gets `revision: true`, so it publishes with a compare-and-swap move of `loopfab/build/<id>` from that commit; a moved branch is `branch-conflict`.
- **Built-ins.**
  - `feature`: spec → build; build `published` → review, `check-failed` → revise; review `clean`/`incomplete` → archive, `findings` → fix; fix (build, feedback) `published` → review; revise (spec, feedback) `published` → build; archive `archived` → done.
  - `fix`: build `published` → review; review `clean`/`incomplete` → archive, `findings` → repair; repair (build, feedback) `published` → review; archive `archived`/`skipped` → done.
    Incomplete reviews archive so review never blocks; findings that survive the budget end `budget-exhausted` with the build branch kept.

## Risks / Trade-offs

- Nit-level findings can spend fix rounds. The filter drops disproved findings; severity routing can come later.
- A long review/fix loop exhausts `maxSteps` (default 6): `feature` with one fix uses spec, build, review, fix, review = 5.

## Migration Plan

None. A paused run continues with the workflow definition from its base config.
