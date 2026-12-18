## ADDED Requirements

### Requirement: Draft testable scenarios

The OpenSpec draft and revision prompts SHALL ask that every scenario state its trigger and an outcome an automated test can observe through a public interface, such as command output, an exit code, a file, a Git ref or an API response, using concrete values rather than qualities such as "correctly" or "quickly".

#### Scenario: Draft prompt asks for testable scenarios

- **WHEN** the adapter builds the draft prompt for a work item
- **THEN** the prompt asks for scenarios whose THEN step names an observable outcome with concrete values

#### Scenario: Revision prompt asks for testable scenarios

- **WHEN** the adapter builds the revision prompt for a work item and feedback
- **THEN** the prompt asks for scenarios whose THEN step names an observable outcome with concrete values
