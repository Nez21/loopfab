## ADDED Requirements

### Requirement: Show the verdict and lenses

`loopfab review` and `loopfab status` SHALL print the judge's verdict and explanation when the review has one, and SHALL name lens groups by their lens.

#### Scenario: Verdict in the output

- **WHEN** a led review ends with the verdict `incorrect`
- **THEN** the output prints the verdict and its explanation after the findings

#### Scenario: Lens group in the status

- **WHEN** `loopfab status <id>` shows a led review with a `contracts` lens
- **THEN** the lens group is listed as `lens contracts` with its rounds
