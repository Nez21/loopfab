## Context

A workflow builds from the published spec commit. If the build's check fails, the `revise` step runs the spec stage again with the failed checks as feedback. The base of that spec run is the spec commit, so the change folder already exists.

## Goals / Non-Goals

**Goals:** revise an existing draft from free-text feedback, publish the revision on the same branch, keep the interview, check, review and repair behaviour unchanged.

**Non-Goals:** formatting build checks into feedback (the workflow runner does that); separate record ids for repeated stage runs (the workflow runner adds them for both stations); a CLI flag.

## Decisions

- **Feedback is text.** The station doesn't know about builds. The caller formats it; the station refuses empty feedback and feedback above 64 KiB.
- **The port owns the prompt.** `revise(item, feedback)` returns `{directory, prompt, reviewers?}`. The station refuses a revision whose directory differs from `draft(item).directory`, so checks and publication keep using one folder.
- **The base must hold the draft.** A revision of a base without the directory is an input failure, `validate-revision`, before any VM starts.
- **Publish moves the branch from the base.** `publishTree` takes an optional expected commit and writes `update <ref> <new> <expected>`. If the branch no longer points at the base, the run ends as `branch-conflict`. This keeps one branch per spec, with each revision as a child of the last.
- **Record.** `progress.json` gains an optional `feedback` digest. A resumed run with other feedback, or with feedback added or dropped, is an input failure, `resume-run`. Records without the field read as no feedback.

## Risks / Trade-offs

- A revision that changes nothing ends as `no-changes` → the runner stops the workflow there, which is the right answer when the agent finds the spec correct.
