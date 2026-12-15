## ADDED Requirements

### Requirement: Show changed dependency files

`loopfab build` SHALL print the changed dependency files of a published build, and `loopfab status <id>` SHALL show them for a build run. It SHALL NOT wait for approval.

#### Scenario: Build adds a library

- **WHEN** a build publishes a candidate that changed `pnpm-lock.yaml`
- **THEN** the command prints `pnpm-lock.yaml` under changed dependency files and exits as for any published build
