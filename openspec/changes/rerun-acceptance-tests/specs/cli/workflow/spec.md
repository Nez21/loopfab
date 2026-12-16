## MODIFIED Requirements

### Requirement: Send failed scenarios to the build

A verify step that ends `failed` SHALL set the workflow feedback to the failed scenarios: for each, its capability, requirement and scenario name, whether it passed before the change, the scenario text, and the observed failure message. It SHALL then list each regression as an earlier acceptance test that now fails, with its token and failure message. The feedback SHALL NOT include the test files or their contents.

#### Scenario: Failed scenario feedback

- **WHEN** a verify step ends `failed` and routes to a feedback build step
- **THEN** that build's prompt names the failed scenario with its text and failure message and contains no test source

#### Scenario: Regression feedback

- **WHEN** a verify step ends `failed` with only a regression for `sc:aaaaaaaa`
- **THEN** that build's prompt names `sc:aaaaaaaa` as an earlier acceptance test that now fails, with its failure message
