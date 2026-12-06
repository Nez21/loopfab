## Why

When a build of a published spec fails, the spec may be what is wrong. The `revise` step of a workflow needs the spec stage to take that feedback and revise the existing change, instead of drafting a new one from the issue.

## What Changes

- The spec station accepts optional feedback. With feedback, the base must already hold the draft directory, the agent gets the framework's revision prompt, and the published commit updates `loopfab/spec/<id>` from the base instead of creating the branch.
- The `Spec` port gains `revise(item, feedback)`, which returns a draft description like `draft(item)` with a revision prompt.
- The OpenSpec adapter's revision prompt asks the planner to revise the change with EGM resolve, keeping agreed scope unless a user decision changes it.
- The run record keeps a digest of the feedback, so a resumed run refuses different feedback.

## Capabilities

### Modified Capabilities

- `stations/spec`: revise a published spec from feedback.
- `spec-frameworks/draft`: describe a revision.
- `spec-frameworks/openspec`: revise an OpenSpec change.

## Impact

- `packages/contracts`: `Spec.revise`, fake updated.
- `packages/adapters/spec-egm-openspec`: revision prompt.
- `packages/attempt`: `publishTree` can update a branch from an expected commit.
- `packages/stations/spec`: `SpecInput.feedback`, revision validation, record field.
- No CLI change; the workflow runner is the first caller.
