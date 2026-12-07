# Spec Delta

## ADDED Requirements

### Requirement: Check an implementation against its OpenSpec change

The OpenSpec adapter SHALL describe conformance for `openspec/changes/<id>/`, asking the reviewer to read the proposal, design, spec deltas and tasks and to report unfinished tasks and unimplemented requirements (completeness), code that contradicts a requirement or scenario (correctness), and departures from the design (coherence), without changing files.

#### Scenario: OpenSpec conformance guidance

- **WHEN** conformance is described for `add-widget`
- **THEN** the folder is `openspec/changes/add-widget` and the prompt names completeness, correctness and coherence
