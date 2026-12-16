## MODIFIED Requirements

### Requirement: Show workflow runs

`loopfab status` SHALL list workflow runs next to stage runs, with stage `workflow`. For a workflow run, `loopfab status <id>` SHALL show the workflow name, status and base, and each step with its stage, outcome and the Git command that shows the step's stage record. It SHALL then print the stage record of each spec, build, verify and review step that has one, under the heading `step <step> (<namespace>):`, with a history command that names the step's namespace.

#### Scenario: Workflow run

- **GIVEN** a `feature` workflow run `a` whose build step is paused on quota
- **WHEN** the user runs `loopfab status a`
- **THEN** it lists the spec step as published and the build step as in progress, each with its history command

#### Scenario: Verify step of a workflow run

- **GIVEN** a `feature` workflow run `a` whose verify step recorded a passed outcome in namespace `feature-verify`
- **WHEN** the user runs `loopfab status a`
- **THEN** it prints the verify record under `step verify (feature-verify):` with the history command `git log refs/loopfab/runs/feature-verify/a`
