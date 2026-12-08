# Spec Delta

## ADDED Requirements

### Requirement: Show feedback builds

`loopfab status <id>` SHALL show each recorded feedback build round of the work item after its build, under a heading naming the round.

#### Scenario: Two feedback rounds

- **WHEN** the work item has a build and feedback rounds 1 and 2
- **THEN** status shows the build, then `feedback build 1:` and `feedback build 2:` sections with their build details
