# Spec Delta

## ADDED Requirements

### Requirement: Show clusters of a review

`loopfab status <id>` SHALL show a review's clusters, with their member findings, when the review has them.

#### Scenario: Status of a clustered review

- **WHEN** the user runs `loopfab status` for a finished review with clusters
- **THEN** the output lists each cluster and its member findings
