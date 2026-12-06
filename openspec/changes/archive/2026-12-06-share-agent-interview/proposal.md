## Why

Any agent turn can hit a point the issue leaves open: scope, behaviour, naming. The spec station has a questions protocol for that, but it lives inside the station, so the build station and the later stages would each need their own copy.

## What Changes

- Move the questions protocol into `@loopfab/attempt` as a shared interview: the questions file and its schema, the prompts, the correction turn, the round limit, answering pending questions and recording the rounds.
- A station supplies only a policy: how many rounds, when the agent should ask, and what to do without answers. The station still decides how to pause, which for every current station means keeping the checkpoint and session.
- Store the interview in its own `interview.json` in the run record, so `loopfab status` and the CLI can read it the same way for every stage.
- The spec station uses the shared interview. Its behaviour does not change.

## Capabilities

### New Capabilities

- `stations/interview`: the agent questions protocol shared by stations.

### Modified Capabilities

- `stations/spec`: the interview requirement points at the shared protocol; the record keeps the interview in `interview.json`.

## Impact

`packages/attempt` gains `interview.ts` and the checkpoint helper; `packages/stations/spec` drops `questions.ts`. No new dependencies.
