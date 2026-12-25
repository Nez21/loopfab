# Spec Delta

## ADDED Requirements

### Requirement: Count script runs in the loop

When a workflow run has script steps, `## Loop` SHALL count the script runs and how many failed. Without script steps it SHALL print no such line.

#### Scenario: Audit repaired once

- **WHEN** the packet covers a run whose `audit` step failed once and then passed
- **THEN** `## Loop` holds `script runs: 2 (1 failed)`

#### Scenario: No script steps

- **WHEN** the run has no script step
- **THEN** `## Loop` holds no `script runs` line
