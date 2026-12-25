## ADDED Requirements

### Requirement: Refuse a spec run without an OpenSpec project

A new `loopfab spec` run, and a new run of a workflow with a spec step, SHALL exit 2 before any VM starts and before any run is recorded when the base commit has no OpenSpec project, and SHALL tell the user to run `openspec init` and commit `openspec/`. A project is an OpenSpec config file, `openspec/project.md`, or a file under `openspec/specs/` or `openspec/changes/`. Workflows without a spec step SHALL NOT need one.

#### Scenario: Repository without openspec

- **GIVEN** a base commit without an `openspec/` folder
- **WHEN** the user runs `loopfab spec add-login.md`
- **THEN** the command exits 2 naming `openspec init`, and no VM starts

#### Scenario: Feature workflow without openspec

- **GIVEN** the same base commit
- **WHEN** the user runs `loopfab run feature add-login.md`
- **THEN** the command exits 2 naming `openspec init`, and `refs/loopfab/runs/workflow/add-login` does not exist

#### Scenario: Fix workflow without openspec

- **GIVEN** the same base commit
- **WHEN** the user runs `loopfab run fix add-login.md`
- **THEN** the run starts its build step
