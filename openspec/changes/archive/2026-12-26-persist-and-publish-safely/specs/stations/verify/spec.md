# stations/verify Delta

## ADDED Requirements

### Requirement: Leave out retired tests in every object format

The verify station SHALL leave retired tests out of the trees it runs and publishes in repositories with SHA-1 and with SHA-256 object names.

#### Scenario: Retired test in a SHA-256 repository

- **GIVEN** a repository with SHA-256 object names and an earlier acceptance test of a removed scenario
- **WHEN** the change is verified
- **THEN** the tests run without that file, and the published tree does not hold it
