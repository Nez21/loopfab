# Spec Delta

## ADDED Requirements

### Requirement: Protect the loopfab configuration

The station SHALL treat every path under `.loopfab/` as a protected check input: a candidate that adds, changes or deletes one SHALL end as `gate-changed`.

#### Scenario: The candidate edits the config

- **WHEN** the candidate changes `.loopfab/config.yaml`
- **THEN** the outcome is `gate-changed` naming that path and no check runs
