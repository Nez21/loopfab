## Why

When a workflow ends, the person who decides on the merge has to piece the result together from `loopfab status`, several run records and `git diff`. The research behind M8 asks for one short evidence packet instead: scenario results, review results, disputes, the size of the change and how much looping it took. Counting the loop also gives the loop-failure log: how often a build needed feedback, verify failed, review found something or a person rejected a gate.

## What Changes

- New command `loopfab evidence <id>` prints a Markdown packet for a recorded workflow run:
  - a header with the workflow, its status and end, the base, the build branch and latest build commit, and the size of the change;
  - `## Scenarios` from the latest verify step: the outcome, each scenario's verdict, regressions and disputes;
  - `## Review` from the latest review step: the outcome and its findings;
  - `## Loop`: every step with its outcome, then counts of builds, builds after feedback, verify runs and failures, review runs with findings, and approvals and rejections.
- An unknown ID exits 1; outside a Git repository exits 2.

## Capabilities

### New Capabilities

- `cli/evidence`: print the evidence packet of a workflow run.

## Impact

- `apps/cli`: new `evidence.ts` and the `evidence` subcommand; a few helpers in `verify.ts`, `workflow-run.ts` and `status.ts` become exports.
