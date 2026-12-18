## Why

An added scenario whose test passes on base and on head is `inconclusive`, because verify can't tell a test too weak to see the change from a scenario that only promises existing behaviour stays the same. The first self-hosted feature run (`status --stage`) had two such scenarios ("Unfiltered listing remains unchanged"): their tests were right, but they held verify at `inconclusive`, so the archive step merged no acceptance tests and later runs don't rerun any of them.

## What Changes

- The verify agent may declare scenarios that only keep existing behaviour in `.loopfab-verify/preserved.md`, with the same line format as `not-testable.md`: `- [sc:xxxxxxxx] reason`.
- The host checks the file like `not-testable.md`. A token named in both files rejects the candidate. The file is never laid over a tree or published.
- A preserved item whose test passes on base and head is `pass` with the reason `preserved` and the declaration's reason as its message. Otherwise a preserved item is judged as before: no case is `missing`, a failure on head is `fail`.
- The declarations are frozen with the tests and reused when frozen tests rerun on a new build.
- The verify prompt explains when to declare a scenario preserved.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/verify`: the preserved declaration, its verdict, the prompt and freezing.

## Impact

- `packages/stations/verify`: `declaration.ts`, `intake.ts`, `verdict.ts`, `prompt.ts`, `station.ts`, `journal.ts` and their tests.
- `loopfab verify` and `loopfab status` already print an item's reason and message, so the CLI is unchanged.
- Workflow routing is unchanged; a verify that now passes lets the archive step merge its tests.
