# Spec Delta

## ADDED Requirements

### Requirement: Describe a revision of a draft

A spec framework SHALL describe how to revise an existing draft from feedback: the same draft directory, a prompt that carries the issue and the feedback, and the same reviewers as a draft.

#### Scenario: Revision of a draft

- **WHEN** the station asks for a revision with feedback
- **THEN** the framework returns the draft directory, a prompt containing the issue and the feedback, and its reviewers
