# Spec Delta

## ADDED Requirements

### Requirement: Limit and report repairs

`loopfab run` SHALL accept `--max-repairs <n>`, a non-negative integer defaulting to 2, and pass it to the build. Checks in the report SHALL be numbered from 1, and the summary SHALL name the number of repairs when any ran.

#### Scenario: Published after one repair

- **WHEN** the first check fails and the second passes
- **THEN** the command exits 0, the summary mentions one repair, and the report holds `check-1.*` and `check-2.*`

## MODIFIED Requirements

### Requirement: Report every run that reaches the build

A run that reaches the build SHALL write `<git-common-dir>/loopfab/runs/<id>-<timestamp>/outcome.json`, plus `check-<n>.stdout` and `check-<n>.stderr` for each check that ran, or `failure.json` for a build failure. It SHALL print a one-line summary and the report folder, and exit 0 when published, 3 on quota, 4 for any other outcome and 1 for a build failure.

#### Scenario: Published

- **WHEN** the build publishes `loopfab/fix-widget`
- **THEN** the command exits 0, prints the branch and commit, and the report holds the outcome and check output

#### Scenario: Quota

- **WHEN** the agent turn ends with quota
- **THEN** the command exits 3 and the report's outcome is `quota`

#### Scenario: Build failure

- **WHEN** the build fails with `BuildFailure`
- **THEN** the command exits 1 and `failure.json` holds its phase, operation, exit code and detail
