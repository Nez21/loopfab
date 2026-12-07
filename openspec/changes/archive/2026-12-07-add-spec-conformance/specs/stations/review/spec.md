# Spec Delta

## ADDED Requirements

### Requirement: Check conformance to the spec change

When the review input describes a conformance check and its folder exists at the reviewed head, the station SHALL run one read-only conformance turn with the full diff, alongside the group reviews and even when no file is selected. A finding that quotes code SHALL be kept only if the quote is found in that file at head; a finding without a quote SHALL be kept without a location.

#### Scenario: Build of a spec change

- **WHEN** the reviewed head contains the described change folder
- **THEN** a `review-conformance` turn runs and its findings are reported with their dimension and requirement

#### Scenario: No change folder

- **WHEN** the described folder is not at the reviewed head
- **THEN** no conformance turn runs

#### Scenario: Quote not found

- **WHEN** a conformance finding quotes code that is not in the named file at head
- **THEN** the finding is dropped and counted as unanchored

### Requirement: Record conformance results

The station SHALL record the conformance result with the review. Conformance findings SHALL make the outcome `findings`; a conformance turn without a usable report or with a failed agent turn SHALL make it `incomplete`. Quota SHALL pause the review, and the rerun SHALL run only the parts not yet recorded.

#### Scenario: Missing conformance report

- **WHEN** the conformance turn writes no valid report
- **THEN** the review ends `incomplete`

#### Scenario: Quota during conformance

- **WHEN** the conformance turn hits quota and the review is rerun
- **THEN** only the conformance turn runs again
