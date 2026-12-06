# Spec Delta

## ADDED Requirements

### Requirement: The session is the thread's rollout file

The adapter SHALL save exactly one file, `sessions/YYYY/MM/DD/rollout-<stamp>-<thread>.jsonl` under `$CODEX_HOME`, for the recorded thread, and fail with reason `protocol` when that file is missing, ambiguous or larger than 64 MiB. Restore SHALL accept exactly one such file with a UUID thread, write it to the same path under `$CODEX_HOME` through stdin, and record the thread so the next turn runs `codex exec resume <thread>`. Other session files SHALL fail with reason `protocol`.

#### Scenario: Resume a restored thread

- **GIVEN** a fresh binding restored with the rollout file of thread `T`
- **WHEN** the stage submits a prompt
- **THEN** the adapter runs `codex exec resume` with `T`

#### Scenario: Unexpected session files

- **WHEN** a stage restores files with a path outside `sessions/` or more than one file
- **THEN** the call fails with reason `protocol` and nothing is written
