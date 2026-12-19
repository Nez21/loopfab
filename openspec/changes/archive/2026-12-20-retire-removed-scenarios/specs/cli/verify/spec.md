## ADDED Requirements

### Requirement: Print retired test files

`loopfab verify`, `loopfab status` and the evidence packet SHALL print the retired files of a verify outcome under `retired tests:`, one `- <path>` line each, and print nothing for them when there are none.

#### Scenario: One retired file

- **WHEN** verify retired `apps/cli/src/__tests__/acceptance/old.test.ts`
- **THEN** the output has `retired tests:` followed by `- apps/cli/src/__tests__/acceptance/old.test.ts`
