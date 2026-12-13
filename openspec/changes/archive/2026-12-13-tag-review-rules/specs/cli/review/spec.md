## MODIFIED Requirements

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
