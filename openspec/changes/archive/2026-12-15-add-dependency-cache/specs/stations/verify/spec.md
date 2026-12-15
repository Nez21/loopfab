## ADDED Requirements

### Requirement: Give acceptance VMs their tree's dependencies

When the repository config has a `dependencies:` section, the verify station SHALL unpack the delta for the check image and the key of each run's tree (the base tree or the build tree) into that run's VM before the acceptance command. The VMs SHALL stay offline. A fetch failure SHALL make that run unusable, like a run that times out: on the build tree the verify step SHALL end `blocked` with the fetch output, and on the base tree the base SHALL count as unusable.

#### Scenario: Build adds a library

- **GIVEN** a build tree whose lockfile adds `kleur@4.1.5`
- **WHEN** acceptance tests run on base and head
- **THEN** the head VM gets the build tree's delta, the base VM gets the base tree's delta, and both runs are offline

#### Scenario: Build tree does not fetch

- **GIVEN** the build tree's fetch exits non-zero
- **WHEN** the verify step runs
- **THEN** the head tests do not run, and the step ends `blocked` with the fetch command and its output

#### Scenario: Base tree does not fetch

- **GIVEN** the base tree's fetch exits non-zero and the head tests pass
- **WHEN** the verify step runs
- **THEN** the items are `inconclusive` with reason `base-unusable`
