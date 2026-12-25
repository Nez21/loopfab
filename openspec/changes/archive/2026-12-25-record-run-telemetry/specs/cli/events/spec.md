## MODIFIED Requirements

### Requirement: Report lifecycle milestones

The CLI SHALL emit stage, agent turn, check and review group start and end events, with the known outcome on end events. Each stage, turn, check and review group end event SHALL carry `durationMs`, the whole milliseconds since its start event, and a `turn.ended` event SHALL carry the turn's token `usage` when the agent reported one. It SHALL emit events when questions are available, on successful publication, and when the command reaches a handled result. The event `version` SHALL stay 1.

#### Scenario: A check fails before a repair turn

- **WHEN** a turn finishes, a check fails and the stage starts a repair turn
- **THEN** the stream reports the first turn ending, the check starting and ending with a failure, and the repair turn starting
- **AND** publication is reported only after a branch update succeeds, with the branch and commit

#### Scenario: A turn ends with usage

- **WHEN** a turn that started 4200 ms earlier succeeds and the agent reported usage
- **THEN** its `turn.ended` event in JSON mode carries `durationMs` 4200 and the usage counts

#### Scenario: A turn ends on quota

- **WHEN** a turn ends on quota
- **THEN** its `turn.ended` event carries `outcome` `quota` and `durationMs`, and no `usage`

#### Scenario: A turn is interrupted while the output stream is available

- **WHEN** Loopfab handles an interruption after starting a turn
- **THEN** the turn end identifies the interruption and does not report success
