## 1. Workflow

- [x] 1.1 Add the verify step kind, its outcomes, `maxRuns` and validation to `workflow.ts`, and change the built-in `feature` and the default `maxSteps`. Verify with `workflow.test.ts`.
- [x] 1.2 Run verify steps in `workflow-run.ts` with a per-step record, failed-scenario feedback, the `maxRuns` check, the up-front refusals and `--acceptance` on `loopfab run`. Verify with `workflow-run.test.ts`.
- [x] 1.3 Print verify lines when a workflow ends on a verify step. Verify with the workflow command tests.

## 2. Docs and smoke

- [x] 2.1 Document the verify step, its outcomes, `maxRuns` and the new default in `examples/full/.loopfab/config.yaml`, and update the CLI `AGENTS.md` and the CHANGELOG. Verify with `examples.test.ts`.
- [x] 2.2 Pass `--acceptance` in the real-model `feature` workflow smoke and expect a verify step. Verify by running it.

## 3. Wrap-up

- [x] 3.1 Run `pnpm check`.
