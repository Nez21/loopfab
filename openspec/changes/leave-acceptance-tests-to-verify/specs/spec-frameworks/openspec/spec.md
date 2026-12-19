## ADDED Requirements

### Requirement: Leave acceptance tests to verify

The draft and revise prompts SHALL tell the agent not to add tasks that write, update or delete acceptance tests for the change's scenarios, because verify writes tests for ADDED and MODIFIED scenarios and retires earlier tests of modified and removed ones.

#### Scenario: Prompt leaves acceptance tests to verify

- **WHEN** the adapter builds a draft or revise prompt
- **THEN** the prompt says that verify writes and retires acceptance tests and that tasks do not
