# Spec Delta

## ADDED Requirements

### Requirement: Let the model group many files

With four or more reviewed files, the station SHALL ask the model once for groups and SHALL use them only when every reviewed file appears in exactly one group of one to ten files. Otherwise it SHALL use the planned directory groups.

#### Scenario: Valid model groups

- **WHEN** the grouping turn returns groups covering every reviewed file once
- **THEN** each group is reviewed as returned, with the rules of its files

#### Scenario: Invalid model groups

- **WHEN** the groups file is missing, malformed, misses a file, repeats a file or has a group of more than ten files
- **THEN** the review uses the directory groups and records that it fell back

#### Scenario: Few files

- **WHEN** fewer than four files are reviewed
- **THEN** there is no grouping turn

### Requirement: Review each group in read-only VMs

Each review round of a group SHALL run as an independent agent turn in a fresh VM that mounts the head commit and the group's input read-only and has no other mount.

#### Scenario: Round input

- **WHEN** a group is reviewed
- **THEN** the turn sees the group's diff, the text of its rules and the findings confirmed so far

#### Scenario: Rounds stop early

- **WHEN** a round adds no finding
- **THEN** the group's review ends before the round limit

#### Scenario: Unusable report

- **WHEN** a round writes no valid report or its turn fails for another reason than quota
- **THEN** the group is incomplete and keeps the findings of its earlier rounds

### Requirement: Anchor and deduplicate findings

The station SHALL keep a finding only when its quoted code matches consecutive lines of the head file that overlap a changed line of a file in its group, and SHALL drop a finding whose path, category and line range overlap a kept finding.

#### Scenario: Anchored finding

- **WHEN** a finding quotes lines that include an added line of its file
- **THEN** it is kept with the start and end line of the quote

#### Scenario: Unanchored finding

- **WHEN** the quote is not in the head file, touches only unchanged lines or names a file outside the group
- **THEN** the finding is dropped and counted as unanchored

#### Scenario: Duplicate finding

- **WHEN** two findings name the same file and category with overlapping lines
- **THEN** only the first is kept

### Requirement: Report and resume reviews

The station SHALL end with `clean`, `findings`, `incomplete` or `quota`, and SHALL record each group's rounds under the `review` stage so a rerun with the same base and head reuses them.

#### Scenario: Quota pauses the review

- **WHEN** a turn hits quota
- **THEN** the run is paused with the groups reviewed so far, and a rerun reviews only the rest

#### Scenario: Finished review

- **WHEN** a finished review is run again with the same base and head
- **THEN** its outcome is returned without starting a VM

#### Scenario: New head

- **WHEN** the head differs from the recorded review
- **THEN** a new review starts
