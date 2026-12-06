# Spec Delta

## MODIFIED Requirements

### Requirement: Report every run that reaches the build

A run that reaches the build SHALL print a one-line summary and how to show the run with `loopfab status`, and exit 0 when published, 3 on quota, 4 for any other outcome and 1 for a stage failure. A stage failure SHALL print its phase, operation, exit code and detail to stderr and say that rerunning continues the run. Check output is kept in the run record, not in a report folder.

#### Scenario: Published

- **WHEN** the build publishes `loopfab/fix-widget`
- **THEN** the command exits 0 and prints the branch and commit

#### Scenario: Quota

- **WHEN** the agent turn ends with quota
- **THEN** the command exits 3 and says the run is paused and a rerun continues it

#### Scenario: Build failure

- **WHEN** the build fails with `StageFailure`
- **THEN** the command exits 1 and prints its phase, operation, exit code and detail
