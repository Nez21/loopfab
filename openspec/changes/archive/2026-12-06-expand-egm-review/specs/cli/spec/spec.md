## ADDED Requirements

### Requirement: Request a final EGM review

`loopfab spec <issue>` SHALL accept a valueless `--review` switch to request the full upstream EGM review after drafting and offline validation. The switch SHALL NOT change the brainstorming workflow. The command SHALL preserve the recorded selection on resume and SHALL reject an attempt to add final review to an existing run that did not request it before starting any VM or changing the record.

#### Scenario: Start without final review

- **WHEN** the user starts a spec run without `--review`
- **THEN** the Elephant decides whether to brainstorm from the issue and repository evidence, and no separate post-draft review runs

#### Scenario: Request final review

- **WHEN** the user starts a spec run with `--review`
- **THEN** the station runs the five-stage final review on the validated draft before publication

#### Scenario: Resume a run with final review

- **GIVEN** a run with final review selected is paused
- **WHEN** the user reruns the command without the switch
- **THEN** the station preserves the selection and any printed rerun instructions use the bare `--review` switch

#### Scenario: Obsolete flag value

- **WHEN** the user invokes the command with `--review full` or `--review default` as a flag with a value
- **THEN** the CLI does not accept it as review selection

### Requirement: Explain a failed final review

When a spec run ends `review-failed`, the command SHALL print the reason and every blocker and major finding left on the current candidate, with its reviewers, location, message and any scope question.

#### Scenario: Repairs exhausted

- **WHEN** final review still finds a major issue after the last repair
- **THEN** the command prints `review-failed: repairs-exhausted`, lists the finding, and exits 4
