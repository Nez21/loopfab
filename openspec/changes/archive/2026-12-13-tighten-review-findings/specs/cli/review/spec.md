# Spec Delta

## ADDED Requirements

### Requirement: Show how sure a finding is and which rule it follows

`loopfab review <id>` SHALL print a finding's confidence when it is not `high`, a `rule:` line for a finding with a cited rule, and how many findings the station dropped as out of scope.

#### Scenario: Low confidence and a cited rule

- **WHEN** a kept finding has `confidence: "low"` and cites the rule `errors`
- **THEN** the CLI prints `low confidence` with the finding and a `rule: errors` line under it

#### Scenario: Out of scope findings

- **WHEN** the station dropped two uncited style findings
- **THEN** the CLI prints a line saying two findings were dropped as out of scope
