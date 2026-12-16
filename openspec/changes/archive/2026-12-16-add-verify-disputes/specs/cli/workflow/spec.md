## MODIFIED Requirements

### Requirement: Send failed scenarios to the build

A verify step that ends `failed` SHALL set the workflow feedback to the failed scenarios: for each, its capability, requirement and scenario name, whether it passed before the change, the scenario text, and the observed failure message. It SHALL then list each regression as an earlier acceptance test that now fails, with its token and failure message. The feedback SHALL NOT include the test files or their contents.

#### Scenario: Failed scenario feedback

- **WHEN** a verify step ends `failed` and routes to a feedback build step
- **THEN** that build's prompt names the failed scenario with its text and failure message and contains no test source

#### Scenario: Regression feedback

- **WHEN** a verify step ends `failed` with only a regression for `sc:aaaaaaaa`
- **THEN** that build's prompt names `sc:aaaaaaaa` as an earlier acceptance test that now fails, with its failure message

## ADDED Requirements

### Requirement: Tell the build how to dispute

The feedback of a verify step that ends `failed` SHALL list each dispute ruling of that step with its reason, then explain that the build may dispute a failed scenario in `.loopfab-build/disputes.md` with a quote from the scenario, and give the line format.

#### Scenario: Dispute instructions

- **WHEN** a verify step ends `failed` and routes to a feedback build step
- **THEN** that build's prompt explains `.loopfab-build/disputes.md` and its line format

#### Scenario: Ruled code-wrong

- **WHEN** a verify step ends `failed` after ruling a dispute on `sc:aaaaaaaa` `code-wrong`
- **THEN** that build's prompt names the ruling and its reason

### Requirement: Pass build disputes to verify

A build step record SHALL keep the disputes text of its published outcome. A verify step SHALL receive the disputes text of the latest build step, if any.

#### Scenario: Repair disputes a scenario

- **WHEN** a repair build publishes with a disputes file and routes to verify
- **THEN** the verify step receives that file's text

### Requirement: Clarify a disputed plan

The built-in `feature` workflow SHALL route the verify outcome `plan-disputed` to a `clarify` spec step with `feedback: true` and `maxRuns: 1`, which routes `published` to `build`. A verify step that ends `plan-disputed` SHALL set the feedback to each `spec-ambiguous` dispute: the scenario's capability, requirement and name, its text, the builder's quote and reason, and the ruling reason.

#### Scenario: Ambiguous scenario

- **WHEN** verify ends `plan-disputed` in `feature`
- **THEN** the `clarify` step revises the spec with the dispute as feedback, and the build runs again on the new spec
