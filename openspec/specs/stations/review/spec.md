# stations/review Specification

## Purpose

Plan a code review of the agent's work without an agent: freeze the scope, decide once per changed file whether it is reviewed, match the repository's review rules and group the reviewed files.

## Requirements

### Requirement: Freeze the review scope

The review station SHALL resolve the base and head revisions to commits once, SHALL refuse when the base is not an ancestor of the head, and SHALL read only those two commits for the rest of the plan.

#### Scenario: Unrelated base

- **WHEN** the base commit is not an ancestor of the head commit
- **THEN** the station refuses the review and names both revisions

#### Scenario: Branch moves after planning

- **WHEN** the head branch moves after the plan was made
- **THEN** the plan still lists the commits and files it resolved

### Requirement: Decide each changed file once

The station SHALL give every file changed between the commits exactly one decision: reviewed, or skipped with one reason from `deleted`, `not-a-file`, `binary`, `secret`, `excluded`, `lockfile`, `too-large` or `over-limit`, checked in that order. A renamed file SHALL count once, under its new path. Secret paths SHALL be skipped even when an include pattern matches them.

#### Scenario: Secret file

- **WHEN** the change adds `.env.local`
- **THEN** the file is skipped as `secret`, even if `review.include` matches it

#### Scenario: Included lockfile

- **WHEN** `review.include` matches `pnpm-lock.yaml`
- **THEN** the lockfile is reviewed

#### Scenario: Large file

- **WHEN** a file has more changed lines than the file limit
- **THEN** it is skipped as `too-large`

### Requirement: Match repository review rules

The station SHALL read review rules from `.loopfab/review/rules/` in the base commit, SHALL attach to each reviewed file the rules whose `paths` match it and whose `exclude` does not, and SHALL refuse the review when a rule file is invalid, naming the file. It SHALL use no rules of its own.

#### Scenario: Rule changed on the reviewed branch

- **WHEN** the head commit adds or edits a rule file
- **THEN** the plan uses the rules of the base commit only

#### Scenario: Invalid rule

- **WHEN** a rule has no `paths`, unknown frontmatter keys or an empty body
- **THEN** the review is refused with the rule's path

### Requirement: Group reviewed files

The station SHALL put fewer than four reviewed files into one group when they total at most 200 changed lines and into one group per file otherwise. With four or more files it SHALL group files by parent directory in path order, closing a group at 10 files or 800 changed lines. Each group SHALL carry the union of its files' rules.

#### Scenario: Small change

- **WHEN** three reviewed files total 120 changed lines
- **THEN** the plan has one group with all three files

#### Scenario: Many files in one directory

- **WHEN** twelve reviewed files share a directory
- **THEN** the plan has a group of ten files and a group of two
