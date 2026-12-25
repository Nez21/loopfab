# Spec Delta

## ADDED Requirements

### Requirement: Show script steps

`loopfab workflow show <name>` SHALL print a script step with its command, `maxRuns` and allowed hosts. The Mermaid diagram SHALL give script steps their own colour in every theme and show the first line of the command, shortened when it is long. The `passed` route SHALL be the successful one when the main path is chosen.

#### Scenario: Audit in the diagram

- **WHEN** a workflow routes review `clean` to `audit` and audit `passed` to verify
- **THEN** the thick path goes through `audit`, and its node shows the command

#### Scenario: Characters with a meaning in Mermaid

- **WHEN** a command holds quotes, `<`, `|` or `#`
- **THEN** the diagram is valid Mermaid and shows those characters
