## ADDED Requirements

### Requirement: Report findings below the fix severity

`loopfab review` SHALL print every kept finding, including findings below the fix severity. A clean review with findings SHALL be described as `clean, N finding(s) below <severity>` and SHALL exit 0, and a workflow review step SHALL route it as `clean`.

#### Scenario: Low findings in a clean review

- **GIVEN** the default fix severity
- **WHEN** a review keeps two `low` findings and nothing else
- **THEN** the CLI prints both findings, says `clean, 2 finding(s) below medium` and exits 0
