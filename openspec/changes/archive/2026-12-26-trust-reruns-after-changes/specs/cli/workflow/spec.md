# Spec Delta

## ADDED Requirements

### Requirement: Start a build over

A build step without `feedback` that runs after the workflow published a build SHALL start from the latest published spec commit, or the workflow base without one, and SHALL replace that build on `loopfab/build/<id>`. A build branch that the workflow did not publish, or that moved since, SHALL end the step as `branch-conflict`.

#### Scenario: Branch from outside the workflow

- **GIVEN** `loopfab/build/<id>` exists and the workflow has published no build
- **WHEN** its first build step passes the check
- **THEN** the step ends `branch-conflict` and the branch is unchanged

## MODIFIED Requirements

### Requirement: Clarify a disputed plan

The built-in `feature` workflow SHALL route the verify outcome `plan-disputed` to a `clarify` spec step with `feedback: true` and `maxRuns: 1`, which routes `published` to `build`. A verify step that ends `plan-disputed` SHALL set the feedback to each `spec-ambiguous` dispute: the scenario's capability, requirement and name, its text, the builder's quote and reason, and the ruling reason.

#### Scenario: Ambiguous scenario

- **WHEN** verify ends `plan-disputed` in `feature`
- **THEN** the `clarify` step revises the spec with the dispute as feedback, and the build runs again on the new spec

#### Scenario: Build after clarify publishes

- **GIVEN** a build was published before `clarify`
- **WHEN** the build on the clarified spec passes its check
- **THEN** `loopfab/build/<id>` points at the new build, whose parent is the clarified spec commit
