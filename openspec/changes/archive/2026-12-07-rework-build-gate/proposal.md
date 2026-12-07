## Why

The build gate treats every edit to an existing test as tampering. Real changes rename things and change behaviour, so updating the tests that assert them is normal: the first `agent-events` build spent a 19-minute turn and ended `gate-changed` on one test edit. The candidate was thrown away with it, because only repair checkpoints reach the host repository and the checkpoint ref is deleted when the run finishes.

## What Changes

- **BREAKING**: Existing tests are no longer protected check inputs. A candidate may add, modify, rename or delete tests; manifests, lockfiles, workspace configuration, `.loopfab/` and a fixed spec folder stay protected.
- The test-repair turn added by `repair-changed-tests` is removed, together with its `testRepairs` count.
- The build lists the existing tests a validated candidate modified or deleted, in its outcome, run record and CLI output.
- Every captured candidate is kept in the host repository at `refs/loopfab/candidates/build/<id>/<commit>` and listed in the run record, whatever the outcome. loopfab never deletes these refs.
- The check repair prompt allows test changes that follow intended behaviour changes.
- Code reviewers are told to check changes to existing tests for weakened assertions and removed cases.

## Capabilities

### Modified Capabilities

- `stations/build`: test files leave the protected inputs; candidates are kept; changed tests are reported; test repairs are removed.
- `stations/review`: review prompts call out changes to existing tests.
- `cli/build`: output shows changed tests and the kept candidate.

## Impact

`packages/stations/build` (intake, index, journal, model, repair), `packages/stations/review` (prompt), `apps/cli` (summary, stage). Old run records that carry `testRepairs` no longer decode; they are local and can be deleted.
