## Why

`loopfab review` runs on its own after a workflow ends, so its findings never reach the build. A workflow should be able to review the build it just published, send findings back to the build agent, and review the fix, without a person in the loop.

## What Changes

- A workflow step `{ stage: review }` reviews the latest published build, from the latest published spec commit (or the workflow base) to the latest build commit, and routes `clean`, `findings` or `incomplete`. Findings become the workflow feedback.
- A build step with `feedback: true` revises the published build: it starts from the latest build commit, its prompt adds the feedback, and publishing moves `loopfab/build/<id>` forward instead of creating it.
- The build station gains a `revision` input that publishes by moving the build branch from the base.
- The built-in `feature` and `fix` workflows review after a published build, fix findings with a feedback build step, and archive once the review is clean or incomplete.
- **BREAKING** for workflow users: built-in workflows now spend agent steps on review, so they reach `maxSteps` sooner.

## Capabilities

### Modified Capabilities

- `stations/build`: revise a published build.
- `cli/workflow`: review steps, feedback build steps, built-ins that review.
- `cli/config`: declare review steps; `feedback` allowed on build steps.

## Impact

`packages/stations/build` (model, index), `apps/cli` (workflow, workflow-run, summary, command, main), tests, the CLI smoke, `examples/full`, CHANGELOG.
