# Spec Delta

## ADDED Requirements

### Requirement: Show changed tests and kept candidates

`loopfab build` and `loopfab status` SHALL list the existing tests the build changed, and for every outcome except `published` SHALL print the ref of the last kept candidate.

#### Scenario: Changed test published

- **WHEN** a build publishes a candidate that modified an existing test
- **THEN** the output lists that test under changed existing tests

#### Scenario: Check failed

- **WHEN** a build ends `check-failed`
- **THEN** the output prints `candidate: refs/loopfab/candidates/build/<id>/<commit>`
