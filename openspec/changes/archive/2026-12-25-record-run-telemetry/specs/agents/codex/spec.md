## MODIFIED Requirements

### Requirement: Report successful turn completion

A turn SHALL succeed only after a valid Codex completion event and a successful process exit, with no conflicting terminal failure, and SHALL report the usage counts of that completion event. The adapter SHALL frame stdout JSONL independently of stderr and SHALL NOT treat model messages, tool output, or stderr as terminal evidence.

#### Scenario: Completion split across chunks

- **WHEN** a valid completion record is split across stdout chunks with stderr interleaved, followed by exit zero
- **THEN** the turn succeeds without exposing the raw completion record or stderr

#### Scenario: Usage of the completion

- **WHEN** the completion record reports `input_tokens` 1200, `cached_input_tokens` 800, `output_tokens` 300 and `reasoning_output_tokens` 120 without `cache_write_input_tokens`, followed by exit zero
- **THEN** the turn succeeds with those four counts and no cache-write count

#### Scenario: Exit zero without completion

- **WHEN** the process exits zero without a valid completion record
- **THEN** the turn fails as `agent-error`

#### Scenario: Completion followed by nonzero exit

- **WHEN** the process reports completion but then exits nonzero
- **THEN** the turn fails as `agent-error`
