# Spec Delta

## MODIFIED Requirements

### Requirement: Declare workflows

The config MAY declare `workflows:`, each with a start step, an optional `maxSteps`, and steps that name a stage (`spec`, `build` or `review`), an optional `feedback: true` for spec and build steps, and routes from that stage's outcomes to a step, `done` or `stop`. Workflows `feature` and `fix` SHALL be built in, and a configured workflow with the same name SHALL replace one.

#### Scenario: Override a built-in workflow

- **WHEN** the config defines `fix` with different steps
- **THEN** `loopfab run fix` uses the configured steps

### Requirement: Refuse inconsistent workflows

The run SHALL be refused with exit 2, naming the path, when the start or a route target names no step, a step is named `done` or `stop`, a route uses an outcome its stage cannot produce or routes `quota` or `questions`, `feedback` is set on a review step, or a review step is the start step.

#### Scenario: Route to a missing step

- **WHEN** a step routes `published` to `deploy` and no step is called `deploy`
- **THEN** the run is refused and the message names that route

#### Scenario: Review as the start step

- **WHEN** a workflow starts with a review step
- **THEN** the run is refused and the message says a review needs an earlier build
