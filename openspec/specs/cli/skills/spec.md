# cli/skills Specification

## Purpose

Give the agents of a run skills that the repository keeps under `.loopfab/skills/`, per stage and out of the candidate's reach.

## Requirements

### Requirement: Load skills from the base commit

The CLI SHALL read skills from `.loopfab/skills/<name>/` at the base commit and make them available to every agent turn of the `spec`, `build`, `review` and `verify` stages. A skill SHALL keep all files of its folder, with their relative paths and executable bits. Without that folder, agent VMs SHALL be the same as before.

#### Scenario: Shared skill with a script

- **GIVEN** the base commit holds `.loopfab/skills/migrations/SKILL.md` and an executable `.loopfab/skills/migrations/scripts/new.sh`
- **WHEN** a workflow runs build and review
- **THEN** the agent VMs of both stages hold the skill `migrations` with both files, and `scripts/new.sh` is executable

#### Scenario: Skill only in the worktree

- **GIVEN** `.loopfab/skills/migrations/SKILL.md` exists in the worktree but not in the base commit
- **WHEN** a stage runs
- **THEN** its agent VMs do not hold the skill

### Requirement: Limit a skill to one stage

A skill in `.loopfab/skills/@<stage>/<name>/` SHALL be available only to agent turns of that stage. When a shared skill has the same name, the stage's skill SHALL replace the whole folder for that stage.

#### Scenario: Review skill

- **GIVEN** the base commit holds `.loopfab/skills/@review/threat-model/SKILL.md`
- **WHEN** a workflow runs build and review
- **THEN** the review agent VMs hold `threat-model` and the build agent VMs do not

#### Scenario: Stage skill replaces a shared one

- **GIVEN** the base commit holds `testing/SKILL.md` and `testing/notes.md` as a shared skill, and `@verify/testing/SKILL.md`
- **WHEN** verify and build run
- **THEN** verify agent VMs hold only the `SKILL.md` of the verify skill under `testing`, and build agent VMs hold both files of the shared one

### Requirement: Keep skills out of the agent's reach

Skills SHALL be mounted read-only and outside the workspace, in every VM that runs an agent turn of the stage. VMs that run checks, acceptance tests or dependency fetches SHALL NOT hold them.

#### Scenario: Agent edits a skill

- **WHEN** a build agent tries to write to a mounted skill file
- **THEN** the write fails, and the candidate commit does not contain the mounted skills

#### Scenario: Check VM

- **GIVEN** a build with a skill
- **WHEN** its check runs
- **THEN** the check VM has no skill mount

### Requirement: Refuse invalid skill files

`SKILL.md` SHALL be UTF-8 with YAML frontmatter whose `name` equals the folder name and whose `description` has 1 to 1024 characters. Other frontmatter keys SHALL be accepted. The CLI SHALL exit 2 naming the path, before any VM starts, when a skill of any stage breaks this.

#### Scenario: Missing description

- **GIVEN** `.loopfab/skills/migrations/SKILL.md` has only `name: migrations` in its frontmatter
- **WHEN** a stage starts
- **THEN** the CLI exits 2 naming `.loopfab/skills/migrations/SKILL.md` and `description`, and no VM starts

#### Scenario: Stage that does not run

- **GIVEN** the frontmatter of `.loopfab/skills/@verify/testing/SKILL.md` has no `name`
- **WHEN** `loopfab build` runs
- **THEN** it exits 2 naming that path

### Requirement: Refuse an invalid skill tree

The CLI SHALL exit 2 naming the path, before any VM starts, when `.loopfab/skills/` holds an unknown `@<stage>`, a file outside a skill folder, a skill folder without `SKILL.md`, or an entry that is not a regular file. A skill name SHALL be lowercase letters, digits and single hyphens, at most 64 characters. The folder SHALL hold at most 200 files and 1 MiB in total.

#### Scenario: Unknown stage

- **GIVEN** the base commit holds `.loopfab/skills/@deploy/release/SKILL.md`
- **WHEN** a workflow starts
- **THEN** the CLI exits 2 naming `.loopfab/skills/@deploy` and the stages `spec`, `build`, `review` and `verify`

#### Scenario: Symlink in a skill

- **GIVEN** a skill folder holds a symlink
- **WHEN** a stage starts
- **THEN** the CLI exits 2 naming the symlink's path

#### Scenario: Too much content

- **GIVEN** the skills hold 1 MiB and one byte in total
- **WHEN** a stage starts
- **THEN** the CLI exits 2 naming `.loopfab/skills` and the limit
