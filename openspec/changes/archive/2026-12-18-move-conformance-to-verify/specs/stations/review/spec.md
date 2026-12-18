## REMOVED Requirements

### Requirement: Check conformance to the spec change

**Reason**: Conformance moved to verify, which owns every check against the spec change.

**Migration**: Verify runs a `verify-conformance` turn after its tests; see "Check conformance after the tests" in `stations/verify`.

### Requirement: Record conformance results

**Reason**: Conformance moved to verify.

**Migration**: Verify records the result in its round and outcome; see "Record conformance" in `stations/verify`. Old review records that hold a conformance result still decode, and the result is ignored.

### Requirement: Accept the judge's drops and clusters

**Reason**: It rejected the judge's drops of conformance findings, and review has none now.

**Migration**: The rest of the behaviour stays as "Accept the judge's clusters after drops".

## MODIFIED Requirements

### Requirement: Aggregate many findings into clusters

In the `solo` and `solo+` tiers, when a review keeps more than 10 findings, the station SHALL run one aggregation turn in a fresh VM with the head checkout read-only, after every group. The turn SHALL group the kept findings into clusters with a title, a cause, a fix direction and an optional spec-conflict flag. The station SHALL set each cluster's severity to the highest severity of its members.

#### Scenario: Many findings are clustered

- **WHEN** a review keeps 12 findings and the aggregation report places each in exactly one cluster
- **THEN** the review outcome lists the clusters with their member findings and computed severities, and keeps all 12 findings

#### Scenario: Few findings are not clustered

- **WHEN** a review keeps 10 findings or fewer
- **THEN** no aggregation turn runs

#### Scenario: Led reviews cluster in the judge

- **WHEN** a `led` review keeps 12 findings
- **THEN** no aggregation turn runs and the judge clusters them

### Requirement: Judge led reviews

In the `led` and `large` tiers, after every group, the station SHALL run one judge turn when any finding is kept, instead of filter turns and the aggregation turn. The judge MAY propose drops of findings under the same evidence and protection rules as the filter, and SHALL cluster the findings in the aggregation format.

#### Scenario: Judge drops with evidence

- **WHEN** the judge quotes code at the reviewed commit that disproves a `high` bug finding
- **THEN** the finding is listed as dropped with the reason and the quoted line range

#### Scenario: Judge proposes a protected drop

- **WHEN** the judge proposes to drop a `security` finding
- **THEN** the finding is kept and the rejection is counted

#### Scenario: No findings

- **WHEN** a led review keeps no finding
- **THEN** no judge turn runs

## ADDED Requirements

### Requirement: Accept the judge's clusters after drops

The station SHALL remove accepted drops from the clusters and drop clusters left empty, and SHALL accept the clusters under the aggregation rules only when more than 10 findings remain.

#### Scenario: Clusters after drops

- **WHEN** a led review keeps 13 findings and the judge drops one with evidence and clusters all 13
- **THEN** the review lists the clusters without the dropped finding
