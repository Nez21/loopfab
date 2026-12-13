## Why

The acceptance plan names each scenario of a spec change, but nothing yet checks that the built code delivers them. An agent that grades its own build is lenient, and agents edit or special-case tests they can see. Verify needs tests written by a separate agent, kept away from the builder, and a verdict the host computes from what the tests did on the old and the new code.

## What Changes

- `runVerify` in `@loopfab/verify` plans a built change's scenarios by running the spec port's command in an offline VM at the build commit.
- A verify agent adds one acceptance test per scenario, with the scenario token in the test name, under configured paths only. The host refuses any other change.
- The host runs the acceptance tests on the base commit and on the build commit, each in a fresh offline VM, with a configured command that writes JUnit XML. It never reads a result from the exit code alone.
- Each scenario gets a verdict from its base and head results: `pass`, `fail`, `inconclusive`, `missing` or `blocked`. A test that already passes on base does not prove an added scenario.
- Missing and weak tests get a bounded number of repair turns in the same agent session. Failing scenarios never do; they are the build's to fix.
- The accepted tests are frozen and published on `loopfab/verify/<id>`, never on the build branch. A later build commit reruns the frozen tests with no agent turn.
- The station keeps a run record with the plan digest, the tests, every round's verdicts and the JUnit files.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/verify`: adds writing, running and judging acceptance tests, the record and the frozen rerun.

## Impact

- `packages/stations/verify`: new station code (`station.ts`, `junit.ts`, `verdict.ts`, `journal.ts`, `prompt.ts`) and its dependencies on `@loopfab/attempt` and `@loopfab/sandbox`.
- No CLI, config or workflow change: `add-verify-cli` and `add-verify-step` wire the station in.
- Deferred: regression classification of the whole suite, `not-testable` items, disputes and the `stalled` outcome.
