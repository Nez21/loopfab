## Why

The code review judges the diff, but nothing checks that a build actually does what its spec change asked for: unfinished tasks, requirements left out, scenarios that the code contradicts, or a design that was ignored. OpenSpec's own verify skill covers this ground (completeness, correctness, coherence), and it was decided that this check belongs to the review stage rather than to verify.

## What Changes

- The spec port describes how to check an implementation against a change (`Spec.conformance(id)`); the OpenSpec adapter supplies the folder and guidance modelled on OpenSpec's verify (completeness, correctness, coherence).
- The review station runs one extra read-only conformance turn when the reviewed head still holds the change folder. Its findings name a dimension and the requirement they concern, and may point at code; a quote that cannot be found at head is dropped. The result is recorded with the review and resumes like the groups.
- Conformance findings count toward the `findings` outcome; a conformance turn without a usable report makes the review `incomplete`.
- `loopfab review <id>`, `loopfab status` and workflow review steps print conformance findings, and the feedback for a fix build includes them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spec-frameworks/draft`: describe a conformance check.
- `spec-frameworks/openspec`: conformance guidance for OpenSpec changes.
- `stations/review`: run and record the conformance check.
- `cli/review`: report conformance findings.
- `cli/workflow`: pass conformance findings as build feedback.

## Impact

`packages/contracts` (Spec port and fake), `packages/adapters/spec-egm-openspec`, `packages/stations/review`, `apps/cli` (review command, status, workflow runner). One more agent VM per review of a spec change.
