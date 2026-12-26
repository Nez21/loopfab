# Design

## Context

- `publishTree` already does a compare-and-swap when it gets an expected commit. `BuildInput.revision` only lets a build expect its own base, but after `clarify` the base is the new spec commit while the branch points at the old build.
- The workflow test for `clarify` uses a fake build, which hid the conflict.
- `resultsByToken` drops cases without a token. `hasFailingCase` counts them, so the run is not `blocked` either.
- The record of a new plan starts without `published`. If it is saved before the tests are published, a later run tries to create the verify branch again.

## Goals / Non-Goals

**Goals:**

- `clarify` leads to a published build, tested on real Git and not only with fake stations.
- A test file that stops loading never ends `passed` or `inconclusive` because its case has no token.

**Non-Goals:**

- Carrying the earlier implementation over to the clarified spec. The build starts again from the spec, as the workflow does today.
- Detecting a runner that exits 0 and reports nothing for a file that did not load.
- Checking whether an earlier test already failed on the base. Regressions with a token do not do so either.

## Decisions

- **`replaces` instead of `revision`.** `BuildInput.revision: boolean` becomes `replaces: Option<string>`, the commit the branch must point at. Feedback builds pass their base, and builds that start over pass the workflow's latest build commit. A second flag next to `revision` would allow contradictory inputs.
- **Replace the branch, do not merge.** The old build is not an ancestor of the new one. It stays reachable through its candidate ref. Merging would give the agent code written for the old wording of the spec.
- **The case name is the regression's ID.** `Regression` keeps its shape, so records, `status`, evidence and feedback work unchanged. The name is cut to 200 characters, and cases with the same name count once. A case without a name is called `unnamed test case`.
- **Cases without a token stay out of `RunResults`.** `runTests` returns them next to the results, because `RunResults` is stored as the base results.
- **A lost case fails only on a frozen rerun.** The frozen files did not change, so the new build caused it. In the first rounds the verify agent may simply not have written the test, and `missing` still asks for it.
- **Keep `published` across plans.** On `branch-conflict` the new tests are dropped from the record, so that a frozen rerun never combines new files with the old commit.

## Risks / Trade-offs

- Ordinary tests under the acceptance paths that already fail now fail verify → the changelog says so, and `verify.acceptance.paths` can be narrowed.
- Building again after `clarify` costs a full build → it was already spent today, with no result.
