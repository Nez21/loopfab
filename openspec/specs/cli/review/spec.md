# cli/review Specification

## Purpose

Let a user review a published build with the agent and read anchored findings, or preview the plan first: which files are reviewed or skipped and why, which rules apply, and how files are grouped.

## Requirements

### Requirement: Preview the review plan

`loopfab review <id> --preview` SHALL plan the review of the build run's recorded base against the tip of `loopfab/build/<id>` and print the frozen commits, each changed file with its decision and rules, the rules with their tags, and the groups, without checking the host or starting an agent or a VM. It SHALL exit 2 when the work item has no build record or no build branch, or when the plan is refused.

#### Scenario: Preview

- **WHEN** the user previews the review of a published build
- **THEN** the CLI prints the base, the head, every changed file with its decision, and the groups, and exits 0

#### Scenario: Nothing built

- **WHEN** the work item has no build branch
- **THEN** the CLI exits 2 and says the work item has no published build

#### Scenario: Tagged rule

- **WHEN** the rule `errors` has the tags `security` and `tests`
- **THEN** the preview lists it as `errors [security, tests]`

### Requirement: Run the review of a built work item

`loopfab review <id>` SHALL review the same scope as the preview with the configured agent, record it under `refs/loopfab/runs/review/<id>`, and print each anchored finding's severity, category, path, line range, message and any suggestion. It SHALL exit 0 when clean, 4 with findings or incomplete groups, 3 on quota, 1 on a stage failure, and 2 before any VM starts when the review can't be supported. It SHALL NOT need a clean worktree or a git identity.

#### Scenario: Findings

- **GIVEN** a published build with a seeded bug
- **WHEN** the user runs `loopfab review <id>` and the reviewer reports the bug
- **THEN** the CLI prints the finding with its line range and exits 4

#### Scenario: Clean review

- **WHEN** no reviewer reports a finding
- **THEN** the CLI says the review is clean and exits 0

#### Scenario: Missing key

- **WHEN** `OPENAI_API_KEY` is not set
- **THEN** the CLI exits 2 before any VM starts

### Requirement: Continue a paused review

Running `loopfab review <id>` again SHALL continue a review paused on quota, reviewing only unfinished groups, and SHALL print a finished review of the same head without starting a VM. When the build branch has moved, the review SHALL start over on the new head.

#### Scenario: Quota then rerun

- **GIVEN** a review paused on quota after one of two groups
- **WHEN** the user runs `loopfab review <id>` again
- **THEN** only the unfinished group is reviewed

### Requirement: Report filtered findings

`loopfab review <id>` SHALL print how many findings the filter dropped and how many drop proposals the station rejected, and SHALL NOT print dropped findings among the findings. The exit code SHALL follow the outcome after filtering.

#### Scenario: Some findings dropped

- **WHEN** the filter drops one of two findings
- **THEN** the CLI prints the remaining finding, a line saying one finding was dropped by the filter, and exits 4

#### Scenario: All findings dropped

- **WHEN** the filter drops every finding
- **THEN** the CLI prints a clean outcome with the dropped count and exits 0

### Requirement: Report conformance findings

`loopfab review <id>` SHALL pass the spec adapter's conformance description for `<id>` to the review and print conformance findings after the code findings, each with severity, dimension, requirement and message, and the location when there is one. `loopfab status <id>` SHALL show the same section for a review run.

#### Scenario: Unmet requirement

- **WHEN** the review of a built spec change reports an unimplemented requirement
- **THEN** the output lists it under `conformance:` and the command exits 4

### Requirement: Report clusters of findings

When a review has clusters, `loopfab review` SHALL print each cluster with its severity, title, member count, cause, fix direction and spec-conflict flag, followed by its member findings. Without clusters it SHALL print the findings as before.

#### Scenario: Clustered review output

- **WHEN** a review ends with findings in two clusters
- **THEN** the output shows both clusters, each followed by its member findings

### Requirement: Show how sure a finding is and which rule it follows

`loopfab review <id>` SHALL print a finding's confidence when it is not `high`, a `rule:` line for a finding with a cited rule, and how many findings the station dropped as out of scope.

#### Scenario: Low confidence and a cited rule

- **WHEN** a kept finding has `confidence: "low"` and cites the rule `errors`
- **THEN** the CLI prints `low confidence` with the finding and a `rule: errors` line under it

#### Scenario: Out of scope findings

- **WHEN** the station dropped two uncited style findings
- **THEN** the CLI prints a line saying two findings were dropped as out of scope

### Requirement: Choose the review effort

`loopfab review` SHALL take `--effort auto|solo|led`, falling back to `review.effort` in `.loopfab/config.yaml` and then `auto`, and SHALL read sensitive globs from `review.sensitive`. Workflow review steps SHALL use the configured effort. The preview SHALL print the tier, the changed lines, files and areas it came from and the risk signals, and the review output SHALL name the tier.

#### Scenario: Preview shows the tier

- **WHEN** the user previews a review of a two-file change in one area
- **THEN** the preview prints `effort: solo` with the line, file and area counts

#### Scenario: Forced effort

- **WHEN** the user runs `loopfab review <id> --effort led` on a small change
- **THEN** the review runs at the `led` tier and the output says so

#### Scenario: Invalid effort

- **WHEN** `review.effort` is not `auto`, `solo` or `led`
- **THEN** the CLI exits 2 before any VM starts

### Requirement: Show the verdict and lenses

`loopfab review` and `loopfab status` SHALL print the judge's verdict and explanation when the review has one, and SHALL name lens groups by their lens. `loopfab status` SHALL list the rules of each group that has any.

#### Scenario: Verdict in the output

- **WHEN** a led review ends with the verdict `incorrect`
- **THEN** the output prints the verdict and its explanation after the findings

#### Scenario: Lens group in the status

- **WHEN** `loopfab status <id>` shows a led review with a `contracts` lens
- **THEN** the lens group is listed as `lens contracts` with its rounds

#### Scenario: Lens rules in the status

- **WHEN** the `security` lens got the rule `secrets`
- **THEN** its status line ends with `rules: secrets`
