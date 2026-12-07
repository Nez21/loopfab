# cli/review Specification

## Purpose

Let a user preview the review plan of a published build: which files are reviewed or skipped and why, which rules apply, and how files are grouped.

## Requirements

### Requirement: Preview the review of a built work item

`loopfab review <id> --preview` SHALL plan the review of the build run's recorded base against the tip of `loopfab/build/<id>` and print the frozen commits, each changed file with its decision and rules, and the groups, without starting an agent or a VM. It SHALL exit 2 when the work item has no build record or no build branch, when the plan is refused, or when `--preview` is missing.

#### Scenario: Preview

- **WHEN** the user previews the review of a published build
- **THEN** the CLI prints the base, the head, every changed file with its decision, and the groups, and exits 0

#### Scenario: Nothing built

- **WHEN** the work item has no build branch
- **THEN** the CLI exits 2 and says the work item has no published build

#### Scenario: Review without preview

- **WHEN** the user runs `loopfab review <id>` without `--preview`
- **THEN** the CLI exits 2 and says only the preview is available
