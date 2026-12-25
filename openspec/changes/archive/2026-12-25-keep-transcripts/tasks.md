# Tasks

## 1. Store

- [x] 1.1 Add the `Transcripts` service and its fake to `packages/contracts`, and `makeGitTranscripts` to `packages/adapters/state-gitref`, sharing the compare-and-swap retry with telemetry; tests cover order, none, concurrent additions, an invalid ID and unchanged other refs, and the telemetry tests pass unchanged.

## 2. Record and show

- [x] 2.1 Put the prompt on `turn.started` in `runAgentTurn` and remove it from human and JSON output; tests cover both modes and an unchanged telemetry entry.
- [x] 2.2 Record each turn in `runWithOutput`; tests cover a repaired build, parallel reviewers, quota, an interruption, a turn stored before the command ends, redaction in every field, both size limits, and one warning when storing fails.
- [x] 2.3 Add `transcripts` to the config; tests cover the default and `false`.
- [x] 2.4 Add `loopfab transcript`; tests cover the list, one turn, `--json`, escaped control characters and each error exit.

## 3. Docs and real run

- [x] 3.1 Document `transcripts` in `examples/full/.loopfab/config.yaml`, including what may be in a transcript and how to delete it; `examples.test.ts` checks the default. Update the `AGENTS.md` files of the changed packages.
- [x] 3.2 Run a workflow in a trial repository with a real agent, read one build turn, check that the API key is not in the ref, and record the number of turns and the size. Seen with `run fix` and `gpt-6.1-terra`: 4 turns (1 build, 3 review), 40,317 bytes in total, the build turn 22,172 bytes; the key is in none of them.
- [x] 3.3 Add the `CHANGELOG.md` entry; `pnpm check` exits 0.
