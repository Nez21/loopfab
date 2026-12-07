# Spec Delta

## ADDED Requirements

### Requirement: Report filtered findings

`loopfab review <id>` SHALL print how many findings the filter dropped and how many drop proposals the station rejected, and SHALL NOT print dropped findings among the findings. The exit code SHALL follow the outcome after filtering.

#### Scenario: Some findings dropped

- **WHEN** the filter drops one of two findings
- **THEN** the CLI prints the remaining finding, a line saying one finding was dropped by the filter, and exits 4

#### Scenario: All findings dropped

- **WHEN** the filter drops every finding
- **THEN** the CLI prints a clean outcome with the dropped count and exits 0
