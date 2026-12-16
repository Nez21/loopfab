## Why

Some scenarios can't be checked by an automated test in an offline VM: they need a real model, a network service, a person, or timing that a test run can't reproduce. Today the verify agent must still write a test for each one. A missing test costs a repair turn and then leaves the item `missing`, and a forced test tends to assert too little. Self-hosting hits this often, because many loopfab scenarios describe real VMs and real models.

## What Changes

- The verify agent may declare scenarios not testable in one file, `.loopfab-verify/not-testable.md`, one line per scenario: `- [sc:xxxxxxxx] reason`.
- The host checks the file with the candidate: every line must name a token of the plan once and give a reason. A bad file rejects the candidate like any other bad path. The file is never laid over a tree or published.
- A declared scenario with no test case on head gets the new verdict `not-testable`, carrying the reason. A test case for it wins over the declaration.
- No repair turn is spent on a `not-testable` item. It counts toward neither `passed` nor `missing`; a verify where nothing passed is still `inconclusive`.
- A candidate may add only the declaration. Then no test run starts, and nothing is published except the record.
- The declarations are frozen with the tests and reused when frozen tests rerun on a new build.
- `loopfab verify` and `loopfab status` print the reason under each `not-testable` item.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/verify`: the declaration file, the `not-testable` verdict, intake, repair and freezing rules.

## Impact

- `packages/stations/verify`: `intake.ts`, `verdict.ts`, `prompt.ts`, `station.ts`, `run.ts`, `journal.ts` and their tests.
- `apps/cli/src/verify.ts` prints the reason.
- The workflow is unchanged: verify outcomes stay the same.
