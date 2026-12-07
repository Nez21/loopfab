# Spec Delta

## ADDED Requirements

### Requirement: Configure review rounds

`.loopfab/config.yaml` SHALL accept `review.rounds`, a positive integer number of independent review rounds per group. `loopfab review` SHALL take the rounds from `--rounds`, then `review.rounds`, then 2.

#### Scenario: Rounds from the config

- **GIVEN** a base commit whose config sets `review.rounds: 1`
- **WHEN** the user runs `loopfab review <id>` without `--rounds`
- **THEN** each group is reviewed in at most one round

#### Scenario: Invalid rounds

- **GIVEN** a config that sets `review.rounds: 0`
- **WHEN** the user runs `loopfab review <id>`
- **THEN** the CLI exits 2 and names the setting
