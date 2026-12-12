## ADDED Requirements

### Requirement: Choose the review effort

The review plan SHALL pick one effort tier from the reviewed files before any agent runs. With `L` changed lines, `F` files and `P` areas (the first two directory segments of each path), the tier SHALL be `none` without reviewed files, `solo` when `L ≤ 200`, `F ≤ 5` and `P = 1`, `solo+` when `L ≤ 800` and `F ≤ 20`, `led` when `L ≤ 4000` and `F ≤ 80`, and `large` otherwise.

#### Scenario: Small change in one area

- **WHEN** two files in `src/` change 80 lines and nothing signals risk
- **THEN** the tier is `solo`

### Requirement: Raise the effort for risky changes

The plan SHALL raise `solo` to `solo+` or `solo+` to `led`, once, when any risk signal holds: a reviewed test file existed at the base, the spec change exists at the head and `P ≥ 2`, or a reviewed file matches a sensitive glob. It SHALL list every signal that holds.

#### Scenario: Risk raises the tier once

- **WHEN** a small change in one area edits an existing test and touches a sensitive file
- **THEN** the tier is `solo+`

#### Scenario: Very large change stays

- **WHEN** 5000 lines change and a test file changed
- **THEN** the tier is `large`

### Requirement: Force the effort

Effort `solo` SHALL force `solo` and effort `led` SHALL force `led`, or `large` when the size says so, for any review with reviewed files. Effort `auto` SHALL use the chosen tier.

#### Scenario: Forced effort

- **WHEN** effort `solo` is set on a 3000-line change
- **THEN** the tier is `solo` and the signals are still listed

### Requirement: Scale the review to the effort tier

The station SHALL review `solo` and `solo+` with one group of every reviewed file and no grouping turn, SHALL run one round per group in `solo` and `large` and the configured rounds in `solo+` and `led`, and SHALL run no filter turn in `solo`, recording the filter as skipped. It SHALL record the tier with the review.

#### Scenario: Solo review

- **WHEN** a `solo` review has findings
- **THEN** it ran one review turn and no filter turn, and keeps every anchored finding

#### Scenario: Large review

- **WHEN** a `large` review is run with two configured rounds
- **THEN** each group gets one round

#### Scenario: Tier changes between runs

- **WHEN** a review recorded as `led` is run again on the same base and head with effort `solo`
- **THEN** a new review starts

## MODIFIED Requirements

### Requirement: Group reviewed files

In the `solo` and `solo+` tiers the station SHALL put every reviewed file into one group. In the `led` and `large` tiers it SHALL put fewer than four reviewed files into one group when they total at most 200 changed lines and into one group per file otherwise, and with four or more files it SHALL group files by parent directory in path order, closing a group at 10 files or 800 changed lines. Each group SHALL carry the union of its files' rules.

#### Scenario: Small change

- **WHEN** three reviewed files total 120 changed lines
- **THEN** the plan has one group with all three files

#### Scenario: Many files in one directory

- **WHEN** twelve reviewed files share a directory and the tier is `led`
- **THEN** the plan has a group of ten files and a group of two

#### Scenario: Solo+ keeps one group

- **WHEN** twelve reviewed files total 600 changed lines and the tier is `solo+`
- **THEN** the plan has one group with all twelve files

### Requirement: Let the model group many files

In the `led` and `large` tiers with four or more reviewed files, the station SHALL ask the model once for groups and SHALL use them only when every reviewed file appears in exactly one group of one to ten files. Otherwise it SHALL use the planned directory groups.

#### Scenario: Valid model groups

- **WHEN** the grouping turn returns groups covering every reviewed file once
- **THEN** each group is reviewed as returned, with the rules of its files

#### Scenario: Invalid model groups

- **WHEN** the groups file is missing, malformed, misses a file, repeats a file or has a group of more than ten files
- **THEN** the review uses the directory groups and records that it fell back

#### Scenario: Few files

- **WHEN** fewer than four files are reviewed
- **THEN** there is no grouping turn

#### Scenario: Solo tiers

- **WHEN** the tier is `solo` or `solo+`
- **THEN** there is no grouping turn
