# Spec Delta

## ADDED Requirements

### Requirement: Filter findings disproved by the code

After a group's review rounds, the station SHALL run one filter turn for each group with findings, in a fresh read-only VM. The filter MAY propose to drop a finding with a reason and a verbatim quote of code that disproves it. The station SHALL accept a drop only when the quote matches consecutive lines of a file at the reviewed commit and the finding is not protected (`critical` severity or `security` category). Rejected proposals SHALL be counted and their findings kept.

#### Scenario: Drop with real evidence

- **GIVEN** a finding that a null check elsewhere in the file already handles
- **WHEN** the filter quotes that check and gives a reason
- **THEN** the finding is excluded from the outcome and listed as dropped with the reason and the quoted line range

#### Scenario: Evidence that does not exist

- **WHEN** the filter quotes code that no file at the reviewed commit contains
- **THEN** the finding is kept and the rejection is counted

#### Scenario: Protected finding

- **WHEN** the filter proposes to drop a `security` finding or a `critical` finding
- **THEN** the finding is kept and the rejection is counted

#### Scenario: No findings

- **WHEN** a group's rounds report no findings
- **THEN** no filter turn runs for that group

### Requirement: Keep findings when the filter fails

A filter turn that ends in an agent error or leaves no valid report SHALL keep every finding of its group and SHALL NOT make the review incomplete. Quota during a filter turn SHALL pause the review, and a rerun on the same head SHALL run only the filters that are missing. A review whose findings are all dropped SHALL be clean.

#### Scenario: Filter report missing

- **WHEN** the filter writes no valid report
- **THEN** the group keeps all its findings and the review outcome is `findings`

#### Scenario: Quota during the filter

- **GIVEN** a review paused by quota during a filter turn
- **WHEN** the review runs again on the same head
- **THEN** only the missing filter turns run and no review round repeats

#### Scenario: Everything disproved

- **WHEN** the filter drops every finding with accepted evidence
- **THEN** the review outcome is `clean`
