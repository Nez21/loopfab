## Why

A change that modifies a requirement keeps its scenarios' tokens. An earlier acceptance test for a modified scenario still asserts the old behaviour. Verify ignores it while the token is in the plan, but after archive the next unrelated verify reruns it on head and reports a false regression. The live run of `status-stage-with-id` showed this: the "Stage with an ID" scenario changed from a refusal to a supported command and kept its name.

## What Changes

- Earlier acceptance files that name a token of a modified scenario are retired the same way as files of removed scenarios: left out of every verify tree, listed in the write prompt, recorded, and deleted at archive. The new tests for the modified scenarios replace them.
- Scenarios a change adds keep their earlier files.

## Impact

- `packages/stations/verify/src/plan.ts` (retired tokens), its tests, and the verify `AGENTS.md`.
