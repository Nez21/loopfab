## 1. Shared interview

- [x] 1.1 Add `interview.ts` and `keepCheckpoint` to `@loopfab/attempt` with record support for `interview.json`. Verify with unit tests for the file reader, the answering states and the record round trip.

## 2. Spec station

- [x] 2.1 Use the shared interview in `@loopfab/spec` and drop `questions.ts`; use `keepCheckpoint` in the build station. Verify the spec station tests and the real microVM smoke still pass.
- [x] 2.2 Validate with `openspec validate share-agent-interview --strict` and run `pnpm check`.
