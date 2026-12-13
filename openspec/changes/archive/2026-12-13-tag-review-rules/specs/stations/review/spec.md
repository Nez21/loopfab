## MODIFIED Requirements

### Requirement: Match repository review rules

The station SHALL read review rules from `.loopfab/review/rules/` in the base commit, SHALL attach to each reviewed file the rules whose `paths` match it and whose `exclude` does not, and SHALL refuse the review when a rule file is invalid, naming the file. A rule MAY carry `tags` from `contracts`, `tests`, `security` and `performance`, and a `description` of at most 200 characters. It SHALL use no rules of its own.

#### Scenario: Rule changed on the reviewed branch

- **WHEN** the head commit adds or edits a rule file
- **THEN** the plan uses the rules of the base commit only

#### Scenario: Invalid rule

- **WHEN** a rule has no `paths`, unknown frontmatter keys or an empty body
- **THEN** the review is refused with the rule's path

#### Scenario: Unknown tag

- **WHEN** a rule has the tag `style` or the same tag twice
- **THEN** the review is refused with the rule's path

### Requirement: Plan led reviews with a lead turn

In the `led` and `large` tiers the station SHALL run one lead turn that splits the reviewed files into shards with a brief of at most 2000 characters each. It SHALL accept the shards only when every reviewed file is in exactly one shard, there are at most 6 shards in `led` or 10 in `large`, and no shard of several files has more changed lines than the larger of 800 and the total divided by the shard cap. Otherwise it SHALL review the directory groups without briefs and record the fallback.

#### Scenario: Accepted shards

- **WHEN** the lead returns shards that cover every reviewed file once within the caps
- **THEN** each shard is reviewed as a group with its brief, the rules of its files and the rules the lead attached to it

#### Scenario: Too many shards

- **WHEN** a `led` lead report has seven shards
- **THEN** the review uses the directory groups without briefs and records the fallback

#### Scenario: Lead turn fails

- **WHEN** the lead writes no valid report or its turn fails for another reason than quota
- **THEN** the review uses the directory groups without briefs

### Requirement: Review across shards with lenses

In the `led` and `large` tiers the station SHALL review the whole change through the lenses `tests`, `contracts`, `security` and `performance` after every shard group is done, each when it is started. A lens SHALL run one round over every reviewed file, with every shard finding as already reported, and its findings SHALL be anchored in any reviewed file.

#### Scenario: Contracts lens

- **WHEN** a led review has three shards
- **THEN** a `contracts` lens round runs after the shards and may report a finding in any reviewed file

#### Scenario: One shard and no changed tests

- **WHEN** a led review has one shard, no signal and no tagged matching rule
- **THEN** no lens runs

#### Scenario: Lens repeats a shard finding

- **WHEN** a lens reports a finding that overlaps a shard finding of the same path and category
- **THEN** the lens finding is dropped as a duplicate

## ADDED Requirements

### Requirement: Start lenses on signals and tagged rules

A lens SHALL start when its signal holds or when a rule that matches a reviewed file carries its tag: `tests` on the `tests` signal, `contracts` with two or more shards, `security` on the `sensitive` signal, and `performance` only through tagged rules.

#### Scenario: Security lens on sensitive files

- **WHEN** a led review has the `sensitive` signal
- **THEN** a `security` lens round runs after the shards

#### Scenario: Performance lens from a tagged rule

- **WHEN** a rule tagged `performance` matches a reviewed file of a led review
- **THEN** a `performance` lens round runs, and a tagged rule that matches no reviewed file starts no lens

### Requirement: Route tagged rules to lenses

In the `led` and `large` tiers a lens SHALL get every rule that matches a reviewed file and carries its tag, and the shards SHALL keep the rules of their files.

#### Scenario: Tagged rule

- **WHEN** a rule tagged `tests` matches a reviewed file and the `tests` lens runs
- **THEN** the lens round gets the rule, and the shard that holds the file gets it too

#### Scenario: Solo tiers

- **WHEN** the review is `solo` or `solo+`
- **THEN** tags start no lens and the one group gets the rules of its files

### Requirement: Let the lead attach rules

When rules match reviewed files, the lead turn SHALL get each matching rule's id, tags, description and paths, and MAY attach matching rules to its shards and to the lenses that run. The station SHALL add attached rules to the group's rules, SHALL ignore attachments that name no matching rule or a lens that does not run, and SHALL never remove a rule from a group.

#### Scenario: Rule attached to a shard

- **WHEN** the lead attaches a matching rule to a shard that holds none of the rule's files
- **THEN** the shard round gets the rule

#### Scenario: Invalid attachment

- **WHEN** the lead attaches an unknown rule id, a rule that matches no reviewed file, or a rule to a lens that does not run
- **THEN** the attachment is ignored and the shards are accepted

#### Scenario: Fallback

- **WHEN** the lead's shards are rejected
- **THEN** no attachment is used and the lenses still get their tagged rules
