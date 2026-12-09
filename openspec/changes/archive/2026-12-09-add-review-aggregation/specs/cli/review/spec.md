# Spec Delta

## ADDED Requirements

### Requirement: Report clusters of findings

When a review has clusters, `loopfab review` SHALL print each cluster with its severity, title, member count, cause, fix direction and spec-conflict flag, followed by its member findings. Without clusters it SHALL print the findings as before.

#### Scenario: Clustered review output

- **WHEN** a review ends with findings in two clusters
- **THEN** the output shows both clusters, each followed by its member findings
