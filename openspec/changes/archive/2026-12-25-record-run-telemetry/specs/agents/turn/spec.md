## ADDED Requirements

### Requirement: Report the token usage of a turn

A successful turn SHALL report its token usage when the provider gives it: input, cached input, output and reasoning output token counts, and the cache-write input count when known. When the provider gives no usage, the turn SHALL report none rather than zero counts. A failed turn SHALL report no usage.

#### Scenario: Completed turn with usage

- **WHEN** the bound agent finishes a turn and its provider reports 1200 input, 800 cached input, 300 output and 120 reasoning output tokens
- **THEN** the call completes with that usage

#### Scenario: Provider without usage

- **WHEN** the bound agent finishes a turn and its provider reports no usage
- **THEN** the call completes with no usage, not with zero counts
