## ADDED Requirements

### Requirement: Extend a built-in workflow

A configured workflow MAY declare `extends` with the name of a built-in workflow. It SHALL inherit the built-in's `start`, `maxSteps` and steps, and its own `start` and `maxSteps` SHALL replace the inherited ones. `extends` SHALL name the built-in even when the workflow has the same name, so a workflow named `feature` that extends `feature` replaces the built-in with the patched copy. The resulting workflow SHALL be checked like a full workflow, with paths under `workflows.<name>`.

#### Scenario: Inherit the step budget

- **GIVEN** a workflow with `extends: feature` and no `maxSteps`
- **WHEN** it has used 12 stage runs and another step is due
- **THEN** it ends `budget-exhausted` and exits 4

#### Scenario: Later built-in changes

- **GIVEN** a workflow that extends `feature` and patches only `repair`
- **WHEN** a later loopfab version changes a route of `feature` that the patch does not touch
- **THEN** the workflow uses the new route

### Requirement: Patch inherited steps

Each entry under `steps` of an extending workflow SHALL be one of: a full step, which adds a step or replaces the inherited step of that name; a patch with only `feedback`, `maxRuns` or `on`, which changes an inherited step; or `null`, which removes the inherited step. In a patch, `feedback` and `maxRuns` SHALL replace the inherited value, and each route under `on` SHALL replace the inherited route of that outcome while other inherited routes stay.

#### Scenario: Add an approval gate to feature

- **GIVEN** the config defines `feature` with `extends: feature`, a patch `spec: { on: { published: approve } }` and a full step `approve: { gate: approval, on: { approved: build, rejected: revise } }`
- **WHEN** the user runs `loopfab run feature issue.md` and the spec step publishes
- **THEN** the run waits at the `approve` gate, and every other step and route is the built-in's

#### Scenario: Patch one route

- **GIVEN** a workflow with `extends: feature` and the patch `review: { on: { incomplete: stop } }`
- **WHEN** its review step ends `incomplete`
- **THEN** the workflow stops, and a review that ends `clean` still goes to verify

#### Scenario: Remove a step

- **GIVEN** a workflow with `extends: feature`, `clarify: null` and the patch `verify: { on: { plan-disputed: stop } }`
- **WHEN** the config is read
- **THEN** the workflow has no `clarify` step and is accepted

### Requirement: Refuse patches that do not fit the built-in

The run SHALL be refused with exit 2, naming the path, when `extends` names no built-in workflow, a patch or `null` names a step the built-in does not have, or a patch sets `feedback` or `maxRuns` on an inherited approval gate or archive step. A route left pointing to a removed step SHALL be refused as a route to a missing step.

#### Scenario: Unknown built-in

- **WHEN** a workflow declares `extends: release`
- **THEN** the run is refused, the message names `workflows.<name>.extends` and lists `feature` and `fix`

#### Scenario: Patch a missing step

- **WHEN** a workflow extends `fix` and patches `verify: { maxRuns: 3 }`
- **THEN** the run is refused, the message names `workflows.<name>.steps.verify` and says `fix` has no such step to patch

#### Scenario: Route to a removed step

- **WHEN** a workflow extends `feature` and sets `repair: null` without changing the `failed` route of `verify`
- **THEN** the run is refused and the message names `workflows.<name>.steps.verify.on.failed`

#### Scenario: maxRuns on an archive step

- **WHEN** a workflow extends `fix` and patches `archive: { maxRuns: 1 }`
- **THEN** the run is refused and the message names `workflows.<name>.steps.archive.maxRuns`

## MODIFIED Requirements

### Requirement: Declare workflows

The config MAY declare `workflows:`, each with a start step, an optional `maxSteps`, and steps that name a stage (`spec`, `build`, `review` or `verify`), an optional `feedback: true` for spec and build steps, an optional positive `maxRuns` for stage steps, and routes from that stage's outcomes to a step, `done` or `stop`, or else with `extends` and only the parts it changes. Workflows `feature` and `fix` SHALL be built in, and a configured workflow with the same name SHALL replace one.

#### Scenario: Override a built-in workflow

- **WHEN** the config defines `fix` with different steps
- **THEN** `loopfab run fix` uses the configured steps

#### Scenario: Full workflow without extends

- **WHEN** the config defines `feature` with `start` and `steps` and no `extends`
- **THEN** `loopfab run feature` uses only the configured steps, and steps of the built-in that the config does not list are not run
