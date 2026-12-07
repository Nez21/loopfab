# Spec Delta

## ADDED Requirements

### Requirement: Show review runs

`loopfab status` SHALL list review runs with stage `review` and their outcome. `loopfab status <id>` SHALL show a review run's status, base, head, grouping, each group with its files and rounds, and the anchored findings.

#### Scenario: Paused review

- **GIVEN** a review run `a` paused on quota after one of two groups
- **WHEN** the user runs `loopfab status a`
- **THEN** it shows the review as paused with one group done and one pending
