## Why

The build stage starts from an issue, but most issues are too vague to build from. A spec stage should turn an issue into a reviewed spec change first. An agent cannot write a good spec in one shot: it needs the user to settle scope and behaviour it cannot infer from the issue or the repository, so the stage must let the agent interview the user.

## What Changes

- Move the station plumbing shared by build and spec (scratch Git, agent session, capture, intake, check VM, publish, run record helpers) into a new library `@loopfab/attempt`. The build station keeps its gate rules, repair prompt and record schema. `BuildFailure` becomes `StageFailure`.
- Add the spec station `@loopfab/spec`. It runs one agent session that drafts the spec described by the `Spec` port, checks the draft in a fresh offline VM, repairs it from the listed problems, and publishes only the draft directory as one host-authored commit on `loopfab/spec/<id>`.
- Let the agent ask the user questions: it writes them to a file in the guest and ends its turn; the station pauses the run with the questions, and a later call with the user's answers resumes the same session.

## Capabilities

### New Capabilities

- `stations/spec`: draft, interview, check, repair and publish a spec for one work item.

### Modified Capabilities

- `cli/run`: a stage failure is reported as `StageFailure`.

## Impact

- New packages `packages/attempt` (`type:lib`) and `packages/stations/spec` (`type:station`).
- `@loopfab/build` no longer exports `BuildFailure`; the CLI catches `StageFailure`.
- No CLI command yet: `loopfab spec`, answering questions and stage namespaces for refs follow in `add-spec-cli`.
