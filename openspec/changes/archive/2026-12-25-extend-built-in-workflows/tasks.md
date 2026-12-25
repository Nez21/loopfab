## 1. Schema and resolution

- [x] 1.1 In `apps/cli/src/workflow.ts`, add the extending form of a configured workflow: `extends` (string), optional `start` and `maxSteps`, and optional `steps` whose entries are a full `Step`, a patch (`feedback?`, `maxRuns?`, `on?`) or `null`. Make `Workflows` accept either form. Verify: a `workflow.test.ts` case decodes `{ extends: feature }` with no other keys, and `{ extends: feature, steps: { spec: { stage: build, gate: approval } } }` is still refused.
- [x] 1.2 Add the resolution against `BUILT_IN_WORKFLOWS`: inherit `start`, `maxSteps` and steps; a full step adds or replaces; a patch replaces `feedback`/`maxRuns` and merges `on` by outcome; `null` removes. Refuse, with the path, an unknown `extends` (listing `feature` and `fix`), a patch or `null` for a step the built-in lacks, and `feedback` or `maxRuns` in a patch of a gate or archive step. Verify: `workflow.test.ts` cases for each refusal, matching the messages in the spec scenarios.
- [x] 1.3 In `apps/cli/src/config.ts`, make `decodeConfig` resolve the configured workflows before `workflowProblems` and return full workflows in `config.workflows`. Verify: `workflow.test.ts` cases for an approval gate added to `feature`, a single patched route that keeps the other routes, a removed `clarify` with a patched `verify` route, an inherited `maxSteps` of 12, and a removed `repair` that is refused at `workflows.<name>.steps.verify.on.failed`. Also check that a full workflow without `extends` still replaces the built-in (the existing test passes).

## 2. Workflow runs

- [x] 2.1 Add a `workflow-run.test.ts` case that runs a `feature` workflow configured with `extends: feature` plus an approval gate after the spec. Verify: the run pauses at the gate with exit 6 and, after `yes`, takes the built-in build → review → verify → archive routes.
- [x] 2.2 Run `pnpm check` on the whole workspace. Verify: it exits 0.

## 3. Docs

- [x] 3.1 Add an entry under `## Unreleased` in `CHANGELOG.md` for `extends`, with an example patch. Verify: the entry names `extends`, step patches and `null`.
- [x] 3.2 In `examples/full/.loopfab/config.yaml`, describe `extends`, patches and `null` in the `workflows:` comment, and add a `gated` workflow that extends `feature` with an approval gate after the spec. Update the workflow list in `apps/cli/src/__tests__/examples.test.ts`. Verify: `examples.test.ts` passes.
- [x] 3.3 Mention `extends` in the workflow paragraph of `apps/cli/AGENTS.md`. Verify: the paragraph names `extends` and that only built-in workflows can be extended.
