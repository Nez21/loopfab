# Spec Delta

## ADDED Requirements

### Requirement: Aggregate many findings into clusters

When a review keeps more than 10 findings, counting code and conformance findings, the station SHALL run one aggregation turn in a fresh VM with the head checkout read-only, after every group and the conformance turn. The turn SHALL group the kept findings into clusters with a title, a cause, a fix direction and an optional spec-conflict flag. The station SHALL set each cluster's severity to the highest severity of its members.

#### Scenario: Many findings are clustered

- **WHEN** a review keeps 12 findings and the aggregation report places each in exactly one cluster
- **THEN** the review outcome lists the clusters with their member findings and computed severities, and keeps all 12 findings

#### Scenario: Few findings are not clustered

- **WHEN** a review keeps 10 findings or fewer
- **THEN** no aggregation turn runs

### Requirement: Accept only clusters that keep every finding

The station SHALL accept the clusters only when every kept finding is in exactly one non-empty cluster and no unknown finding is named.

#### Scenario: A report that loses a finding is rejected

- **WHEN** the aggregation report leaves out a finding, names one twice, names an unknown finding or has an empty cluster
- **THEN** the station records the aggregation as skipped and the review lists the plain findings

### Requirement: Keep findings when aggregation fails

A missing report, an invalid report or a failed aggregation turn SHALL leave the findings unclustered and SHALL NOT make the review incomplete. Quota during the aggregation SHALL pause the review, and a rerun SHALL run only the aggregation. A finished review SHALL return its recorded clusters without starting a VM.

#### Scenario: The aggregation turn fails

- **WHEN** the aggregation turn ends with an agent error or writes no report
- **THEN** the review ends with its usual outcome and lists the plain findings

#### Scenario: Quota during aggregation

- **WHEN** the aggregation turn hits quota and the review is run again
- **THEN** the rerun runs only the aggregation turn
