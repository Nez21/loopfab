# Proposal

## Why

An audit found places where a run reports or stores something other than what it did. A build can be stopped, or wait for an approval, because of files that are never published. A paused run can be saved and then never loaded again. An archive that fails halfway leaves the build branch in a state from which no rerun can continue. Archive and verify also fail on some file names and on SHA-256 repositories.

## What Changes

- Additions that the base's `.gitignore` files ignore are removed from a candidate before anything else looks at it. They no longer end a build `gate-changed`, no longer count as dependency changes, and are not in the tree whose dependencies are fetched. Today they are removed only from the published tree.
- A run that was saved can always be loaded. Today a run with an agent session close to 64 MiB is saved, but every later load fails.
- The archive station creates the archive commit and the tests commit first and then moves the build branch once. Today it moves the branch after each commit, and a failure in between makes every rerun end `branch-conflict`.
- Archive recognises test files with non-ASCII names that are already on the build branch. Today it ends `invalid-candidate` for them.
- Verify and archive can leave out retired tests in SHA-256 repositories. Today Git refuses the update.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stations/build`: which additions count when a candidate is judged and its dependencies are fetched.
- `runs/gitref`: the size of a run that can be loaded.
- `stations/archive`: one branch update per archive, test file names, and SHA-256 repositories.
- `stations/verify`: retired tests in SHA-256 repositories.

## Impact

- `packages/stations/build` (`intake.ts`, `index.ts`), `packages/adapters/state-gitref` (`git.ts`, `index.ts`), `packages/attempt` (`check.ts`), `packages/stations/archive` (`index.ts`), `packages/stations/verify` (`run.ts`), and `CHANGELOG.md`.
- No new configuration, no new dependency and no change to stored records. Runs that could not be loaded before can be loaded after the change.
