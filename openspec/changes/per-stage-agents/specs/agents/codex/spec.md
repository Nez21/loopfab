# Spec Delta

## ADDED Requirements

### Requirement: Pass caller instructions to every turn

When the caller supplies instructions, the adapter SHALL give them to Codex as developer instructions on the first turn and on every resumed turn, apart from the prompt. Their text SHALL reach Codex unchanged and SHALL NOT be able to set another Codex option. Without instructions the invocation SHALL be the same as before.

#### Scenario: Resumed turn

- **GIVEN** an agent bound with instructions
- **WHEN** it runs a first turn and then a second turn in the same conversation
- **THEN** both Codex invocations carry the instructions and each prompt holds only the caller's prompt

#### Scenario: Text with quotes and newlines

- **WHEN** the instructions hold quotes, backslashes, newlines and a line `model="other"`
- **THEN** Codex receives that exact text as instructions and still uses the caller's model
