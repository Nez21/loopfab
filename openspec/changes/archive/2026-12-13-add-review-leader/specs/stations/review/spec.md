## ADDED Requirements

### Requirement: Plan led reviews with a lead turn

In the `led` and `large` tiers the station SHALL run one lead turn that splits the reviewed files into shards with a brief of at most 2000 characters each. It SHALL accept the shards only when every reviewed file is in exactly one shard, there are at most 6 shards in `led` or 10 in `large`, and no shard of several files has more changed lines than the larger of 800 and the total divided by the shard cap. Otherwise it SHALL review the directory groups without briefs and record the fallback.

#### Scenario: Accepted shards

- **WHEN** the lead returns shards that cover every reviewed file once within the caps
- **THEN** each shard is reviewed as a group with its brief and the rules of its files

#### Scenario: Too many shards

- **WHEN** a `led` lead report has seven shards
- **THEN** the review uses the directory groups without briefs and records the fallback

#### Scenario: Lead turn fails

- **WHEN** the lead writes no valid report or its turn fails for another reason than quota
- **THEN** the review uses the directory groups without briefs

### Requirement: Brief each shard reviewer

A shard round SHALL get its shard's brief as input. No review round SHALL get the findings of another group.

#### Scenario: Shard input

- **WHEN** a shard with a brief is reviewed
- **THEN** the turn sees the brief, the shard's diff and rules and its own confirmed findings, and no finding from another shard

### Requirement: Review across shards with lenses

In the `led` and `large` tiers the station SHALL review the whole change through fixed lenses after every shard group is done: `tests` when the plan has the `tests` signal, and `contracts` when there are two or more shards. A lens SHALL run one round over every reviewed file, with every shard finding as already reported, and its findings SHALL be anchored in any reviewed file.

#### Scenario: Contracts lens

- **WHEN** a led review has three shards
- **THEN** a `contracts` lens round runs after the shards and may report a finding in any reviewed file

#### Scenario: One shard and no changed tests

- **WHEN** a led review has one shard and no `tests` signal
- **THEN** no lens runs

#### Scenario: Lens repeats a shard finding

- **WHEN** a lens reports a finding that overlaps a shard finding of the same path and category
- **THEN** the lens finding is dropped as a duplicate

### Requirement: Judge led reviews

In the `led` and `large` tiers, after every group and the conformance turn, the station SHALL run one judge turn when any finding is kept, instead of filter turns and the aggregation turn. The judge MAY propose drops of code findings under the same evidence and protection rules as the filter, and SHALL cluster the findings in the aggregation format.

#### Scenario: Judge drops with evidence

- **WHEN** the judge quotes code at the reviewed commit that disproves a `high` bug finding
- **THEN** the finding is listed as dropped with the reason and the quoted line range

#### Scenario: Judge proposes a protected drop

- **WHEN** the judge proposes to drop a `security` finding
- **THEN** the finding is kept and the rejection is counted

#### Scenario: No findings

- **WHEN** a led review keeps no finding
- **THEN** no judge turn runs

### Requirement: Accept the judge's drops and clusters

The station SHALL reject the judge's drops of conformance findings and count them, SHALL remove accepted drops from the clusters and drop clusters left empty, and SHALL accept the clusters under the aggregation rules only when more than 10 findings remain.

#### Scenario: Clusters after drops

- **WHEN** a led review keeps 13 findings and the judge drops one with evidence and clusters all 13
- **THEN** the review lists the clusters without the dropped finding

#### Scenario: Conformance drop

- **WHEN** the judge proposes to drop a conformance finding
- **THEN** the finding is kept and the rejection is counted

### Requirement: Give an overall verdict

The judge SHALL state whether the change is correct or incorrect with a short explanation, and the station SHALL record it with the review. The verdict SHALL NOT change the outcome.

#### Scenario: Verdict recorded

- **WHEN** the judge reports the change as incorrect
- **THEN** the review outcome carries the verdict and the explanation

### Requirement: Keep findings when the judge fails

A judge turn that ends in an agent error or leaves no valid report SHALL keep every finding unclustered, SHALL record no verdict and SHALL NOT make the review incomplete. Quota during the judge SHALL pause the review, and a rerun on the same head SHALL run only the judge.

#### Scenario: Judge report missing

- **WHEN** the judge writes no valid report
- **THEN** the review keeps every finding and ends with `findings`

#### Scenario: Quota during the judge

- **WHEN** the judge hits quota and the review runs again on the same head
- **THEN** only the judge turn runs

## MODIFIED Requirements

### Requirement: Filter findings disproved by the code

In the `solo+` tier, after a group's review rounds, the station SHALL run one filter turn for each group with findings, in a fresh read-only VM. The filter MAY propose to drop a finding with a reason and a verbatim quote of code that disproves it. The station SHALL accept a drop only when the quote matches consecutive lines of a file at the reviewed commit and the finding is not protected (`critical` severity or `security` category). Rejected proposals SHALL be counted and their findings kept.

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

### Requirement: Aggregate many findings into clusters

In the `solo` and `solo+` tiers, when a review keeps more than 10 findings, counting code and conformance findings, the station SHALL run one aggregation turn in a fresh VM with the head checkout read-only, after every group and the conformance turn. The turn SHALL group the kept findings into clusters with a title, a cause, a fix direction and an optional spec-conflict flag. The station SHALL set each cluster's severity to the highest severity of its members.

#### Scenario: Many findings are clustered

- **WHEN** a review keeps 12 findings and the aggregation report places each in exactly one cluster
- **THEN** the review outcome lists the clusters with their member findings and computed severities, and keeps all 12 findings

#### Scenario: Few findings are not clustered

- **WHEN** a review keeps 10 findings or fewer
- **THEN** no aggregation turn runs

#### Scenario: Led reviews cluster in the judge

- **WHEN** a `led` review keeps 12 findings
- **THEN** no aggregation turn runs and the judge clusters them

### Requirement: Scale the review to the effort tier

The station SHALL review `solo` and `solo+` with one group of every reviewed file and no lead turn, SHALL run one round per group in `solo` and `large` and the configured rounds in `solo+` and `led`, and SHALL run no filter turn in `solo`, recording the filter as skipped. In `led` and `large` it SHALL plan with the lead turn, run the lenses and judge the findings. It SHALL record the tier with the review.

#### Scenario: Solo review

- **WHEN** a `solo` review has findings
- **THEN** it ran one review turn and no filter turn, and keeps every anchored finding

#### Scenario: Large review

- **WHEN** a `large` review is run with two configured rounds
- **THEN** each group gets one round

#### Scenario: Tier changes between runs

- **WHEN** a review recorded as `led` is run again on the same base and head with effort `solo`
- **THEN** a new review starts

## REMOVED Requirements

### Requirement: Let the model group many files

**Reason**: The lead turn plans the shards of `led` and `large` reviews, and the solo tiers never grouped.

**Migration**: See "Plan led reviews with a lead turn".
