# @loopfab/attempt

Shared plumbing for stations that run one agent session against a fixed Git commit. Depends on contracts, dependencies, sandbox, and Effect; it holds no stage policy.

- `openSession` and `captureCandidate`: agent VM from a scratch source, checkpoint and session restore, one turn, workspace capture as a bundle.
- `fetchCandidate` and `inspectTree`: verify a bundle and read its tree in scratch Git storage, never in the caller's repository.
- `runCheck` runs a command on a tree in a fresh offline VM; `publishTree` creates one host-authored branch with an expected-absent update, or moves it from an expected commit. `makeCommit` and `publishCommit` are its two halves, for a station that publishes more than one commit with a single branch update.
- `checkDependencies` fetches or reuses the dependencies of a commit for a VM without an agent, and reports a failed fetch as a check result.
- `recordReader`, `recordWriter`, `loadRecord` and `makeRecordSaver` read and write run records through `RunState`; each station owns its `progress.json` schema.
- Every failure is a `StageFailure` with a phase, operation and sanitized detail.
- Station behaviour is tested in the stations; test plumbing that has no station path here.
