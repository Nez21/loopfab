## ADDED Requirements

### Requirement: Print regressions

`loopfab verify <id>` and `loopfab status <id>` SHALL print one `[regression] <token>` line per regression after the scenario lines, with its failure message below it. The verify summary SHALL append `, N regression(s)` when there is any.

#### Scenario: Regression

- **GIVEN** a verify outcome with a regression for `sc:aaaaaaaa`
- **WHEN** the result is printed
- **THEN** the output has `[regression] sc:aaaaaaaa` with the failure message below it, and the summary ends with `, 1 regression(s)`
