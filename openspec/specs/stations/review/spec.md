# stations/review Specification

## Purpose

Review the agent's work: plan without an agent by freezing the scope, deciding once per changed file whether it is reviewed, matching the repository's review rules and grouping the files, then review each group in read-only VMs and keep only findings anchored to changed lines.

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

The station SHALL keep a finding only when its quoted code matches consecutive lines of the head file that overlap a changed line of a file in its group, and SHALL drop a finding whose path, category and line range overlap a kept finding. When the quote does not anchor in the file the finding names, but anchors in exactly one other file of its group, the station SHALL move the finding to that file.

#### Scenario: Anchored finding

- **WHEN** a finding quotes lines that include an added line of its file
- **THEN** it is kept with the start and end line of the quote

#### Scenario: Unanchored finding

- **WHEN** the quote is not in the head file of any file in the group, touches only unchanged lines, or anchors in two or more other files of the group
- **THEN** the finding is dropped and counted as unanchored

#### Scenario: Finding names the wrong file

- **WHEN** a finding names `src/a.ts` but its quote anchors only in `src/b.ts` of the same group
- **THEN** it is kept under `src/b.ts` with the quote's lines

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

### Requirement: Check conformance to the spec change

When the review input describes a conformance check and its folder exists at the reviewed head, the station SHALL run one read-only conformance turn with the full diff, alongside the group reviews and even when no file is selected. A finding that quotes code SHALL be kept only if the quote is found in that file at head; a finding without a quote SHALL be kept without a location.

#### Scenario: Build of a spec change

- **WHEN** the reviewed head contains the described change folder
- **THEN** a `review-conformance` turn runs and its findings are reported with their dimension and requirement

#### Scenario: No change folder

- **WHEN** the described folder is not at the reviewed head
- **THEN** no conformance turn runs

#### Scenario: Quote not found

- **WHEN** a conformance finding quotes code that is not in the named file at head
- **THEN** the finding is dropped and counted as unanchored

### Requirement: Record conformance results

The station SHALL record the conformance result with the review. Conformance findings SHALL make the outcome `findings`; a conformance turn without a usable report or with a failed agent turn SHALL make it `incomplete`. Quota SHALL pause the review, and the rerun SHALL run only the parts not yet recorded.

#### Scenario: Missing conformance report

- **WHEN** the conformance turn writes no valid report
- **THEN** the review ends `incomplete`

#### Scenario: Quota during conformance

- **WHEN** the conformance turn hits quota and the review is rerun
- **THEN** only the conformance turn runs again

### Requirement: Check changes to existing tests

Group review prompts SHALL ask reviewers to report changes to existing tests that weaken assertions or remove cases without a matching behaviour change, as `test` findings.

#### Scenario: Group prompt

- **WHEN** a group review turn starts
- **THEN** its prompt asks the reviewer to check changes to existing tests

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

### Requirement: Report only problems the change introduced

The review prompt SHALL tell the reviewer to report a problem only when the change introduced it, it is specific and fixable, the author would fix it once told, it names the code it affects instead of assuming, and the change does not make it on purpose. Each reported finding SHALL carry a `confidence` of `high`, `medium` or `low`. The station SHALL drop a `style` or `documentation` finding that has no accepted rule citation and count it as out of scope.

#### Scenario: Prompt states the criteria

- **WHEN** a group is reviewed
- **THEN** the prompt asks only for problems introduced by the change and says style and documentation findings need a review rule

#### Scenario: Confidence recorded

- **WHEN** the reviewer reports a finding with `confidence: "medium"`
- **THEN** the kept finding carries `confidence: "medium"`

#### Scenario: Style finding without a rule

- **WHEN** the reviewer reports a `style` finding without a rule citation
- **THEN** the finding is dropped and counted as out of scope

#### Scenario: Record from before confidence

- **WHEN** a recorded review has findings without `confidence`
- **THEN** the record still loads

### Requirement: Check rule citations

A reported finding MAY cite a review rule with the rule's `id` and a verbatim `quote` of its text. The station SHALL keep the citation only when the rule is one of the group's rules and the quote matches consecutive lines of the rule text, ignoring surrounding whitespace. Otherwise the station SHALL remove the citation and keep the finding, unless the finding is out of scope.

#### Scenario: Accepted citation

- **GIVEN** a group with the rule `errors` whose text contains "Errors carry context."
- **WHEN** a `style` finding cites `errors` with that quote
- **THEN** the finding is kept with its citation

#### Scenario: Citation that does not hold

- **WHEN** a `bug` finding cites a rule outside its group, or a quote that is not in the rule text
- **THEN** the finding is kept without a citation

### Requirement: Limit what the filter may drop

The filter prompt SHALL allow a drop only when the quoted code shows directly, without a chain of assumptions, that the finding is wrong. It SHALL forbid drops of findings about concurrency, resource safety, or a change in behaviour or compatibility.

#### Scenario: Prompt limits drops

- **WHEN** a filter turn runs
- **THEN** its prompt asks for a direct disproof and forbids drops of concurrency, resource safety and behaviour or compatibility findings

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

### Requirement: Brief each shard reviewer

A shard round SHALL get its shard's brief as input. No review round SHALL get the findings of another group.

#### Scenario: Shard input

- **WHEN** a shard with a brief is reviewed
- **THEN** the turn sees the brief, the shard's diff and rules and its own confirmed findings, and no finding from another shard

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
