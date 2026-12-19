## ADDED Requirements

### Requirement: Configure the review fix severity

`.loopfab/config.yaml` SHALL accept `review.fixSeverity`, one of `critical`, `high`, `medium` or `low`. `loopfab review` and workflow review steps SHALL pass it to the review station, or `medium` when it is not set.

#### Scenario: Default fix severity

- **GIVEN** a config without `review.fixSeverity`
- **WHEN** a review keeps only `low` findings
- **THEN** the review is clean

#### Scenario: Invalid fix severity

- **GIVEN** a config that sets `review.fixSeverity: urgent`
- **WHEN** the user runs `loopfab review <id>`
- **THEN** the CLI exits 2 and names the setting
