## Why

`loopfab spec` publishes a reviewed change on `loopfab/spec/<id>`, but `loopfab build` only takes an issue file. After merging the spec branch the user has to restate the change as an issue, and nothing stops the build agent from rewriting the spec it is meant to implement.

## What Changes

- The spec port describes how to implement a change: its folder, the prompt, and the files inside the folder the agent may edit.
- The OpenSpec adapter implements `openspec/changes/<id>` by working through `tasks.md` and ticking tasks; only `tasks.md` is editable.
- The build station accepts a fixed folder: a candidate that adds, changes or deletes any other path inside it ends as `gate-changed`.
- `loopfab build openspec/changes/<id>` builds a change committed at `HEAD`, using the folder name as the run ID.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spec-frameworks/draft`: describe how to implement a change.
- `spec-frameworks/openspec`: implement an OpenSpec change through its tasks.
- `stations/build`: keep a fixed folder unchanged apart from its editable files.
- `cli/build`: build a committed spec change folder.

## Impact

`packages/contracts` (`Spec.implementation`), `packages/adapters/spec-egm-openspec`, `packages/stations/build` (`BuildInput.fixed`), `apps/cli`.
