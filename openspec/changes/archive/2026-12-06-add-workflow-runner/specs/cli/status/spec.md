# Spec Delta

## ADDED Requirements

### Requirement: Show workflow runs

`loopfab status` SHALL list workflow runs next to stage runs, with stage `workflow`. For a workflow run, `loopfab status <id>` SHALL show the workflow name, status and base, and each step with its stage, outcome and the Git command that shows the step's stage record.

#### Scenario: Workflow run

- **GIVEN** a `feature` workflow run `a` whose build step is paused on quota
- **WHEN** the user runs `loopfab status a`
- **THEN** it lists the spec step as published and the build step as in progress, each with its history command
