## ADDED Requirements

### Requirement: Give acceptance VMs their tree's dependencies

When the repository config has a `dependencies:` section, the verify station SHALL unpack the delta for the check image and the key of each run's tree (the base tree or the build tree) into that run's VM before the acceptance command. The VMs SHALL stay offline. A fetch failure on the base tree SHALL block the verify step, and one on the build tree SHALL fail it with the fetch output.

#### Scenario: Build adds a library

- **GIVEN** a build tree whose lockfile adds `kleur@4.1.5`
- **WHEN** acceptance tests run on base and head
- **THEN** the head VM gets the build tree's delta, the base VM gets the base tree's delta, and both runs are offline
