## Why

In the self-hosted `readable-event-output` run, every acceptance scenario passed, but verify failed three rounds in a row on conformance findings rated `high`. Each round found a new edge case in the same code (a tab instead of a space in `/bin/sh -lc`, a trailing space, nested quotes) that no scenario describes. The run ended `stalled`. The conformance prompt names the two severities that fail the build but never defines the four levels, so the model rates any departure it can imagine as `high`.

## What Changes

- The conformance prompt defines each severity. `critical` and `high` are for behaviour the change describes; a finding about input the spec and design do not describe is `medium` at most, and the lower level wins when unsure.
- No change to which severities fail verify.

## Capabilities

### Modified Capabilities

- `stations/verify`: the conformance turn's prompt defines the severities.

## Impact

- `packages/stations/verify/src/conformance.ts` prompt text and tests.
