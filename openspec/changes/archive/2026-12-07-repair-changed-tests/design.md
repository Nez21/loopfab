# Design

## Context

`validateCandidate` returns `gate-changed` for the first protected path it meets, whether that path is a lockfile or an existing test. Check repairs already exist: after a failed check with budget left, the station keeps the candidate as the run checkpoint, saves the session and sends a repair prompt in the same agent session.

## Goals / Non-Goals

**Goals:** give the agent one chance per spare repair to restore existing tests it changed; keep the gate itself unchanged.

**Non-Goals:** repairing changes to manifests, lockfiles, workspace configuration, `.loopfab/` or a fixed spec folder; letting a build change existing tests.

## Decisions

- **Classify, then decide.** Intake keeps returning `gate-changed` at once for any protected input or fixed-folder path. Changed existing tests are collected instead, and when no other gated path exists intake returns `tests-changed` with every such path in tree order. The run loop turns `tests-changed` into a repair or, without budget, into `gate-changed` naming the first path, which is what the outcome named before.
- **One budget.** Each repair turn, for a failed check or for changed tests, uses one of `maxRepairs`. With `c` checks and `g` test repairs recorded, the attempt that just ended is attempt `c + g`; a repair is allowed while that number is at most `maxRepairs`.
- **Same session, kept candidate.** A test repair keeps the candidate as the checkpoint, exactly like a check repair, so the agent still has its other work and can restore the tests with `git checkout HEAD -- <paths>`: the workspace head is the base commit.
- **Prompt.** The prompt lists the paths, explains that a build may add tests but not change tests in the base, asks the agent to restore them, move any new cases into new test files, and finish the original task.
- **Record.** `progress.json` gains optional `testRepairs` (default 0) so older records still load and a resumed run keeps its budget. The record format version stays 1.

## Risks / Trade-offs

- An agent that keeps editing tests spends the repair budget without running a check. The budget bounds this, and the final outcome is still `gate-changed`.
- The repair count shown by the CLI (`after N repairs`) is derived from checks and does not include test repairs. This is cosmetic and left for a later change.

## Migration Plan

None. Records without `testRepairs` load with 0.
